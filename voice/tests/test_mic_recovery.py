"""
Tests for microphone recovery logic in StreamingSegmenter.start()
"""
import dataclasses
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import iris_voice_toggle as iris
from iris_voice_toggle import MicrophoneLease


class PortAudioError(Exception):
    """Mock PortAudio exception for testing recovery logic."""
    pass


class TestMicRecovery(unittest.TestCase):
    """Test StreamingSegmenter microphone error recovery."""

    def setUp(self):
        base_cfg = iris.load_config()
        self.cfg = dataclasses.replace(
            base_cfg,
            input_device=0,
            use_silero_vad=False,
            use_webrtcvad=False,
            beep=False,
        )
        self.device = {"name": "Test Mic", "hostapi": 0}
        self.hostapi = {"name": "Windows DirectSound"}

    def test_first_error_recovers_on_retry(self):
        """First InputStream raises -9999 PortAudioError, second succeeds."""
        segmenter = iris.StreamingSegmenter(self.cfg, Mock())
        stream1 = Mock()
        stream1.start.side_effect = PortAudioError(
            "Error opening InputStream: Unanticipated host error [PaErrorCode -9999]: 'DirectSound error'"
        )
        stream2 = Mock()
        
        lock = Path("test-mic-recovery.lock")
        try:
            with patch.object(iris, "MicrophoneLease", side_effect=lambda: MicrophoneLease(lock)), \
                 patch.object(iris, "log"), \
                 patch.object(iris.sd, "query_devices", return_value=self.device), \
                 patch.object(iris.sd, "query_hostapis", return_value=self.hostapi), \
                 patch.object(iris.sd, "InputStream", side_effect=[stream1, stream2]) as mock_input, \
                 patch.object(iris.sd, "_terminate") as mock_terminate, \
                 patch.object(iris.sd, "_initialize") as mock_initialize:
                
                # Inject PortAudioError class
                original_exception = getattr(iris.sd, "PortAudioError", None)
                iris.sd.PortAudioError = PortAudioError
                try:
                    segmenter.start()
                    
                    # Verify recovery path
                    mock_terminate.assert_called_once()
                    mock_initialize.assert_called_once()
                    self.assertEqual(mock_input.call_count, 2)
                    
                    # Both calls used same device
                    for call in mock_input.call_args_list:
                        self.assertEqual(call[1]["device"], 0)
                    
                    # Lease not released, segmenter is listening
                    self.assertIsNotNone(segmenter._mic_lease)
                    self.assertTrue(segmenter.is_listening)
                    
                    stream1.close.assert_called_once()
                finally:
                    segmenter.stop()
                    if original_exception is not None:
                        iris.sd.PortAudioError = original_exception
                    elif hasattr(iris.sd, "PortAudioError"):
                        delattr(iris.sd, "PortAudioError")
        finally:
            if lock.exists():
                lock.unlink()

    def test_both_attempts_fail_with_portaudio_error(self):
        """Both attempts raise -9999 PortAudioError → raises, lease released."""
        segmenter = iris.StreamingSegmenter(self.cfg, Mock())
        error = PortAudioError(
            "Error opening InputStream: Unanticipated host error [PaErrorCode -9999]: 'DirectSound error'"
        )
        stream1 = Mock()
        stream1.start.side_effect = error
        stream2 = Mock()
        stream2.start.side_effect = error
        
        lock = Path("test-mic-recovery-fail.lock")
        try:
            with patch.object(iris, "MicrophoneLease", side_effect=lambda: MicrophoneLease(lock)), \
                 patch.object(iris, "log"), \
                 patch.object(iris.sd, "query_devices", return_value=self.device), \
                 patch.object(iris.sd, "query_hostapis", return_value=self.hostapi), \
                 patch.object(iris.sd, "InputStream", side_effect=[stream1, stream2]):
                
                original_exception = getattr(iris.sd, "PortAudioError", None)
                iris.sd.PortAudioError = PortAudioError
                try:
                    with self.assertRaises(PortAudioError):
                        segmenter.start()
                    
                    # Lease released, state cleared
                    self.assertIsNone(segmenter._mic_lease)
                    self.assertIsNone(segmenter._stream)
                    self.assertFalse(segmenter.is_listening)
                    
                    # Verify lease is available
                    with MicrophoneLease(lock):
                        pass
                finally:
                    if original_exception is not None:
                        iris.sd.PortAudioError = original_exception
                    elif hasattr(iris.sd, "PortAudioError"):
                        delattr(iris.sd, "PortAudioError")
        finally:
            if lock.exists():
                lock.unlink()

    def test_non_matching_portaudio_error_no_recovery(self):
        """PortAudioError with non-matching code → raises immediately, no reinit."""
        segmenter = iris.StreamingSegmenter(self.cfg, Mock())
        stream = Mock()
        stream.start.side_effect = PortAudioError("Invalid sample rate [PaErrorCode -9997]")
        
        lock = Path("test-mic-no-recovery.lock")
        try:
            with patch.object(iris, "MicrophoneLease", side_effect=lambda: MicrophoneLease(lock)), \
                 patch.object(iris, "log"), \
                 patch.object(iris.sd, "query_devices", return_value=self.device), \
                 patch.object(iris.sd, "query_hostapis", return_value=self.hostapi), \
                 patch.object(iris.sd, "InputStream", return_value=stream) as mock_input, \
                 patch.object(iris.sd, "_terminate") as mock_terminate:
                
                original_exception = getattr(iris.sd, "PortAudioError", None)
                iris.sd.PortAudioError = PortAudioError
                try:
                    with self.assertRaisesRegex(PortAudioError, "-9997"):
                        segmenter.start()
                    
                    # Only one attempt
                    mock_input.assert_called_once()
                    mock_terminate.assert_not_called()
                    
                    # Lease released
                    self.assertIsNone(segmenter._mic_lease)
                    with MicrophoneLease(lock):
                        pass
                finally:
                    if original_exception is not None:
                        iris.sd.PortAudioError = original_exception
                    elif hasattr(iris.sd, "PortAudioError"):
                        delattr(iris.sd, "PortAudioError")
        finally:
            if lock.exists():
                lock.unlink()

    def test_non_portaudio_error_no_recovery(self):
        """Non-PortAudio ValueError → InputStream called once, no reinit, lease released."""
        segmenter = iris.StreamingSegmenter(self.cfg, Mock())
        stream = Mock()
        stream.start.side_effect = ValueError("Device not found")
        
        lock = Path("test-mic-valueerror.lock")
        try:
            with patch.object(iris, "MicrophoneLease", side_effect=lambda: MicrophoneLease(lock)), \
                 patch.object(iris, "log"), \
                 patch.object(iris.sd, "query_devices", return_value=self.device), \
                 patch.object(iris.sd, "query_hostapis", return_value=self.hostapi), \
                 patch.object(iris.sd, "InputStream", return_value=stream) as mock_input, \
                 patch.object(iris.sd, "_terminate") as mock_terminate:
                
                with self.assertRaisesRegex(ValueError, "not found"):
                    segmenter.start()
                
                # Only one attempt
                mock_input.assert_called_once()
                mock_terminate.assert_not_called()
                
                # Lease released
                self.assertIsNone(segmenter._mic_lease)
                with MicrophoneLease(lock):
                    pass
        finally:
            if lock.exists():
                lock.unlink()


if __name__ == "__main__":
    unittest.main()
