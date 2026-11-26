"""Memory-guard recovery tests: auto-retry fast mode when RAM frees up."""
from pathlib import Path
import sys
import threading
import time
import unittest
from unittest.mock import Mock, patch, call

sys.path.insert(0, str(Path(__file__).resolve().parent))
import check_voice as checks
iris = checks.iris


class MemoryRecoveryTests(unittest.TestCase):
    """Test _memory_recovery background thread and worker failure integration."""

    def setUp(self):
        self.cfg = checks.iris.load_config()
        # Build bridge via object.__new__ with fake dependencies like ProfileTests
        self.b = iris.IrisVoiceBridge.__new__(iris.IrisVoiceBridge)
        self.b.cfg = self.cfg
        self.b.gui = Mock()
        self.b.gui._post = Mock()
        self.b.gui.thread_safe_set_status = Mock()
        self.b.gui.mode = Mock()
        self.b._stop_event = threading.Event()
        self.b._ready = threading.Event()
        self.b._engine_lock = threading.RLock()
        self.b._switch_lock = threading.Lock()
        self.b._mode = "fast"
        self.b._fast = Mock()
        self.b._model = None
        self.b._load_error = ""
        self.b._recovery_token = 0
        self.b.segmenter = Mock(is_listening=False, start=Mock(), _ignore_audio_until=0.0)
        self.b._voice_active = False
        self.b._last_voice_activity_at = 0.0

        # Make wait() return False immediately (simulates no stop requested, but yields quickly)
        self.wait_count = 0
        def fast_wait(timeout):
            self.wait_count += 1
            return False  # No stop requested
        self.b._stop_event.wait = fast_wait

    def test_low_ram_then_enough_ram_recovers_and_starts_segmenter_when_listening(self):
        """(a) RAM low then sufficient → recovers, _ready set, _load_error cleared, segmenter.start called when was_listening True."""
        # Create a fresh _fast mock to track calls
        old_fast = Mock()
        self.b._fast = old_fast
        self.b._ready.clear()
        was_listening = True
        my_token = 1
        self.b._recovery_token = my_token

        # Mock FastRecognizer and available_memory
        mock_fast = Mock()
        ram_values = [2 * 2**30, 2.5 * 2**30, 4 * 2**30]  # < 3.5 GiB, then >= 3.5 GiB
        
        with patch.object(iris, 'available_memory', side_effect=ram_values), \
             patch.object(iris, 'FastRecognizer', return_value=mock_fast), \
             patch.object(iris, 'gc'), \
             patch.object(iris.time, 'monotonic', return_value=1000.0):
            
            self.b._memory_recovery(was_listening, my_token)

        # Verify old _fast.close() was called at the start
        old_fast.close.assert_called()
        
        # Verify recovery succeeded
        self.assertTrue(self.b._ready.is_set())
        self.assertEqual(self.b._load_error, "")
        
        # Verify segmenter.start was called because was_listening=True
        self.b.segmenter.start.assert_called_once()
        self.assertTrue(self.b._voice_active)
        
        # Verify status was set
        self.b.gui.thread_safe_set_status.assert_called()

    def test_low_ram_then_enough_ram_no_segmenter_start_when_not_listening(self):
        """(a) RAM low then sufficient → recovers but segmenter.start NOT called when was_listening False."""
        old_fast = Mock()
        self.b._fast = old_fast
        self.b._ready.clear()
        was_listening = False
        my_token = 1
        self.b._recovery_token = my_token

        mock_fast = Mock()
        ram_values = [2 * 2**30, 4 * 2**30]
        
        with patch.object(iris, 'available_memory', side_effect=ram_values), \
             patch.object(iris, 'FastRecognizer', return_value=mock_fast), \
             patch.object(iris, 'gc'), \
             patch.object(iris.time, 'monotonic', return_value=1000.0):
            
            self.b._memory_recovery(was_listening, my_token)

        old_fast.close.assert_called()
        self.assertTrue(self.b._ready.is_set())
        self.assertEqual(self.b._load_error, "")
        
        # Verify segmenter.start was NOT called because was_listening=False
        self.b.segmenter.start.assert_not_called()
        self.assertFalse(self.b._voice_active)

    def test_token_bumped_aborts_recovery_without_loading(self):
        """(b) Token bumped (simulating manual request_mode) → returns without loading."""
        self.b._ready.clear()
        was_listening = True
        my_token = 1
        self.b._recovery_token = 999  # Different token

        with patch.object(iris, 'available_memory', return_value=5 * 2**30), \
             patch.object(iris, 'FastRecognizer') as mock_recognizer, \
             patch.object(iris, 'gc'):
            
            self.b._memory_recovery(was_listening, my_token)

        # Should return early, never trying to build FastRecognizer
        mock_recognizer.assert_not_called()
        self.assertFalse(self.b._ready.is_set())
        self.b.segmenter.start.assert_not_called()

    def test_deadline_exceeded_sets_generic_error(self):
        """(c) Deadline exceeded (patch time.monotonic) → generic error message, not ready."""
        self.b._ready.clear()
        was_listening = True
        my_token = 1
        self.b._recovery_token = my_token

        # Simulate time advancing past deadline (600 seconds)
        start_time = 1000.0
        times = [start_time, start_time + 601]  # Exceeds 600s deadline
        
        with patch.object(iris.time, 'monotonic', side_effect=times), \
             patch.object(iris, 'available_memory', return_value=2 * 2**30), \
             patch.object(iris, 'FastRecognizer') as mock_recognizer, \
             patch.object(iris, 'gc'):
            
            self.b._memory_recovery(was_listening, my_token)

        mock_recognizer.assert_not_called()
        self.assertFalse(self.b._ready.is_set())
        self.assertEqual(self.b._load_error, "Η γρήγορη λειτουργία απέτυχε — επίλεξε ξανά λειτουργία.")
        self.b.gui.thread_safe_set_status.assert_called_with(self.b._load_error)

    def test_mode_changed_aborts_recovery(self):
        """Recovery aborts if mode changes from 'fast' during wait."""
        self.b._ready.clear()
        self.b._mode = "accurate"  # Changed from "fast"
        was_listening = True
        my_token = 1
        self.b._recovery_token = my_token

        with patch.object(iris, 'available_memory', return_value=5 * 2**30), \
             patch.object(iris, 'FastRecognizer') as mock_recognizer, \
             patch.object(iris, 'gc'):
            
            self.b._memory_recovery(was_listening, my_token)

        mock_recognizer.assert_not_called()
        self.assertFalse(self.b._ready.is_set())

    def test_already_ready_aborts_recovery(self):
        """Recovery aborts if _ready is already set."""
        self.b._ready.set()  # Already ready
        was_listening = True
        my_token = 1
        self.b._recovery_token = my_token

        with patch.object(iris, 'available_memory', return_value=5 * 2**30), \
             patch.object(iris, 'FastRecognizer') as mock_recognizer, \
             patch.object(iris, 'gc'):
            
            self.b._memory_recovery(was_listening, my_token)

        mock_recognizer.assert_not_called()


