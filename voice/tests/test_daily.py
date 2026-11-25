"""Daily commands: deterministic tests, no actual audio/keys/apps/user notes."""
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch
sys.path.insert(0, str(Path(__file__).resolve().parent))
import check_voice as checks
from iris_daily import parse_daily, calculate, NoteStore, TimerBook
iris = checks.iris
GUI_CHECKS = '--gui' in sys.argv
if GUI_CHECKS:
    sys.argv.remove('--gui')


class Scheduler:
    def __init__(self):
        self.callbacks = {}
        self.counter = 0
    def after(self, milliseconds, fn):
        self.counter += 1
        self.callbacks[self.counter] = fn
        return self.counter
    def after_cancel(self, handle):
        self.callbacks.pop(handle, None)


class DailyTests(unittest.TestCase):
    def test_greek_math_and_bounded_ast(self):
        self.assertEqual(calculate('εικοσι πεντε συν τρια επι δυο'), 31)
        self.assertEqual(calculate('(2 + 3) * 4'), 20)
        self.assertAlmostEqual(calculate('2,5 δια πεντε'), .5)
        for bad in ['__import__("os")', '2**1000000', '1/0', '1<<3', '9'*121, '(1).__class__', '1000000000000*2']:
            with self.subTest(bad=bad), self.assertRaises(ValueError): calculate(bad)
        self.assertEqual(parse_daily('Υπολόγισε δύο συν δύο'), ('speak', 'Το αποτέλεσμα είναι 4.'))

    def test_conversion_dimensions(self):
        self.assertEqual(parse_daily('Μετέτρεψε δύο κιλά σε γραμμάρια'), ('speak', '2 κιλα είναι 2000 γραμμαρια.'))
        self.assertEqual(parse_daily('Μετέτρεψε 2,5 λίτρα σε μιλιλίτρα')[1], '2.5 λιτρα είναι 2500 μιλιλιτρα.')
        self.assertEqual(parse_daily('Μετέτρεψε δύο κιλά σε μέτρα')[0], 'clarify')
        # Unknown source unit (e.g. currency) is not a local conversion; it falls through to Pi/AI.
        self.assertIsNone(parse_daily('Μετέτρεψε δέκα ευρώ σε δολάρια'))

    def test_literal_note_negation_and_bounded_content(self):
        b = checks.bridge(iris.load_config())
        note = 'Μην ξεχάσω: άνοιξε calc & echo test — Αρχείο.py'
        self.assertEqual(b._parse_intent('Κράτα σημείωση ' + note), ('note', note))
        self.assertEqual(b._parse_intent('πληκτρολόγησε κράτα σημείωση δοκιμή'), ('terminal', 'κράτα σημείωση δοκιμή'))
        self.assertEqual(parse_daily('Κράτα σημείωση ' + 'α'*2001)[0], 'clarify')
        for text in ['Μην βάλεις χρονόμετρο πέντε λεπτά', 'Δεν θέλω σημείωση', 'Μην χαμηλώσεις την ένταση']:
            self.assertIsNone(b._parse_intent(text))

    def test_duration_limits_and_status(self):
        self.assertEqual(parse_daily('Βάλε μου ένα χρονόμετρο για πέντε λεπτά'), ('timer', '300'))
        self.assertEqual(parse_daily('Βάλε χρονόμετρο είκοσι πέντε λεπτά'), ('timer', '1500'))
        self.assertEqual(parse_daily('Βάλε χρονόμετρο 0,5 λεπτά'), ('timer', '30'))
        for text in ['Βάλε χρονόμετρο 0 λεπτά', 'Βάλε χρονόμετρο 25 ώρες']:
            self.assertEqual(parse_daily(text)[0], 'clarify')
        # Compound durations are supported by parse_duration ("1 ώρα και 20 λεπτά").
        self.assertEqual(parse_daily('Βάλε χρονόμετρο πέντε λεπτά και δύο ώρες'), ('timer', '7500'))
        self.assertEqual(parse_daily('Πόσο μένει στο χρονόμετρο;'), ('timer_status', ''))

    def test_private_sqlite_roundtrip_and_no_implicit_creation(self):
        with tempfile.TemporaryDirectory(dir=iris.CACHE_DIR/'tmp') as folder:
            store = NoteStore(folder)
            self.assertIsNone(store.latest())
            self.assertFalse(store.path.exists())
            store.save('Πρώτη δοκιμαστική σημείωση')
            store.save('Μην τρέξεις calc; "δοκιμή"')
            self.assertEqual(store.latest(), 'Μην τρέξεις calc; "δοκιμή"')
            with self.assertRaises(ValueError): store.save('')
            with self.assertRaises(ValueError): store.save('x'*2001)
            store.path = Path(folder).parent/'outside-notes.sqlite3'
            with self.assertRaises(ValueError): store.checked_path()

    def test_timers_remaining_completion_capacity_and_cancel(self):
        clock = [100.0]
        scheduler, notify = Scheduler(), Mock()
        book = TimerBook(scheduler, notify, lambda: clock[0])
        key = book.start(5)
        clock[0] += 2.1
        self.assertEqual(book.remaining(), [(key, 3)])
        scheduler.callbacks.pop(key)()
        notify.assert_called_once_with(key)
        self.assertEqual(book.remaining(), [])
        for _ in range(8): book.start(1)
        with self.assertRaises(ValueError): book.start(1)
        old_callbacks = list(scheduler.callbacks.values())
        book.clear()
        for fn in old_callbacks: fn()
        self.assertEqual(notify.call_count, 1)
        self.assertEqual(scheduler.callbacks, {})
        for bad in [True, 0, -1, 86401]:
            with self.assertRaises(ValueError): book.start(bad)

    @unittest.skipUnless(GUI_CHECKS, 'Use --gui for the real hidden Tk scheduler')
    def test_real_hidden_tk_timer_and_cancel(self):
        import tkinter as tk
        root = tk.Tk()
        root.withdraw()
        try:
            notify = Mock()
            book = TimerBook(root, notify)
            book.start(1)
            book.clear()
            key = book.start(1)
            root.after(1200, root.quit)
            root.mainloop()
            notify.assert_called_once_with(key)
            self.assertEqual(book.remaining(), [])
        finally:
            root.destroy()

    def test_bridge_timer_notification_is_silent_in_corpus(self):
        b = checks.bridge(iris.load_config())
        b.gui.root = Scheduler()
        b._speak_response = Mock()
        b._run_daily_action('timer', '1')
        b.gui._post.call_args.args[0]()
        b._speak_response.reset_mock()
        b._corpus_active = True
        next(iter(b.gui.root.callbacks.values()))()
        b._speak_response.assert_not_called()
        self.assertIn('Σιωπηλή', b.gui.thread_safe_set_status.call_args.args[0])

    def test_cancelled_or_calibrating_actions_do_not_run(self):
        for reason in ['generation', 'stop', 'corpus']:
            b = checks.bridge(iris.load_config())
            b._run_daily_action('note', 'test')
            callback = b.gui._post.call_args.args[0]
            if reason == 'generation': b._generation += 1
            elif reason == 'stop': b._stop_event.set()
            else: b._corpus_active = True
            with patch.object(iris, 'NoteStore') as store:
                callback()
            store.assert_not_called()

    def test_volume_uses_only_fixed_key_down_up(self):
        b = checks.bridge(iris.load_config())
        b._run_daily_action('volume', 'down')
        with patch.object(iris.ctypes, 'WinDLL') as dll:
            b.gui._post.call_args.args[0]()
        self.assertEqual(dll.return_value.keybd_event.call_args_list[0].args, (0xAE, 0, 0, 0))
        self.assertEqual(dll.return_value.keybd_event.call_args_list[1].args, (0xAE, 0, 2, 0))

    def test_daily_routing_stays_local(self):
        b = checks.bridge(iris.load_config())
        b._wake_gating_enabled = False
        b._run_daily_action, b._deliver_text = Mock(), Mock()
        with patch.object(iris, 'transcription_reject_reason', return_value=None):
            b._route_transcript('Βάλε χρονόμετρο πέντε λεπτά', 'el', 1.0)
        b._run_daily_action.assert_called_once_with('timer', '300')
        b._deliver_text.assert_not_called()


if __name__ == '__main__':
    unittest.main(verbosity=2)
