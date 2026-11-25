"""No microphone, real app launch, browser, paste, model or playback."""
import dataclasses
from pathlib import Path
import sys
import unittest
from unittest.mock import Mock, patch
sys.path.insert(0, str(Path(__file__).resolve().parent))
import check_voice as checks
iris = checks.iris


class CommandTests(unittest.TestCase):
    def setUp(self):
        self.b = checks.bridge(iris.load_config())

    def test_natural_opening_forms(self):
        cases = {'Βάλε μου την αριθμομηχανή': ('windows', 'calc'),
                 'Δείξε μου τα αρχεία': ('windows', 'explorer'),
                 'Φέρε το σημειωματάριο': ('windows', 'notepad'),
                 'Πήγαινε στο YouTube': ('web', 'youtube'),
                 'Άνοιξε το γκουγκλ': ('web', 'google'),
                 'Ανοίγεις το Gmail;': ('web', 'gmail'),
                 'Ξεκίνα το GitHub': ('web', 'github'),
                 'Open calculator': ('windows', 'calc')}
        for text, expected in cases.items():
            with self.subTest(text=text):
                self.assertEqual(self.b._parse_intent(text), expected)

    def test_negations_compounds_urls_and_dictation(self):
        for text in ['Μην ανοίξεις το youtube', 'Άνοιξε youtube και gmail',
                     'Άνοιξε https://example.com', 'Άνοιξε file:///C:/secret',
                     'Άνοιξε calc & del test', 'Δεν θέλω να ανοίξεις Google']:
            result = self.b._parse_intent(text)
            self.assertTrue(result is None or result[0] == 'clarify', text)
        self.assertIsNone(self.b._parse_intent('Θέλω να γράψεις μια συνάρτηση Python'))
        self.assertEqual(self.b._parse_intent('πληκτρολόγησε άνοιξε youtube'), ('terminal', 'άνοιξε youtube'))

    def test_date_and_help_are_replies(self):
        for text in ['τι μέρα είναι', 'τι ημερομηνία έχουμε', 'τι μπορείς να κάνεις', 'βοήθεια']:
            self.assertEqual(self.b._parse_intent(text)[0], 'speak')

    def test_allowed_app_opens_without_confirmation_or_shell(self):
        with patch('tkinter.messagebox.askyesno', side_effect=AssertionError('No opening prompt')), patch.object(iris.subprocess, 'Popen') as launch:
            self.b._run_windows_action('calc')
            launch.assert_not_called()
            self.b.gui._post.call_args.args[0]()
            launch.assert_called_once()
            self.assertFalse(launch.call_args.kwargs['shell'])
            self.assertEqual(len(launch.call_args.args[0]), 1)

    def test_browser_opens_only_a_fixed_page_without_prompt(self):
        with patch('tkinter.messagebox.askyesno', side_effect=AssertionError('No opening prompt')), patch.object(iris.webbrowser, 'open', return_value=True) as browser:
            self.b._run_web_action('youtube')
            browser.assert_not_called()
            self.b.gui._post.call_args.args[0]()
            browser.assert_called_once_with('https://www.youtube.com/', new=2)
        self.b.gui._post.reset_mock()
        self.b._run_web_action('https://example.com')
        self.b.gui._post.assert_not_called()

    def test_cancel_and_corpus_block_both_queued_actions(self):
        for action, value in [(self.b._run_web_action, 'google'), (self.b._run_windows_action, 'notepad')]:
            for gate in ['generation', 'corpus', 'stop']:
                self.b._stop_event.clear()
                self.b._corpus_active = False
                action(value)
                callback = self.b.gui._post.call_args.args[0]
                if gate == 'generation': self.b._generation += 1
                elif gate == 'corpus': self.b._corpus_active = True
                else: self.b._stop_event.set()
                with patch.object(iris.webbrowser, 'open') as browser, patch.object(iris.subprocess, 'Popen') as launch:
                    callback()
                browser.assert_not_called()
                launch.assert_not_called()

    def test_ai_cannot_invent_an_open_request(self):
        self.b.cfg = dataclasses.replace(self.b.cfg, ai_enabled=True, intent_parser_enabled=False)
        self.b._wake_gating_enabled = False
        self.b._mode = 'accurate'
        self.b.ai_layer = Mock()
        self.b.ai_layer.process.return_value = {'action': 'windows', 'command': 'notepad'}
        self.b._run_windows_action = Mock()
        with patch.object(iris, 'transcription_reject_reason', return_value=None):
            self.b._route_transcript('Πες μου κάτι ενδιαφέρον', 'el', 1.0)
        self.b._run_windows_action.assert_not_called()

    def test_failed_browser_does_not_claim_success(self):
        self.b._run_web_action('google')
        with patch.object(iris.webbrowser, 'open', return_value=False):
            self.b.gui._post.call_args.args[0]()
        self.assertIn('δεν', self.b.gui.set_status.call_args.args[0])


if __name__ == '__main__':
    unittest.main(verbosity=2)