class IPCStatusTests(unittest.TestCase):
    """Test iris_ipc_bridge._status() includes load_error."""

    def test_status_includes_load_error(self):
        """(d) _status() in iris_ipc_bridge includes load_error."""
        # Import the bridge module
        from iris_ipc_bridge import IPCBridge
        
        # Create minimal bridge mock
        mock_bridge = Mock()
        mock_bridge._load_error = "Test error message"
        mock_bridge.segmenter = Mock(is_listening=False)
        mock_bridge._ready = threading.Event()
        mock_bridge._ready.set()
        mock_bridge._mode = "accurate"
        mock_bridge._voice_active = False
        
        ipc = IPCBridge(mock_bridge)
        status = ipc._status()
        
        self.assertEqual(status["load_error"], "Test error message")

    def test_status_empty_load_error_when_none(self):
        """_status() returns empty string when no load_error."""
        from iris_ipc_bridge import IPCBridge
        
        mock_bridge = Mock()
        mock_bridge._load_error = ""
        mock_bridge.segmenter = Mock(is_listening=False)
        mock_bridge._ready = threading.Event()
        mock_bridge._ready.set()
        mock_bridge._mode = "accurate"
        mock_bridge._voice_active = False
        
        ipc = IPCBridge(mock_bridge)
        status = ipc._status()
        
        self.assertEqual(status["load_error"], "")


if __name__ == "__main__":
    unittest.main()
