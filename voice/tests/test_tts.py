"""Offline TTS regressions: no models, network, microphone or real audio playback."""
from pathlib import Path
import dataclasses
import subprocess
import sys
import tempfile
import threading
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import iris_voice_toggle as iris
from iris_tts_cache import AudioCache, piper_key


class CacheTests(unittest.TestCase):
    def test_lru_limits_and_empty_oversized_entries(self):
        cache = AudioCache(max_bytes=6, max_entries=2)
        cache.put('a', b'123')
        cache.put('b', b'45')
        self.assertEqual(cache.get('a'), b'123')
        cache.put('c', b'67')
        self.assertIsNone(cache.get('b'))
        cache.put('large', b'1234567')
        cache.put('empty', b'')
        self.assertIsNone(cache.get('large'))
        cache.put('a', b'1')
        self.assertEqual(cache.retained_bytes, 3)
        cache.clear()
        self.assertEqual(cache.retained_bytes, 0)
        self.assertIsNone(cache.get('a'))

    def test_entry_limit_independent_of_bytes(self):
        cache = AudioCache(max_bytes=100, max_entries=1)
        cache.put('a', b'a')
        cache.put('b', b'b')
        self.assertIsNone(cache.get('a'))
        self.assertEqual(cache.get('b'), b'b')
        with self.assertRaises(ValueError):
            AudioCache(max_bytes=0)


