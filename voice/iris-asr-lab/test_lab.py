"""Exercise supervisor stop conditions without loading models or launching processes."""
import subprocess
import unittest
from unittest.mock import MagicMock, mock_open, patch

import benchmark as lab


class SupervisorTests(unittest.TestCase):
    def test_low_initial_memory_does_not_launch(self):
        with patch.object(lab, "self_test"), patch.object(lab, "verify_protected"), \
             patch.object(lab, "available_memory", return_value=2 * 2**30), \
             patch("subprocess.Popen") as launch:
            with self.assertRaisesRegex(RuntimeError, "Less than 3 GiB"):
                lab.compare()
            launch.assert_not_called()

    def check_interrupted_child(self, reason):
        child = MagicMock()
        child.__enter__.return_value = child
        child.wait.side_effect = [subprocess.TimeoutExpired("fake", .5), 0]
        memory = [4 * 2**30, .5 * 2**30] if reason == "memory" else [4 * 2**30, 4 * 2**30]
        exception = RuntimeError if reason == "memory" else TimeoutError
        message = "below 0.75 GiB" if reason == "memory" else "exceeded 10 minutes"
        with patch.object(lab, "self_test"), patch.object(lab, "verify_protected"), \
             patch.object(lab, "available_memory", side_effect=memory), \
             patch.object(lab.time, "monotonic", side_effect=[0, 601, 601]), \
             patch.object(lab, "save_json") as save, \
             patch("pathlib.Path.open", mock_open()), \
             patch("subprocess.Popen", return_value=child) as launch:
            with self.assertRaisesRegex(exception, message):
                lab.compare()
            launch.assert_called_once()
            child.kill.assert_called_once()
            self.assertEqual(child.wait.call_count, 2)
            save.assert_called_once()
            self.assertIn(message, save.call_args.args[1][0]["error"])

    def test_low_memory_stops_only_owned_child(self):
        self.check_interrupted_child("memory")

    def test_timeout_stops_only_owned_child(self):
        self.check_interrupted_child("timeout")


if __name__ == "__main__":
    unittest.main()
