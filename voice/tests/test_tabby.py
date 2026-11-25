"""Paste tests: no real clipboard, focus change, keys, microphone or execution."""
from pathlib import Path
import dataclasses
import sys
import threading
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import iris_voice_toggle as iris


class TabbyTests(unittest.TestCase):
    def test_executable_identity_and_handle_cleanup(self):
        user = SimpleNamespace(GetWindowThreadProcessId=Mock(return_value=1))
        kernel = SimpleNamespace(OpenProcess=Mock(return_value=42), CloseHandle=Mock(), QueryFullProcessImageNameW=Mock())
        def query(handle, flags, buffer, size):
            buffer.value = 'C:\\Apps\\Tabby\\Tabby.exe'
            return 1
        kernel.QueryFullProcessImageNameW.side_effect = query
        with patch.object(iris.ctypes, 'WinDLL', side_effect=lambda name, **kw: user if name == 'user32' else kernel):
            self.assertTrue(iris.window_is_tabby(123))
            kernel.CloseHandle.assert_called_once_with(42)
            kernel.QueryFullProcessImageNameW.side_effect = lambda handle, flags, buffer, size: 0
            self.assertFalse(iris.window_is_tabby(123))
            kernel.OpenProcess.return_value = 0
            self.assertFalse(iris.window_is_tabby(123))

    def test_multiple_windows_refused_before_activation(self):
        user = Mock()
        user.IsWindowVisible.return_value = True
        user.GetWindowTextLengthW.return_value = 10
        def enumerate_windows(callback, param):
            callback(1, 0)
            callback(2, 0)
        user.EnumWindows.side_effect = enumerate_windows
        with patch.object(iris.ctypes, 'WinDLL', return_value=user), patch.object(iris, 'window_is_tabby', return_value=True), patch.object(iris, 'log'):
            self.assertFalse(iris.focus_window_by_title('Tabby'))
            user.ShowWindow.assert_not_called()
            user.SetForegroundWindow.assert_not_called()

    def test_foreground_uses_process_not_tab_title(self):
        user = SimpleNamespace(GetForegroundWindow=Mock(return_value=123), GetWindowTextW=Mock())
        with patch.object(iris.ctypes, 'WinDLL', return_value=user), patch.object(iris, 'window_is_tabby', return_value=True) as match:
            self.assertTrue(iris.foreground_window_matches('Tabby'))
            match.assert_called_once_with(123)
            user.GetWindowTextW.assert_not_called()

    def test_ctrl_shift_v_never_enter(self):
        user = SimpleNamespace(keybd_event=Mock())
        with patch.object(iris.ctypes, 'WinDLL', return_value=user), patch.object(iris.time, 'sleep'):
            iris.send_native_ctrl_v(shift=True)
        keys = [c.args for c in user.keybd_event.call_args_list]
        self.assertEqual([k[0] for k in keys], [0x11, 0x10, 0x56, 0x56, 0x10, 0x11])
        self.assertEqual([k[2] for k in keys], [0, 0, 0, 2, 2, 2])

    def test_route_and_focus_loss(self):
        bridge = iris.IrisVoiceBridge.__new__(iris.IrisVoiceBridge)
        bridge.cfg = dataclasses.replace(iris.Config(), focus_window_title='Tabby', press_enter=False, restore_clipboard=False)
        bridge._stop_event = threading.Event()
        bridge.gui = Mock()
        with patch.object(iris, 'focus_window_by_title', return_value=True), patch.object(iris, 'foreground_window_matches', return_value=True) as focused, patch.object(iris.pyperclip, 'copy'), patch.object(iris.time, 'sleep'), patch.object(iris, 'log'), patch.object(iris, 'send_native_ctrl_v') as paste, patch.object(iris, 'send_native_enter') as enter:
            bridge.paste_to_active_window('δοκιμή')
            paste.assert_called_once_with(shift=True)
            enter.assert_not_called()
            paste.reset_mock()
            focused.return_value = False
            bridge.paste_to_active_window('δοκιμή')
            paste.assert_not_called()
            bridge.paste_to_active_window('line one\nline two')
            paste.assert_not_called()


if __name__ == '__main__':
    unittest.main(verbosity=2)
