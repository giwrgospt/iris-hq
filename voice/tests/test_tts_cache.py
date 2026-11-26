"""TTS cache and edge-tts 429 cooldown handling tests (offline, no network)."""
from pathlib import Path
import hashlib
import sys
import tempfile
import time
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch, MagicMock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import iris_voice_toggle as iris


class EdgeTTS429Tests(unittest.TestCase):
    def setUp(self):
        """Set up temp directory and reset cooldown state."""
        self.temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp_dir.cleanup)
        self.cache_root = Path(self.temp_dir.name)
        
        # Reset cooldown state before each test
        with iris._EDGE_COOLDOWN_LOCK:
            iris._EDGE_COOLDOWN_UNTIL = 0.0
        
        # Mock config
        self.cfg = SimpleNamespace(
            tts_voice="el-GR-AthinaNeural",
            tts_rate=0,
            tts_volume=100
        )
        
    def tearDown(self):
        """Reset cooldown state after each test."""
        with iris._EDGE_COOLDOWN_LOCK:
            iris._EDGE_COOLDOWN_UNTIL = 0.0

    @patch.object(iris, 'APP_DIR')
    @patch.object(iris, '_play_media_file_sync')
    @patch('sys.modules', new_callable=dict)
    def test_429_exception_sets_cooldown_and_reraises(self, mock_modules, mock_play, mock_app_dir):
        """A 429 exception sets 10-minute cooldown and re-raises."""
        mock_app_dir.__truediv__ = lambda self, other: self.cache_root / other
        
        # Set up APP_DIR mock
        mock_app_dir.cache_root = self.cache_root
        
        # Mock edge_tts module
        mock_edge = MagicMock()
        mock_communicate = MagicMock()
        mock_edge.Communicate.return_value = mock_communicate
        
        # Make save() raise 429 error
        async def failing_save(path):
            raise Exception("HTTP 429 Too Many Requests")
        
        mock_communicate.save.side_effect = failing_save
        
        # Mock asyncio
        mock_asyncio = MagicMock()
        
        # Inject mocked modules
        original_modules = sys.modules.copy()
        sys.modules['edge_tts'] = mock_edge
        sys.modules['asyncio'] = mock_asyncio
        
        # Mock asyncio.run to execute the coroutine
        def mock_asyncio_run(coro):
            # Simulate running the async function
            import asyncio as real_asyncio
            return real_asyncio.run(coro)
        
        mock_asyncio.run = mock_asyncio_run
        mock_asyncio.wait_for = MagicMock(side_effect=lambda coro, timeout: coro)
        
        try:
            # Verify cooldown starts at 0
            self.assertEqual(iris._EDGE_COOLDOWN_UNTIL, 0.0)
            
            # Patch APP_DIR properly
            with patch.object(iris, 'APP_DIR', self.cache_root):
                # Call should raise and set cooldown
                with self.assertRaises(Exception) as ctx:
                    iris._speak_edge_sync("test phrase", self.cfg)
                
                self.assertIn("429", str(ctx.exception))
            
            # Verify cooldown was set (should be ~600 seconds from now)
            with iris._EDGE_COOLDOWN_LOCK:
                cooldown_remaining = iris._EDGE_COOLDOWN_UNTIL - time.monotonic()
            self.assertGreater(cooldown_remaining, 590)
            self.assertLess(cooldown_remaining, 610)
        finally:
            # Restore original modules
            sys.modules.clear()
            sys.modules.update(original_modules)

    @patch.object(iris, 'APP_DIR')
    @patch.object(iris, '_play_media_file_sync')
    def test_cooldown_blocks_second_call(self, mock_play, mock_app_dir):
        """Second call during cooldown raises 'cooling down' without calling edge_tts.Communicate."""
        with patch.object(iris, 'APP_DIR', self.cache_root):
            # Manually set cooldown to future time
            with iris._EDGE_COOLDOWN_LOCK:
                iris._EDGE_COOLDOWN_UNTIL = time.monotonic() + 300
            
            # Second call should raise immediately
            with self.assertRaises(RuntimeError) as ctx:
                iris._speak_edge_sync("another phrase", self.cfg)
            
            self.assertIn("cooling down", str(ctx.exception))

    @patch.object(iris, 'APP_DIR')
    @patch.object(iris, '_play_media_file_sync')
    def test_cached_phrase_plays_during_cooldown(self, mock_play, mock_app_dir):
        """A cached phrase plays during cooldown without network call."""
        with patch.object(iris, 'APP_DIR', self.cache_root):
            # Set up cache directory and cached file
            cache_dir = self.cache_root / "tts-cache" / "edge"
            cache_dir.mkdir(parents=True, exist_ok=True)
            
            # Compute cache key (same logic as product code)
            text = "cached phrase"
            voice = self.cfg.tts_voice.strip()
            rate = "+0%"
            volume = "+0%"
            key = hashlib.sha256(f"{voice}|{rate}|{volume}|{text}".encode("utf-8")).hexdigest()[:32]
            cached_file = cache_dir / f"{key}.mp3"
            cached_file.write_bytes(b"fake mp3 data")
            
            # Set cooldown
            with iris._EDGE_COOLDOWN_LOCK:
                iris._EDGE_COOLDOWN_UNTIL = time.monotonic() + 300
            
            # Call should succeed using cache
            iris._speak_edge_sync(text, self.cfg)
            
            # Verify playback was called
            mock_play.assert_called_once()
            called_path = mock_play.call_args[0][0]
            self.assertEqual(called_path, cached_file)

    @patch.object(iris, 'APP_DIR')
    @patch.object(iris, '_play_media_file_sync')
    @patch.object(iris.time, 'sleep')
    def test_retry_on_no_audio_received_then_success(self, mock_sleep, mock_play, mock_app_dir):
        """First attempt raises NoAudioReceived, second succeeds → retry happens, play called once."""
        # Create custom exception class with NoAudioReceived name
        class NoAudioReceived(Exception):
            pass
        
        # Mock edge_tts module
        mock_edge = MagicMock()
        mock_communicate = MagicMock()
        mock_edge.Communicate.return_value = mock_communicate
        
        # Track call count
        save_call_count = [0]
        
        async def save_with_retry(path):
            save_call_count[0] += 1
            if save_call_count[0] == 1:
                # First attempt raises NoAudioReceived
                raise NoAudioReceived("No audio was received from the service")
            else:
                # Second attempt succeeds - write non-empty file
                Path(path).write_bytes(b"fake mp3 data")
        
        mock_communicate.save.side_effect = save_with_retry
        
        # Inject mocked edge_tts module (save original for restoration)
        orig_edge = sys.modules.get('edge_tts')
        sys.modules['edge_tts'] = mock_edge
        
        try:
            with patch.object(iris, 'APP_DIR', self.cache_root):
                # Call should succeed after retry
                iris._speak_edge_sync("test phrase", self.cfg)
            
            # Verify Communicate was called twice (initial + retry)
            self.assertEqual(mock_edge.Communicate.call_count, 2)
            
            # Verify play was called exactly once
            mock_play.assert_called_once()
            
            # Verify sleep was called with 1.0
            mock_sleep.assert_called_once_with(1.0)
        finally:
            # Restore original module
            if orig_edge is None:
                sys.modules.pop('edge_tts', None)
            else:
                sys.modules['edge_tts'] = orig_edge

    @patch.object(iris, 'APP_DIR')
    @patch.object(iris, '_play_media_file_sync')
    @patch.object(iris.time, 'sleep')
    def test_retry_both_attempts_fail_no_audio(self, mock_sleep, mock_play, mock_app_dir):
        """Both attempts raise NoAudioReceived → exception propagates, no playback."""
        # Create custom exception class with NoAudioReceived name
        class NoAudioReceived(Exception):
            pass
        
        # Mock edge_tts module
        mock_edge = MagicMock()
        mock_communicate = MagicMock()
        mock_edge.Communicate.return_value = mock_communicate
        
        # Both attempts fail
        async def always_fail_save(path):
            raise NoAudioReceived("No audio was received from the service")
        
        mock_communicate.save.side_effect = always_fail_save
        
        # Inject mocked edge_tts module (save original for restoration)
        orig_edge = sys.modules.get('edge_tts')
        sys.modules['edge_tts'] = mock_edge
        
        try:
            with patch.object(iris, 'APP_DIR', self.cache_root):
                # Call should raise
                with self.assertRaises(Exception) as ctx:
                    iris._speak_edge_sync("test phrase", self.cfg)
                
                self.assertIn("No audio", str(ctx.exception))
            
            # Verify Communicate was called twice (initial + retry)
            self.assertEqual(mock_edge.Communicate.call_count, 2)
            
            # Verify play was NOT called
            mock_play.assert_not_called()
            
            # Verify sleep was called once (before retry)
            mock_sleep.assert_called_once_with(1.0)
            
            # Verify cooldown WAS set (5-minute cooldown on no-audio failure)
            with iris._EDGE_COOLDOWN_LOCK:
                # Cooldown should be set to ~300 seconds from now
                remaining = iris._EDGE_COOLDOWN_UNTIL - time.monotonic()
                self.assertGreater(remaining, 290.0)
                self.assertLess(remaining, 310.0)
        finally:
            # Reset cooldown for other tests
            with iris._EDGE_COOLDOWN_LOCK:
                iris._EDGE_COOLDOWN_UNTIL = 0.0
            # Restore original module
            if orig_edge is None:
                sys.modules.pop('edge_tts', None)
            else:
                sys.modules['edge_tts'] = orig_edge

    @patch.object(iris, 'APP_DIR')
    @patch.object(iris, '_play_media_file_sync')
    @patch.object(iris.time, 'sleep')
    def test_no_retry_on_429_error(self, mock_sleep, mock_play, mock_app_dir):
        """429 error on first attempt → no retry, cooldown set, exception propagates."""
        # Mock edge_tts module
        mock_edge = MagicMock()
        mock_communicate = MagicMock()
        mock_edge.Communicate.return_value = mock_communicate
        
        # First attempt raises 429
        async def fail_429_save(path):
            raise Exception("HTTP 429 Too Many Requests")
        
        mock_communicate.save.side_effect = fail_429_save
        
        # Inject mocked edge_tts module (save original for restoration)
        orig_edge = sys.modules.get('edge_tts')
        sys.modules['edge_tts'] = mock_edge
        
        try:
            with patch.object(iris, 'APP_DIR', self.cache_root):
                # Call should raise
                with self.assertRaises(Exception) as ctx:
                    iris._speak_edge_sync("test phrase", self.cfg)
                
                self.assertIn("429", str(ctx.exception))
            
            # Verify Communicate was called only once (no retry)
            self.assertEqual(mock_edge.Communicate.call_count, 1)
            
            # Verify play was NOT called
            mock_play.assert_not_called()
            
            # Verify sleep was NOT called (no retry)
            mock_sleep.assert_not_called()
            
            # Verify cooldown WAS set
            with iris._EDGE_COOLDOWN_LOCK:
                cooldown_remaining = iris._EDGE_COOLDOWN_UNTIL - time.monotonic()
            self.assertGreater(cooldown_remaining, 590)
        finally:
            # Restore original module
            if orig_edge is None:
                sys.modules.pop('edge_tts', None)
            else:
                sys.modules['edge_tts'] = orig_edge

    @patch.object(iris, 'APP_DIR')
    @patch.object(iris, '_play_media_file_sync')
    @patch.object(iris.time, 'sleep')
    def test_no_retry_on_non_transient_error(self, mock_sleep, mock_play, mock_app_dir):
        """Non-transient error (e.g., ValueError) → no retry, Communicate called once."""
        # Mock edge_tts module
        mock_edge = MagicMock()
        mock_communicate = MagicMock()
        mock_edge.Communicate.return_value = mock_communicate
        
        # Raise a non-transient error
        async def fail_non_transient_save(path):
            raise ValueError("bad voice")
        
        mock_communicate.save.side_effect = fail_non_transient_save
        
        # Inject mocked edge_tts module (save original for restoration)
        orig_edge = sys.modules.get('edge_tts')
        sys.modules['edge_tts'] = mock_edge
        
        try:
            with patch.object(iris, 'APP_DIR', self.cache_root):
                # Call should raise
                with self.assertRaises(ValueError) as ctx:
                    iris._speak_edge_sync("test phrase", self.cfg)
                
                self.assertIn("bad voice", str(ctx.exception))
            
            # Verify Communicate was called only once (no retry)
            self.assertEqual(mock_edge.Communicate.call_count, 1)
            
            # Verify play was NOT called
            mock_play.assert_not_called()
            
            # Verify sleep was NOT called (no retry)
            mock_sleep.assert_not_called()
        finally:
            # Restore original module
            if orig_edge is None:
                sys.modules.pop('edge_tts', None)
            else:
                sys.modules['edge_tts'] = orig_edge

    @patch.object(iris, 'APP_DIR')
    @patch.object(iris, '_play_media_file_sync')
    @patch('sys.modules', new_callable=dict)
    def test_non_429_error_does_not_set_cooldown(self, mock_modules, mock_play, mock_app_dir):
        """Non-429 errors do not set cooldown."""
        # Mock edge_tts module
        mock_edge = MagicMock()
        mock_communicate = MagicMock()
        mock_edge.Communicate.return_value = mock_communicate
        
        # Make save() raise non-429 error
        async def failing_save(path):
            raise Exception("Network timeout (not 429)")
        
        mock_communicate.save.side_effect = failing_save
        
        # Mock asyncio
        mock_asyncio = MagicMock()
        
        # Inject mocked modules
        original_modules = sys.modules.copy()
        sys.modules['edge_tts'] = mock_edge
        sys.modules['asyncio'] = mock_asyncio
        
        def mock_asyncio_run(coro):
            import asyncio as real_asyncio
            return real_asyncio.run(coro)
        
        mock_asyncio.run = mock_asyncio_run
        mock_asyncio.wait_for = MagicMock(side_effect=lambda coro, timeout: coro)
        
        try:
            # Verify cooldown starts at 0
            self.assertEqual(iris._EDGE_COOLDOWN_UNTIL, 0.0)
            
            with patch.object(iris, 'APP_DIR', self.cache_root):
                # Call should raise
                with self.assertRaises(Exception) as ctx:
                    iris._speak_edge_sync("test phrase", self.cfg)
                
                self.assertNotIn("429", str(ctx.exception))
            
            # Verify cooldown was NOT set
            with iris._EDGE_COOLDOWN_LOCK:
                self.assertEqual(iris._EDGE_COOLDOWN_UNTIL, 0.0)
        finally:
            sys.modules.clear()
            sys.modules.update(original_modules)

    @patch.object(iris, 'APP_DIR')
    @patch.object(iris, '_speak_piper_sync')
    @patch.object(iris, '_speak_edge_sync')
    def test_speak_fallback_to_piper_during_cooldown(self, mock_edge, mock_piper, mock_app_dir):
        """speak() with provider=edge and fallback=piper reaches piper when edge in cooldown."""
        cfg = SimpleNamespace(
            tts_provider="edge",
            tts_fallback_provider="piper",
            tts_enabled=True
        )
        
        # Make edge raise cooldown error
        mock_edge.side_effect = RuntimeError("edge-tts cooling down after failure")
        
        # Call speak() synchronously (wait for thread)
        import threading
        finished_event = threading.Event()
        
        def on_finished():
            finished_event.set()
        
        iris.speak("test fallback", cfg, on_finished=on_finished)
        
        # Wait for speech thread to complete
        finished_event.wait(timeout=5)
        
        # Verify edge was tried
        mock_edge.assert_called_once()
        
        # Verify piper was called as fallback
        mock_piper.assert_called_once()
        called_text = mock_piper.call_args[0][0]
        self.assertEqual(called_text, "test fallback")


if __name__ == "__main__":
    unittest.main()
