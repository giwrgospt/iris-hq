"""Test device listing and input_device config for IPC bridge."""
from pathlib import Path
import sys
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))


class DeviceListingTests(unittest.TestCase):
    """Test list_devices IPC message with mocked sounddevice."""

    def _fake_device_table(self):
        """Mock sounddevice device table with duplicates, virtuals, output-only, default."""
        return [
            {"name": "Microsoft Sound Mapper - Input", "max_input_channels": 2, "max_output_channels": 0, "hostapi": 0, "index": 0},
            {"name": "Microphone (Acme Audio)", "max_input_channels": 2, "max_output_channels": 0, "hostapi": 1, "index": 1},
            {"name": "Microphone (Acme Audio)", "max_input_channels": 2, "max_output_channels": 0, "hostapi": 2, "index": 2},
            {"name": "Microphone (Acme Audio)", "max_input_channels": 2, "max_output_channels": 0, "hostapi": 3, "index": 3},
            {"name": "Speakers (Acme Audio)", "max_input_channels": 0, "max_output_channels": 2, "hostapi": 1, "index": 4},
            {"name": "Line In (USB Audio)", "max_input_channels": 2, "max_output_channels": 0, "hostapi": 2, "index": 5},
            {"name": "Primary Sound Capture Driver", "max_input_channels": 2, "max_output_channels": 0, "hostapi": 1, "index": 6},
        ]

    def _fake_hostapi_table(self):
        """Mock sounddevice host API table: 0=WASAPI, 1=DirectSound, 2=MME, 3=WDM-KS."""
        return [
            {"name": "Windows WASAPI"},
            {"name": "Windows DirectSound"},
            {"name": "MME"},
            {"name": "Windows WDM-KS"},
        ]

    def _mock_query_hostapis(self):
        table = self._fake_hostapi_table()
        return Mock(side_effect=lambda idx: table[idx] if 0 <= idx < len(table) else {"name": "Unknown"})

    def _mock_query_devices(self):
        table = self._fake_device_table()
        default_input = 1
        def query(device=None, kind=None):
            if device is None:
                if kind == "input":
                    return table[default_input]
                return table
            if isinstance(device, int):
                if 0 <= device < len(table):
                    dev = table[device]
                    if kind == "input" and dev["max_input_channels"] == 0:
                        raise ValueError(f"Device {device} is not an input device")
                    return dev
                raise ValueError(f"Device index {device} out of range")
            if isinstance(device, str):
                apis = self._fake_hostapi_table()
                hits = [d for d in table if device in (d["name"], f'{d["name"]}, {apis[d["hostapi"]]["name"]}')]
                if len(hits) != 1:
                    raise ValueError(f"Device '{device}' not found or ambiguous")
                if kind == "input" and hits[0]["max_input_channels"] == 0:
                    raise ValueError(f"Device '{device}' is not an input device")
                return hits[0]
            raise ValueError("Invalid device specifier")
        return Mock(side_effect=query)

    @patch("iris_ipc_bridge.sd")
    def test_list_devices_filters_and_prioritizes(self, mock_sd):
        """list_devices returns input devices only, one per physical mic, prioritized by host API."""
        mock_sd.query_hostapis = self._mock_query_hostapis()
        mock_sd.query_devices = self._mock_query_devices()
        
        from iris_ipc_bridge import IPCBridge
        
        # Stub bridge with minimal config
        bridge = Mock()
        bridge.cfg = Mock()
        bridge.cfg.input_device = None
        
        ipc = IPCBridge(bridge)
        devices = ipc._list_devices()
        
        # Should return: Microphone (Acme Audio) from DirectSound (prio 1), Line In from MME (prio 2)
        # Excludes: Microsoft Sound Mapper (virtual), Primary Sound Capture Driver (virtual),
        #           Speakers (output-only), WDM-KS Microphone (skipped API), duplicate Microphone entries
        self.assertEqual(len(devices), 2)
        
        # First device: Microphone (Acme Audio) from DirectSound
        self.assertIn("Microphone (Acme Audio)", devices[0]["name"])
        self.assertIn("DirectSound", devices[0]["hostapi"])
        self.assertEqual(devices[0]["selector"], "Microphone (Acme Audio), Windows DirectSound")
        self.assertTrue(devices[0]["default"])  # index 1 is system default
        
        # Second device: Line In from MME
        self.assertIn("Line In", devices[1]["name"])
        self.assertEqual(devices[1]["hostapi"], "MME")
        self.assertEqual(devices[1]["selector"], "Line In (USB Audio), MME")
        self.assertFalse(devices[1]["default"])

    @patch("iris_ipc_bridge.sd")
    def test_list_devices_message_handler(self, mock_sd):
        """IPC message 'list_devices' returns {devices: [...]}."""
        mock_sd.query_hostapis = self._mock_query_hostapis()
        mock_sd.query_devices = self._mock_query_devices()
        
        from iris_ipc_bridge import IPCBridge
        
        bridge = Mock()
        bridge.cfg = Mock()
        bridge.cfg.input_device = None
        
        ipc = IPCBridge(bridge)
        result = ipc._dispatch({"type": "list_devices", "payload": {}})
        
        self.assertIn("devices", result)
        self.assertIsInstance(result["devices"], list)
        self.assertGreater(len(result["devices"]), 0)
        self.assertIn("selector", result["devices"][0])
        self.assertIn("name", result["devices"][0])

    @patch("iris_ipc_bridge.sd")
    def test_list_devices_default_falls_back_to_mme(self, mock_sd):
        """No Windows default capture device reported: MME's default mic is still marked default."""
        hostapis = self._fake_hostapi_table()
        hostapis[2] = {"name": "MME", "default_input_device": 5}
        mock_sd.query_hostapis = Mock(side_effect=lambda idx=None: hostapis if idx is None else hostapis[idx])
        query = self._mock_query_devices()
        def no_default(device=None, kind=None):
            if device is None and kind == "input":
                raise Exception("Error querying device -1")
            return query(device, kind)
        mock_sd.query_devices = Mock(side_effect=no_default)

        from iris_ipc_bridge import IPCBridge
        bridge = Mock()
        bridge.cfg = Mock()
        bridge.cfg.input_device = None
        devices = IPCBridge(bridge)._list_devices()

        self.assertEqual(devices[0]["name"], "Line In (USB Audio)")
        self.assertTrue(devices[0]["default"])


