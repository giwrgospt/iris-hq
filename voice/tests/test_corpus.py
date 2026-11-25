"""Offline corpus/lease tests with every recording and playback call mocked."""
from pathlib import Path
import dataclasses
import json
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import check_voice as checks
import iris_corpus as corpus
from iris_audio import MicrophoneLease

iris = checks.iris
np = checks.np


class Value:
    def __init__(self, value): self.value = value
    def get(self): return self.value
    def set(self, value): self.value = value


class CorpusTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(dir=iris.CACHE_DIR / "tmp")
        self.addCleanup(self.tmp.cleanup)
        self.folder = Path(self.tmp.name)
        self.cfg = iris.load_config()
        self.store = corpus.CorpusStore(self.folder, self.cfg)
        self.addCleanup(self.store.close)
        self.audio = np.full(16000, .01, dtype=np.float32)
        self.device = {"name": "Mic in at front panel", "hostapi": 1}

    def recorder(self):
        r = corpus.CorpusRecorder.__new__(corpus.CorpusRecorder)
        r.cfg, r.store, r.root = self.cfg, self.store, Mock()
        r.audio, r.lease, r.device = None, None, None
        r.recording, r.closed, r.overflow = False, False, False
        r.index, r.started, r.record_seconds = 0, 0, 0
        r.confirmed, r.seconds, r.message = Value(False), Value(8), Value("")
        r.reference = Mock()
        r.reference.get.return_value = "Το κείμενο που πραγματικά είπα."
        r.record_button, r.accept_button, r.render = Mock(), Mock(), Mock()
        return r

    def test_fixed_separate_partitions_and_empty_dataset(self):
        plan = corpus.prompt_plan()
        self.assertEqual(len({e["id"] for e in plan}), 40)
        self.assertEqual(sum(e["split"] == "development" for e in plan), 30)
        self.assertEqual(sum(e["split"] == "holdout" for e in plan), 10)
        self.assertFalse(list(self.folder.glob("*.wav")))
        self.assertTrue(all(e["status"] == "pending" for e in self.store.data["entries"]))

    def test_unconfirmed_reference_and_overflow_never_save_audio(self):
        for confirmed, overflow in [(False, False), (True, True)]:
            with self.assertRaises(ValueError):
                self.store.accept(0, self.audio, "κείμενο", confirmed, self.device, overflow)
        self.assertFalse(list(self.folder.glob("*.wav")))

    def test_approved_reference_retakes_and_resume(self):
        for text in ["διαφορετικό από την προτροπή", "δεύτερη εγκεκριμένη λήψη"]:
            self.store.accept(0, self.audio, text, True, self.device)
        self.assertEqual(len(list(self.folder.glob("*.wav"))), 2)
        entry = self.store.data["entries"][0]
        self.assertEqual(entry["takes"][-1]["reference"], "δεύτερη εγκεκριμένη λήψη")
        self.assertEqual(entry["split"], "development")
        self.store.skip(0)
        self.assertEqual(self.store.data["entries"][0]["status"], "accepted")
        self.store.close()
        resumed = corpus.CorpusStore(self.folder, self.cfg)
        try:
            self.assertEqual(resumed.data, self.store.data)
        finally:
            resumed.close()

    def test_resume_cannot_silently_change_capture_settings(self):
        self.store.close()
        changed = dataclasses.replace(self.cfg, mic_gain=self.cfg.mic_gain * 2)
        with self.assertRaisesRegex(ValueError, "ρυθμίσεις"):
            corpus.CorpusStore(self.folder, changed)

    def test_store_has_one_writer(self):
        with self.assertRaisesRegex(RuntimeError, "ήδη ανοιχτή"):
            corpus.CorpusStore(self.folder, self.cfg)

    def test_holdout_cannot_be_relabelled_as_development(self):
        self.store.close()
        data = json.loads(self.store.path.read_text(encoding="utf-8"))
        data["entries"][30]["split"] = "development"
        self.store.path.write_text(json.dumps(data), encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "assignment"):
            corpus.CorpusStore(self.folder, self.cfg)

    def test_corrupted_recording_is_rejected_on_resume(self):
        self.store.accept(0, self.audio, "δοκιμή", True, self.device)
        self.store.close()
        path = self.folder / self.store.data["entries"][0]["takes"][0]["file"]
        path.write_bytes(b"broken")
        with self.assertRaisesRegex(ValueError, "checksum"):
            corpus.CorpusStore(self.folder, self.cfg)

    def test_failed_manifest_write_preserves_previous_take(self):
        self.store.accept(0, self.audio, "αρχικό", True, self.device)
        before = self.store.path.read_bytes()
        with patch.object(self.store, "_save", side_effect=OSError("disk full")):
            with self.assertRaises(OSError):
                self.store.accept(0, self.audio, "νέο", True, self.device)
        self.assertEqual(self.store.path.read_bytes(), before)
        self.assertEqual(len(list(self.folder.glob("*.wav"))), 1)
        self.assertEqual(self.store.data["entries"][0]["takes"][-1]["reference"], "αρχικό")

    def test_skip_discard_previous_never_record(self):
        r = self.recorder()
        with patch.object(corpus.sd, "rec") as record, patch.object(corpus.sd, "stop"):
            r.skip()
            r.previous()
            r.discard()
        record.assert_not_called()
        self.assertFalse(list(self.folder.glob("*.wav")))
        self.assertFalse(r.confirmed.get())

    def test_record_is_ephemeral_until_reference_confirmed(self):
        r = self.recorder()
        lock = self.folder / "test-mic.lock"
        with patch.object(corpus, "MicrophoneLease", side_effect=lambda: MicrophoneLease(lock)), \
             patch.object(corpus.sd, "query_devices", return_value=self.device), \
             patch.object(corpus.sd, "rec", return_value=self.audio.reshape(-1, 1)) as record, \
             patch.object(corpus.sd, "get_stream", return_value=checks.NS(active=False)), \
             patch.object(corpus.sd, "wait", return_value=checks.NS(input_overflow=False)), \
             patch.object(corpus.sd, "stop"):
            r.record()
            record.assert_called_once()
            self.assertFalse(list(self.folder.glob("*.wav")))
            self.assertFalse(r.recording)
            self.assertIsNone(r.lease)
            r.accept()
            self.assertFalse(list(self.folder.glob("*.wav")))
            r.confirmed.set(True)
            r.accept()
        self.assertEqual(len(list(self.folder.glob("*.wav"))), 1)
        self.assertEqual(self.store.data["entries"][0]["takes"][-1]["reference"], r.reference.get.return_value)

    def test_recorder_start_failure_releases_lease(self):
        r = self.recorder()
        lock = self.folder / "failed-mic.lock"
        with patch.object(corpus, "MicrophoneLease", side_effect=lambda: MicrophoneLease(lock)), \
             patch.object(corpus.sd, "query_devices", return_value=self.device), \
             patch.object(corpus.sd, "rec", side_effect=RuntimeError("device lost")), \
             patch.object(corpus.sd, "stop"):
            r.record()
        self.assertFalse(r.recording)
        self.assertIsNone(r.lease)
        self.assertIn("device lost", r.message.get())
        with MicrophoneLease(lock):
            pass

    def test_main_stream_start_failure_releases_lease(self):
        cfg = dataclasses.replace(self.cfg, use_silero_vad=False, use_webrtcvad=False, beep=False)
        stream = Mock()
        stream.start.side_effect = RuntimeError("stream unavailable")
        lock = self.folder / "main-mic.lock"
        segmenter = iris.StreamingSegmenter(cfg, Mock())
        with patch.object(iris, "MicrophoneLease", side_effect=lambda: MicrophoneLease(lock)), \
             patch.object(iris, "log"), patch.object(iris.sd, "query_devices", return_value=self.device), \
             patch.object(iris.sd, "query_hostapis", return_value={"name": "Windows DirectSound"}), \
             patch.object(iris.sd, "InputStream", return_value=stream):
            with self.assertRaisesRegex(RuntimeError, "unavailable"):
                segmenter.start()
        stream.close.assert_called_once()
        self.assertFalse(segmenter.is_listening)
        self.assertIsNone(segmenter._mic_lease)
        with MicrophoneLease(lock):
            pass

    def test_exclusive_microphone_lease_recovers_after_release(self):
        first, second = MicrophoneLease(self.folder / "mic.lock"), MicrophoneLease(self.folder / "mic.lock")
        first.acquire()
        try:
            with self.assertRaises(RuntimeError):
                second.acquire()
        finally:
            first.release()
        with second:
            pass

    def test_main_controls_cannot_start_listening_during_corpus(self):
        b = checks.bridge(self.cfg)
        b._corpus_active = True
        b.segmenter.start = Mock()
        b.on_hotkey()
        b.request_mode("fast")
        b.enqueue_utterance(self.audio)
        b._deliver_text("δεν πρέπει να σταλεί")
        b.segmenter.start.assert_not_called()
        self.assertTrue(b._utterance_queue.empty())
        self.assertEqual(b._mode, "accurate")
        self.assertEqual(b._last_text, "")


if __name__ == "__main__":
    unittest.main()
