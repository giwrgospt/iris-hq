"""Iris #48: stub Meta output, real parser, private temporary SQLite; no devices."""
from contextlib import ExitStack
from datetime import datetime
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import Mock, patch

import check_voice as checks
from iris_daily import ReminderStore, parse_daily, parse_reminder

iris = checks.iris
REQUEST = 'Θύμισέ μου αύριο στις δέκα να πάρω τηλέφωνο'


class ReminderTests(unittest.TestCase):
    def test_local_calendar_and_literal_content(self):
        now = datetime(2025, 12, 31, 13, 45)
        kind, item = parse_reminder(REQUEST, now)
        self.assertEqual((kind, item.due, item.text), ('reminder', datetime(2026, 1, 1, 10).timestamp(), 'να πάρω τηλέφωνο'))
        kind, item = parse_reminder('θυμισε μου σημερα στις 13:46 να ανοίξω File.py;', now)
        self.assertEqual((kind, item.due, item.text), ('reminder', datetime(2025, 12, 31, 13, 46).timestamp(), 'να ανοίξω File.py;'))
        for invalid in ['σήμερα στις δέκα να φύγω', 'αύριο στις 24:00 να φύγω', 'αύριο στις 10:60 να φύγω', 'στις δέκα να φύγω', 'αύριο στις δέκα', 'αύριο στις δέκα να ' + 'x'*2001]:
            self.assertEqual(parse_reminder('θύμισέ μου ' + invalid, now)[0], 'clarify', invalid)
        self.assertIsNone(parse_daily('Μη μου θυμίσεις αύριο στις δέκα να φύγω'))

    def test_overdue_shown_after_reopen_only_then_acknowledged(self):
        with tempfile.TemporaryDirectory(dir=iris.CACHE_DIR/'tmp') as root:
            b = checks.bridge(iris.load_config())
            b._reminders = ReminderStore(root)
            b._speak_response = Mock()  # No real TTS/audio from an offline test.
            self.assertEqual(b._reminders.due(0), [])
            self.assertFalse(b._reminders.path.exists())
            action, item = b._parse_intent(REQUEST)
            b._run_daily_action(action, item)
            b.gui._post.call_args.args[0]()
            self.assertIn('θα σου το θυμίσω', b._speak_response.call_args.args[0])
            self.assertEqual(b._reminders.due(item.due-1), [])
            restarted = checks.bridge(iris.load_config())
            restarted._reminders = ReminderStore(root)
            restarted._speak_response = Mock()
            with patch.object(iris.time, 'time', return_value=item.due+60):
                restarted._poll_reminders()
                restarted._poll_reminders()
            restarted._speak_response.assert_called_once_with('Υπενθύμιση: ' + item.text)
            restarted.gui.show_commands.assert_called_once()
            restarted.gui.update_text.assert_called_once()
            self.assertIn(item.text, restarted.gui.update_text.call_args.args[0])
            self.assertEqual(ReminderStore(root).due(item.due+120), [])


class PreviewTests(unittest.TestCase):
    def setUp(self):
        self.b = b = checks.bridge(iris.load_config())
        b._mode = 'meta'
        b.cfg.ai_enabled = b.cfg.auto_paste = b.cfg.tts_enabled = True
        b.ai_layer = Mock()
        b._fast = Mock()
        b.cfg.use_silero_vad = b.cfg.use_webrtcvad = False
        b.segmenter = iris.StreamingSegmenter(b.cfg, b.enqueue_utterance)
        self.audio = checks.np.zeros(512)

    def test_meta_preview_has_no_dispatch_or_stored_outputs(self):
        b = self.b
        b.toggle_voice_test()
        with ExitStack() as stack:
            for name in ['_run_daily_action', '_run_web_action', '_run_windows_action', '_speak_response', '_deliver_text', 'paste_to_active_window', '_transcribe_google']:
                stack.enter_context(patch.object(b, name, side_effect=AssertionError(name)))
            for name in ['speak', 'NoteStore', 'ReminderStore', 'beep']:
                stack.enter_context(patch.object(iris, name, side_effect=AssertionError(name)))
            stack.enter_context(patch.object(iris.pyperclip, 'copy', side_effect=AssertionError('clipboard')))
            b._voice_active = False
            for phrase, predicted in [(REQUEST, 'Αναμονή για αφύπνιση'), ('Ίρις, ' + REQUEST, 'Τοπική υπενθύμιση'),
                    ('Ίρις, κράτα σημείωση μυστικό', 'Αποθήκευση σημείωσης'), ('Ίρις, Άνοιξε Google', 'Άνοιγμα σελίδας'),
                    ('Ίρις, άνοιξε την αριθμομηχανή', 'calc'), ('Ίρις, βάλε χρονόμετρο δέκα λεπτά', '600'),
                    ('Ίρις, τι ώρα είναι', 'Απάντηση'), ('Ίρις, πληκτρολόγησε abc', 'Υπαγόρευση'), ('Ίρις, πες κάτι άλλο', 'AI')]:
                b._fast.transcribe.return_value = phrase
                b.transcribe_and_send(self.audio)
                display = b.gui.thread_safe_update_text.call_args.args[0]
                self.assertIn(phrase, display)
                self.assertIn(predicted, display)
            self.assertFalse(b._voice_active)
            self.assertEqual((b._last_text, b._last_raw_text), ('', ''))
            b.ai_layer.process.assert_not_called()
            b.gui._post.assert_not_called()

    def test_both_edges_discard_audio_and_inflight_asr(self):
        b = self.b
        for expected in (True, False):
            old_queue = b.segmenter._audio_queue
            old_queue.put(self.audio)
            b.segmenter._in_speech = True
            b.segmenter._utterance.append(self.audio)
            b.enqueue_utterance(self.audio)
            item = b._utterance_queue.queue[0]
            entered, resume = threading.Event(), threading.Event()
            def recognize(audio):
                entered.set()
                resume.wait(5)
                return 'Άνοιξε Google'
            b._fast.transcribe.side_effect = recognize
            with patch.object(b, '_route_transcript') as route:
                worker = threading.Thread(target=b.transcribe_and_send, args=(item.audio, item.queued_at, item.generation))
                worker.start()
                try:
                    self.assertTrue(entered.wait(3))
                    b.toggle_voice_test()
                finally:
                    resume.set()
                    worker.join(5)
                self.assertFalse(worker.is_alive())
                b.transcribe_and_send(self.audio, generation=item.generation)
                route.assert_not_called()
            self.assertEqual(b._voice_test, expected)
            self.assertTrue(b._utterance_queue.empty())
            self.assertIsNot(b.segmenter._audio_queue, old_queue)
            self.assertTrue(b.segmenter._audio_queue.empty())
            self.assertFalse(b.segmenter._utterance)

    def test_queued_gui_command_is_invalid_even_after_two_toggles(self):
        b = self.b
        b._run_daily_action('note', 'test')
        callback = b.gui._post.call_args.args[0]
        b.toggle_voice_test()
        b.toggle_voice_test()
        with patch.object(iris, 'NoteStore') as notes:
            callback()
        notes.assert_not_called()


if __name__ == '__main__':
    unittest.main(verbosity=2)