class InputDeviceConfigTests(unittest.TestCase):
    """Test input_device config validation and application."""

    def _mock_query_devices_simple(self):
        """Simple device table: one valid input, one output."""
        table = [
            {"name": "Built-in Microphone", "max_input_channels": 2, "max_output_channels": 0, "hostapi": 0, "index": 0},
            {"name": "Built-in Speakers", "max_input_channels": 0, "max_output_channels": 2, "hostapi": 0, "index": 1},
        ]
        def query(device, kind=None):
            if isinstance(device, str):
                for dev in table:
                    if dev["name"] == device:
                        if kind == "input" and dev["max_input_channels"] == 0:
                            raise ValueError("not an input device")
                        return dev
                raise ValueError("not found")
            raise ValueError("Invalid device")
        return Mock(side_effect=query)

    @patch("iris_ipc_bridge.save_config")
    @patch("iris_ipc_bridge.sd")
    def test_set_input_device_valid(self, mock_sd, mock_save):
        """Valid input_device is applied and persisted."""
        mock_sd.query_devices = self._mock_query_devices_simple()
        
        from iris_ipc_bridge import IPCBridge
        
        bridge = Mock()
        bridge.cfg = Mock()
        bridge.cfg.input_device = None
        bridge.segmenter.is_listening = False
        
        ipc = IPCBridge(bridge)
        ipc._set_input_device("Built-in Microphone")
        
        # Config updated
        self.assertEqual(bridge.cfg.input_device, "Built-in Microphone")
        # Persisted (save_config is patched: the live config.json is never touched)
        mock_save.assert_called_once_with(bridge.cfg, ["input_device"])

    @patch("iris_ipc_bridge.save_config")
    @patch("iris_ipc_bridge.sd")
    def test_set_input_device_invalid_raises(self, mock_sd, mock_save):
        """Invalid input_device raises ValueError, config unchanged."""
        mock_sd.query_devices = self._mock_query_devices_simple()
        
        from iris_ipc_bridge import IPCBridge
        
        bridge = Mock()
        bridge.cfg = Mock()
        bridge.cfg.input_device = None
        
        ipc = IPCBridge(bridge)
        
        with self.assertRaises(ValueError) as ctx:
            ipc._set_input_device("Nonexistent Microphone")
        
        self.assertIn("not found", str(ctx.exception).lower())
        self.assertIsNone(bridge.cfg.input_device)
        mock_save.assert_not_called()

    @patch("iris_ipc_bridge.save_config")
    @patch("iris_ipc_bridge.sd")
    def test_set_input_device_empty_string_clears(self, mock_sd, mock_save):
        """Empty string or None clears to Windows default."""
        from iris_ipc_bridge import IPCBridge
        
        bridge = Mock()
        bridge.cfg = Mock()
        bridge.cfg.input_device = "Some Device"
        
        ipc = IPCBridge(bridge)
        ipc._set_input_device("")
        
        self.assertIsNone(bridge.cfg.input_device)
        mock_save.assert_called_once_with(bridge.cfg, ["input_device"])


class StdinClosedTests(unittest.TestCase):
    def test_closed_stdin_shuts_the_bridge_down(self):
        """Iris HQ gone (stdin EOF): the voice process closes instead of staying orphaned."""
        import io
        from iris_ipc_bridge import IPCBridge
        bridge = Mock()
        ipc = IPCBridge(bridge)
        with patch("sys.stdin", io.StringIO("")):
            ipc._read_loop()
        self.assertFalse(ipc.running)
        bridge.gui._post.assert_called_once_with(bridge.close)


if __name__ == "__main__":
    unittest.main()