class PiperTests(unittest.TestCase):
    def setUp(self):
        directory = ROOT / '.cache' / 'tts-tests'
        directory.mkdir(parents=True, exist_ok=True)
        self.temp = tempfile.TemporaryDirectory(dir=directory)
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.model = self.root / 'voice.onnx'
        self.config = self.root / 'voice.json'
        self.model.write_bytes(b'fake-model')
        self.config.write_text('{}')
        self.cfg = dataclasses.replace(iris.Config(), piper_model_path=str(self.model), piper_config_path=str(self.config))
        iris._TTS_STOP.clear()
        iris._PIPER_AUDIO_CACHE.clear()
        self.addCleanup(iris._TTS_STOP.clear)
        self.addCleanup(iris._PIPER_AUDIO_CACHE.clear)
        self.patchers = [patch.object(iris, 'APP_DIR', self.root), patch.object(iris, 'log')]
        for item in self.patchers:
            item.start()
            self.addCleanup(item.stop)
        self.paths = []
        self.played = []

    def synthesize(self, cmd, **kwargs):
        path = Path(cmd[cmd.index('-f') + 1])
        self.paths.append(path)
        path.write_bytes(b'RIFF fake PCM for mocked playback')
        return SimpleNamespace(returncode=0, stderr='')

    def play(self, path):
        self.played.append(path.read_bytes())

    def assert_clean(self):
        # No audio left behind; the (empty) persistent Edge cache folder tts-cache/edge/ is allowed.
        self.assertEqual([p for p in (self.root / 'tts-cache').rglob('*') if p.is_file()], [])

    def test_repeat_avoids_second_piper_process(self):
        with patch.object(iris.subprocess, 'run', side_effect=self.synthesize) as run, patch.object(iris, '_play_media_file_sync', side_effect=self.play):
            iris._speak_piper_sync('Καλημέρα', self.cfg)
            iris._speak_piper_sync('Καλημέρα', self.cfg)
        self.assertEqual(run.call_count, 1)
        self.assertEqual(len(self.played), 2)
        self.assertEqual(self.played[0], self.played[1])
        self.assert_clean()

    def test_text_settings_and_asset_changes_invalidate_cache(self):
        with patch.object(iris.subprocess, 'run', side_effect=self.synthesize) as run, patch.object(iris, '_play_media_file_sync', side_effect=self.play):
            iris._speak_piper_sync('Ένα', self.cfg)
            iris._speak_piper_sync('Δύο', self.cfg)
            iris._speak_piper_sync('Ένα', dataclasses.replace(self.cfg, tts_volume=12))
            iris._speak_piper_sync('Ένα', dataclasses.replace(self.cfg, piper_speaker=1))
            self.model.write_bytes(b'changed-model')
            iris._speak_piper_sync('Ένα', self.cfg)
            self.config.write_text('{"different": true}')
            iris._speak_piper_sync('Ένα', self.cfg)
        self.assertEqual(run.call_count, 6)
        self.assertEqual(len(set(self.paths)), 6)
        self.assert_clean()

    def test_nonzero_exit_removes_partial_file(self):
        def fail(cmd, **kwargs):
            self.synthesize(cmd, **kwargs)
            return SimpleNamespace(returncode=1, stderr='synthetic test failure')
        with patch.object(iris.subprocess, 'run', side_effect=fail), patch.object(iris, '_play_media_file_sync') as play:
            with self.assertRaises(RuntimeError):
                iris._speak_piper_sync('Test', self.cfg)
            play.assert_not_called()
        self.assert_clean()
        self.assertEqual(iris._PIPER_AUDIO_CACHE.retained_bytes, 0)

    def test_timeout_removes_partial_file(self):
        def fail(cmd, **kwargs):
            self.synthesize(cmd, **kwargs)
            raise subprocess.TimeoutExpired(cmd, 120)
        with patch.object(iris.subprocess, 'run', side_effect=fail):
            with self.assertRaises(subprocess.TimeoutExpired):
                iris._speak_piper_sync('Test', self.cfg)
        self.assert_clean()

    def test_playback_failure_does_not_cache(self):
        with patch.object(iris.subprocess, 'run', side_effect=self.synthesize), patch.object(iris, '_play_media_file_sync', side_effect=RuntimeError('mock output error')):
            with self.assertRaises(RuntimeError):
                iris._speak_piper_sync('Test', self.cfg)
        self.assert_clean()
        self.assertEqual(iris._PIPER_AUDIO_CACHE.retained_bytes, 0)

    def test_optional_cache_read_failure_does_not_fail_spoken_reply(self):
        with patch.object(iris.subprocess, 'run', side_effect=self.synthesize), patch.object(iris, '_play_media_file_sync') as play, patch.object(Path, 'read_bytes', side_effect=OSError('mock cache read failure')):
            iris._speak_piper_sync('Test', self.cfg)
        play.assert_called_once()
        self.assert_clean()

    def test_stop_prevents_synthesis_and_post_stop_cache(self):
        iris._TTS_STOP.set()
        with patch.object(iris.subprocess, 'run') as run:
            iris._speak_piper_sync('Test', self.cfg)
            run.assert_not_called()
        iris._TTS_STOP.clear()
        with patch.object(iris.subprocess, 'run', side_effect=self.synthesize), patch.object(iris, '_play_media_file_sync', side_effect=lambda path: iris._TTS_STOP.set()):
            iris._speak_piper_sync('Test', self.cfg)
        self.assertEqual(iris._PIPER_AUDIO_CACHE.retained_bytes, 0)
        self.assert_clean()

    def test_oversized_audio_not_read_into_cache(self):
        cache = AudioCache(max_bytes=1)
        with patch.object(iris, '_PIPER_AUDIO_CACHE', cache), patch.object(iris.subprocess, 'run', side_effect=self.synthesize), patch.object(iris, '_play_media_file_sync'), patch.object(Path, 'read_bytes') as read:
            iris._speak_piper_sync('Test', self.cfg)
            read.assert_not_called()
        self.assert_clean()

    def test_close_clears_ram_without_audio_hardware(self):
        iris._PIPER_AUDIO_CACHE.put('test', b'123')
        bridge = iris.IrisVoiceBridge.__new__(iris.IrisVoiceBridge)
        bridge._stop_event = threading.Event()
        bridge._corpus = None
        bridge.segmenter = Mock()
        bridge._fast = None
        bridge.gui = Mock()
        with patch.object(iris.sd, 'stop'):
            bridge.close()
        self.assertEqual(iris._PIPER_AUDIO_CACHE.retained_bytes, 0)

    def test_edge_partial_download_cleaned_without_network(self):
        class FakeCommunicate:
            def __init__(self, *args, **kwargs):
                pass
            async def save(self, path):
                Path(path).write_bytes(b'partial')
                raise RuntimeError('mock network failure')
        with patch.dict(sys.modules, {'edge_tts': SimpleNamespace(Communicate=FakeCommunicate)}):
            with self.assertRaises(RuntimeError):
                iris._speak_edge_sync('Test', self.cfg)
        self.assert_clean()

    def test_close_during_cache_insert_does_not_retain_audio(self):
        actual_put = iris._PIPER_AUDIO_CACHE.put
        def stop_on_insert(key, audio):
            actual_put(key, audio)
            iris._TTS_STOP.set()
        with patch.object(iris.subprocess, 'run', side_effect=self.synthesize), patch.object(iris, '_play_media_file_sync'), patch.object(iris._PIPER_AUDIO_CACHE, 'put', side_effect=stop_on_insert):
            iris._speak_piper_sync('Test', self.cfg)
        self.assertEqual(iris._PIPER_AUDIO_CACHE.retained_bytes, 0)
        self.assert_clean()

    def test_sapi_failure_runs_configured_fallback_and_finishes_once(self):
        done = threading.Event()
        finished = Mock(side_effect=done.set)
        error = Mock()
        cfg = dataclasses.replace(self.cfg, tts_enabled=True, tts_provider='sapi', tts_fallback_provider='piper')
        with patch.object(iris.subprocess, 'run', side_effect=subprocess.CalledProcessError(1, 'mock')), patch.object(iris, '_speak_piper_sync') as fallback:
            iris.speak('Test', cfg, on_finished=finished, on_error=error)
            self.assertTrue(done.wait(3), 'Completion callback timed out')
            fallback.assert_called_once()
        finished.assert_called_once()
        error.assert_not_called()

    def test_sapi_process_failures_surface(self):
        with patch.object(iris.subprocess, 'run', side_effect=subprocess.CalledProcessError(1, 'mock powershell')) as run:
            with self.assertRaises(subprocess.CalledProcessError):
                iris._speak_sapi_sync('Test', self.cfg)
        self.assertTrue(run.call_args.kwargs['check'])
        self.assertIn("$ErrorActionPreference = 'Stop'", run.call_args.args[0][-1])


if __name__ == '__main__':
    unittest.main(verbosity=2)
