"""Command Center checks without audio capture, playback, models or network."""
import dataclasses
from pathlib import Path
import sys
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import iris_voice_toggle as iris


def main():
    cfg = dataclasses.replace(iris.load_config(), gui_fullscreen=False)
    with patch.object(iris.sd, 'InputStream', side_effect=AssertionError('No microphone')), patch.object(iris.sd, 'play', side_effect=AssertionError('No playback')):
        gui = iris.IrisVoiceGUI(cfg)
        try:
            gui.root.update_idletasks()
            assert gui.root.state() == 'withdrawn'
            assert not gui.motion.get()
            gui.query.set('διορθωση')
            visible = [b.cget('text') for b in gui.command_buttons if b.winfo_manager()]
            assert visible == ['Διόρθωση τελευταίου'], visible
            gui.query.set('αντιγραφη')
            assert not any(b.winfo_manager() for b in gui.command_buttons)
            assert gui.copy_button.winfo_manager() == 'pack'
            assert gui.empty_commands.cget('text') == 'Στην κάτω μπάρα: Αντιγραφή'
            gui.query.set('NO MATCH')
            assert gui.empty_commands.winfo_manager() == 'pack'
            assert gui.empty_commands.cget('text') == 'Δεν βρέθηκε εντολή.'
            gui.query.set('')
            callback = Mock()
            gui.copy_button.configure(command=callback)
            gui.copy_button.invoke()
            callback.assert_called_once()
            gui.update_text('<script>literal text</script>')
            gui.update_text('<script>literal text</script>')
            assert gui.history.get('1.0', 'end').count('<script>') == 1
            gui.update_text('line\n' * 2000)
            assert int(gui.history.index('end-1c').split('.')[0]) <= 500
            for i in range(250):
                gui.set_status(f'Status {i}')
            assert int(gui.activity.index('end-1c').split('.')[0]) <= 500
            bridge = iris.IrisVoiceBridge.__new__(iris.IrisVoiceBridge)
            bridge.gui = gui
            bridge._last_text = ''
            for phrase, app in [('Άνοιξε το σημειωματάριο', 'notepad'), ('Άνοιξε την αριθμομηχανή', 'calc'), ('Άνοιξε την εξερεύνηση αρχείων', 'explorer')]:
                assert bridge._parse_intent(phrase) == ('windows', app)
            with patch('tkinter.messagebox.showinfo') as info:
                gui.voice_help_button.invoke()
                info.assert_called_once()
            gui.draft.insert(0, 'Γεια σου Ίριδα')
            bridge.use_typed_text()
            assert bridge._last_text == 'Γεια σου Ίριδα'
            assert not gui.draft.get()
            gui.draft.insert(0, 'x' * 12001)
            bridge.use_typed_text()
            assert bridge._last_text == 'Γεια σου Ίριδα'
            gui.toggle_compact()
            assert gui.compact and not gui.sidebar.winfo_manager()
            gui._focus_search()
            assert not gui.compact and gui.sidebar.winfo_manager() == 'grid'
            gui.clear_history()
            assert not gui.history.get('1.0', 'end').strip()
            assert not gui.activity.get('1.0', 'end').strip()
            assert not gui.draft.get()
            assert bridge._last_text == 'Γεια σου Ίριδα'
            gui.thread_safe_update_text('Worker queue text')
            gui._drain_ui()
            assert 'Worker queue text' in gui.history.get('1.0', 'end')
            for width, height in [(960, 680), (1280, 820)]:
                gui.root.geometry(f'{width}x{height}')
                gui.root.update_idletasks()
            if '--screenshot' in sys.argv:
                import subprocess
                import ctypes
                out = ROOT / 'docs/evidence/iris-command-center'
                out.mkdir(parents=True, exist_ok=True)
                gui.clear_history()
                gui.update_text('Οπτική δοκιμή — όχι πραγματική εντολή.\nΆνοιξε το σημειωματάριο.')
                gui.set_status('ΔΟΚΙΜΑΣΤΙΚΗ ΠΡΟΒΟΛΗ · μικρόφωνο κλειστό')
                gui.show()
                gui.root.update()
                hwnd = ctypes.windll.user32.GetParent(gui.root.winfo_id())
                python = sys.executable
                code = f"from PIL import ImageGrab; ImageGrab.grab(window={hwnd}).save({str(out / 'command-center.png')!r})"
                subprocess.run([str(python), '-c', code], check=True, timeout=20)
                gui.root.geometry('960x680')
                gui.root.update()
                for widget in (gui.sidebar, gui.center, gui.details, gui.draft_button, gui.toggle_button, gui.cancel_button):
                    assert widget.winfo_width() > 20
                    assert widget.winfo_rootx() + widget.winfo_width() <= gui.root.winfo_rootx() + gui.root.winfo_width()
                    assert widget.winfo_rooty() + widget.winfo_height() <= gui.root.winfo_rooty() + gui.root.winfo_height()
                code = f"from PIL import ImageGrab; ImageGrab.grab(window={hwnd}).save({str(out / 'command-center-960.png')!r})"
                subprocess.run([str(python), '-c', code], check=True, timeout=20)
                gui.toggle_compact()
                gui.root.update()
                code = f"from PIL import ImageGrab; ImageGrab.grab(window={hwnd}).save({str(out / 'command-center-compact.png')!r})"
                subprocess.run([str(python), '-c', code], check=True, timeout=20)
                gui.hide()
        finally:
            gui.cleanup()
    print('PASS Command Center: search/accent matching, routed buttons, literal/bounded history, typed draft, privacy clear, compact mode and worker queue. No microphone/model/playback.')


if __name__ == '__main__':
    main()
