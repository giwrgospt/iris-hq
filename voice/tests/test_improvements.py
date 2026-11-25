"""Offline regressions for approved Iris improvements; never opens audio hardware."""
from pathlib import Path
import json
import base64
import dataclasses
import io
import queue
import threading
import time
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import check_voice as checks
iris = checks.iris


class LanguageTests(unittest.TestCase):
    def setUp(self):
        self.cfg = iris.load_config()
        self.bridge = checks.bridge(self.cfg)

    def test_iris_name_spellings_normalized(self):
        cases = {
            "Άιρης, ανοίξε το σημειωματάριο.": "Ίρις, ανοίξε το σημειωματάριο.",
            "Γεια σου Άιρης.": "Γεια σου Ίρις.",
            "Μίλησα με την Άιρη σήμερα.": "Μίλησα με την Ίρις σήμερα.",
            "Δεν είπα Άιρις, είπα ήρα.": "Δεν είπα Ίρις, είπα ήρα.",
            "Άρης μ' ακούς;": "Ίρις μ' ακούς;",
            "Αηρύσ τι ώρα είναι.": "Ίρις τι ώρα είναι.",
            "Δεν είπα Άρις, είπα ήρα.": "Δεν είπα Ίρις, είπα ήρα.",
            "Ήρης, μπορείς να μ' ακούσεις;": "Ίρις, μπορείς να μ' ακούσεις;",
            "Είδα τον Άρη και τον Άρης.": "Είδα τον Άρη και τον Άρης.",
            "Το αεροδρόμιο και ο αέρας.": "Το αεροδρόμιο και ο αέρας.",
        }
        for raw, expected in cases.items():
            with self.subTest(raw=raw):
                self.assertEqual(iris.normalize_iris_name(raw), expected)
        self.assertTrue(iris.is_wake_phrase(iris.normalize_iris_name("Άιρης, τι ώρα είναι;"), self.cfg.wake_phrases))

    def test_observed_wake_variant_preserves_request(self):
        raw = "Άερης, άνοιξε το σημειωματάριο."
        self.assertTrue(iris.is_wake_phrase(raw, self.cfg.wake_phrases))
        self.assertEqual(iris.wake_residual_text(raw, self.cfg.wake_phrases), "άνοιξε το σημειωματάριο.")
        self.assertEqual(iris.correct_transcription(raw), raw)

    def test_approved_personal_wake_variants_preserve_the_request(self):
        for prefix in ["Άιρης", "Γεια σου Άιρις", "Γεια σου Άιρης"]:
            with self.subTest(prefix=prefix):
                raw = prefix + ", άνοιξε το σημειωματάριο."
                self.assertTrue(iris.is_wake_phrase(raw, self.cfg.wake_phrases))
                self.assertEqual(iris.wake_residual_text(raw, self.cfg.wake_phrases), "άνοιξε το σημειωματάριο.")
                with patch.object(iris, "load_custom_corrections", return_value={}):
                    self.assertEqual(iris.correct_transcription(raw), raw)

    def test_personal_wake_variants_do_not_expand_to_names_or_paths(self):
        for text in ["Άρης, με ακούς;", "Γεια σου Άρης", "Μίλησα με την Άιρης σήμερα.",
                     "Άιρης.py", "Άιρης-test.py", "Άιρης_notes", "./Άιρης", "!Άιρης",
                     "Γεια σου Άιρις.py", "Γεια σου Άιρης/notes", "Άιρηςfoo"]:
            with self.subTest(text=text):
                self.assertFalse(iris.is_wake_phrase(text, self.cfg.wake_phrases))
                self.assertEqual(iris.wake_residual_text(text, self.cfg.wake_phrases), text)

    def test_personal_app_spellings_are_only_whitelisted_command_aliases(self):
        for spelling in ["σημιωματάριο", "σημετάριο"]:
            with self.subTest(spelling=spelling):
                self.assertEqual(self.bridge._parse_intent(f"Άνοιξέ μου το {spelling}."), ("windows", "notepad"))
                raw = f"Έγραψα τη λέξη {spelling} στο κείμενο."
                self.assertIsNone(self.bridge._parse_intent(raw))
                with patch.object(iris, "load_custom_corrections", return_value={}):
                    self.assertEqual(iris.correct_transcription(raw), raw)
                for text in [f"Μην ανοίξεις το {spelling}", f"Άνοιξε το {spelling} και την αριθμομηχανή",
                             f"Άνοιξε το {spelling}.py", f"Άνοιξε το {spelling} & calc"]:
                    result = self.bridge._parse_intent(text)
                    self.assertTrue(result is None or result[0] == "clarify", (text, result))

    def test_name_mentions_and_paths_are_not_addresses(self):
        for text in ["Μίλησα με την Άερης σήμερα.", "Άερης.py", "Άερης-test.py", "./Άερης",
                     "αερίστε το δωμάτιο", "Άερης/notes", "iris-test.py", "!Iris"]:
            with self.subTest(text=text):
                self.assertFalse(iris.is_wake_phrase(text, self.cfg.wake_phrases))
                self.assertEqual(iris.wake_residual_text(text, self.cfg.wake_phrases), text)

    def test_polite_allowed_application_requests(self):
        for text in ["Άνοιξέ μου το σημειωματάριο.", "Μπορείς να μου ανοίξεις το σημειωματάριο;",
                     "Παρακαλώ, άνοιξε το σημειωματάριο.", "Θα ήθελα να ανοίξεις το σημειωματάριο.",
                     "Άνοιξε το σημειωματάριο, παρακαλώ."]:
            self.assertEqual(self.bridge._parse_intent(text), ("windows", "notepad"), text)

    def test_negation_compound_and_unknown_requests_never_open(self):
        for text in ["Μην ανοίξεις το σημειωματάριο", "Μπορείς να μην ανοίξεις το σημειωματάριο;",
                     "Δεν θέλω να ανοίξεις το σημειωματάριο", "Άνοιξε το σημειωματάριο και την αριθμομηχανή",
                     "Άνοιξε το notepad.exe & echo hello", "Άνοιξε την τράπεζα", "Άνοιξε σημειωματάριο όχι αριθμομηχανή"]:
            result = self.bridge._parse_intent(text)
            self.assertTrue(result is None or result[0] == "clarify", (text, result))

    def test_ordinary_dictation_stays_ordinary(self):
        for text in ["Θέλω να γράψεις μια συνάρτηση Python", "Μίλησα για το σημειωματάριο σήμερα"]:
            self.assertIsNone(self.bridge._parse_intent(text))
        self.assertEqual(self.bridge._parse_intent("τρέξε python Test_File.py --help"),
                         ("terminal", "python Test_File.py --help"))

    def test_exact_approved_correction_only(self):
        with tempfile.TemporaryDirectory(dir=iris.CACHE_DIR / "tmp") as folder:
            path = Path(folder) / "corrections.json"
            with patch.object(iris, "CORRECTIONS_PATH", path), patch.object(iris, "_CUSTOM_CORRECTIONS_CACHE", None):
                iris.remember_correction("Το άθρισμα.", "Το άθροισμα.")
                self.assertEqual(iris.correct_transcription("Το άθρισμα."), "Το άθροισμα.")
                for raw in ["το άθρισμα.", "Το άθρισμα", "Το άθρισμα του x", "Το_άθρισμα.py"]:
                    self.assertEqual(iris.correct_transcription(raw), raw)
                self.assertEqual(json.loads(path.read_text(encoding="utf-8")), {"Το άθρισμα.": "Το άθροισμα."})
                with self.assertRaises(ValueError):
                    iris.remember_correction("abc", "bad\ncommand")
                path.write_text("invalid json", encoding="utf-8")
                with self.assertRaises(ValueError):
                    iris.remember_correction("abc", "def")
                self.assertEqual(path.read_text(encoding="utf-8"), "invalid json")


class ProfileTests(unittest.TestCase):
    def setUp(self):
        self.cfg = iris.load_config()
        self.b = checks.bridge(self.cfg)
        logging = patch.object(iris, "log")
        logging.start()
        self.addCleanup(logging.stop)

    def test_fast_unknown_never_delivers_or_uses_ai(self):
        self.b._mode = "fast"
        # Strict command profile; fast_dictation=True (default since config 2026-11-23) passes free speech on.
        self.b.cfg = dataclasses.replace(self.cfg, ai_enabled=True, auto_paste=True, fast_dictation=False)
        self.b.ai_layer = Mock()
        self.b._transcribe_audio = Mock(return_value=("Θέλω μια συνάρτηση Python", "el", 0.0))
        self.b._deliver_text = Mock()
        self.b.transcribe_and_send(checks.np.zeros(512))
        self.b._deliver_text.assert_not_called()
        self.b.ai_layer.process.assert_not_called()

    def test_fast_literal_terminal_request_is_not_delivered(self):
        self.b._mode = "fast"
        self.b.cfg = dataclasses.replace(self.cfg, fast_dictation=False)
        self.b._transcribe_audio = Mock(return_value=("τρέξε python abc.py", "el", 0.0))
        self.b._deliver_text = Mock()
        self.b.transcribe_and_send(checks.np.zeros(512))
        self.b._deliver_text.assert_not_called()

    def test_fast_known_request_reaches_confirmation_only(self):
        self.b._mode = "fast"
        self.b._voice_active = False
        self.b._transcribe_audio = Mock(return_value=("Άερης, άνοιξε το σημειωματάριο", "el", 0.0))
        self.b._run_windows_action = Mock()
        self.b._deliver_text = Mock()
        self.b.transcribe_and_send(checks.np.zeros(512))
        self.b._run_windows_action.assert_called_once_with("notepad")
        self.b._deliver_text.assert_not_called()

    def test_calibrated_aliases_open_allowlisted_app_without_prompt(self):
        for mode in ["accurate", "fast"]:
            for raw in ["Άιρης, άνοιξε το σημειωματάριο", "Γεια σου Άιρις, άνοιξε το σημιωματάριο",
                        "Γεια σου Άιρης, άνοιξε το σημετάριο"]:
                with self.subTest(mode=mode, raw=raw):
                    b = checks.bridge(dataclasses.replace(self.cfg, always_on_wake_word=True))
                    b._mode, b._voice_active = mode, False
                    b._transcribe_audio = Mock(return_value=(raw, "el", 1.0))
                    b._deliver_text, b._speak_response = Mock(), Mock()
                    with patch.object(iris.subprocess, "Popen") as launch, \
                            patch("tkinter.messagebox.askyesno", return_value=False) as confirm:
                        b.transcribe_and_send(checks.np.zeros(512))
                        b.gui._post.assert_called()
                        launch.assert_not_called()
                        callback_args = b.gui._post.call_args.args
                        self.assertEqual(len(callback_args), 1, "Expected the queued opening, not a status update")
                        callback_args[0]()
                        confirm.assert_not_called()
                        launch.assert_called_once()
                        self.assertTrue(str(launch.call_args.args[0][0]).endswith('notepad.exe'))
                        self.assertFalse(launch.call_args.kwargs['shell'])
                    b._deliver_text.assert_not_called()

    def test_fast_failure_has_no_fallback(self):
        self.b._mode = "fast"
        self.b._fast = Mock()
        self.b._fast.transcribe.side_effect = RuntimeError("worker failed")
        self.b._transcribe_whisper = Mock()
        with self.assertRaises(RuntimeError):
            self.b._transcribe_audio(checks.np.zeros(512))
        self.b._transcribe_whisper.assert_not_called()

    def test_cancelled_inflight_result_is_discarded(self):
        def recognize(_):
            self.b.cancel_pending()
            return "μην παραδώσεις αυτό", "el", 1.0
        self.b.enqueue_utterance(checks.np.zeros(512))
        self.b._transcribe_audio = Mock(side_effect=recognize)
        self.b._deliver_text = Mock()
        self.b.transcribe_and_send(checks.np.zeros(512))
        self.assertTrue(self.b._utterance_queue.empty())
        self.b._deliver_text.assert_not_called()
        self.assertEqual(self.b._last_raw_text, "")

    def test_old_generation_never_starts_inference(self):
        self.b._generation = 2
        self.b._transcribe_audio = Mock()
        self.b.transcribe_and_send(checks.np.zeros(512), generation=1)
        self.b._transcribe_audio.assert_not_called()

    def test_profile_releases_old_model_and_does_not_open_microphone(self):
        self.b._model = object()
        old = Mock()
        self.b._fast = old
        self.b.segmenter.start = Mock()
        self.b._switch_lock.acquire()
        def make_fast(threads):
            self.assertIsNone(self.b._model)
            self.assertIsNone(self.b._fast)
            old.close.assert_called_once()
            return Mock()
        with patch.object(iris, "FastRecognizer", side_effect=make_fast):
            self.b._switch_mode("fast")
        self.assertTrue(self.b._ready.is_set())
        self.assertFalse(self.b._switch_lock.locked())
        self.b.segmenter.start.assert_not_called()

    def test_fast_profile_rejects_wrong_sample_rate(self):
        self.b.cfg = dataclasses.replace(self.cfg, sample_rate=8000)
        self.b._ready.clear()
        self.b._switch_lock.acquire()
        with patch.object(iris, "FastRecognizer") as factory:
            self.b._switch_mode("fast")
        factory.assert_not_called()
        self.assertFalse(self.b._ready.is_set())
        self.assertIn("16 kHz", self.b._load_error)

    def test_profile_failure_stays_paused_and_does_not_fallback(self):
        self.b._ready.clear()
        self.b._switch_lock.acquire()
        self.b.load_model = Mock()
        with patch.object(iris, "FastRecognizer", side_effect=RuntimeError("no RAM")):
            self.b._switch_mode("fast")
        self.assertFalse(self.b._ready.is_set())
        self.assertFalse(self.b._switch_lock.locked())
        self.b.load_model.assert_not_called()
        self.assertIn("no RAM", self.b._load_error)

    def test_mode_switch_clears_the_listening_indicator(self):
        self.b.segmenter.is_listening = True
        self.b.segmenter.stop.side_effect = lambda: setattr(self.b.segmenter, "is_listening", False)
        try:
            with patch.object(iris.threading, "Thread"):
                self.b.request_mode("fast")
            self.b.gui._post.assert_any_call(setattr, self.b.gui, "listening", False)
        finally:
            if self.b._switch_lock.locked():
                self.b._switch_lock.release()

    def test_microphone_stop_failure_cannot_stick_the_mode_lock(self):
        self.b.segmenter.stop.side_effect = RuntimeError("driver failed")
        with patch.object(iris.threading, "Thread") as thread:
            self.b.request_mode("fast")
        thread.assert_not_called()
        self.assertFalse(self.b._switch_lock.locked())
        self.assertFalse(self.b._ready.is_set())
        self.assertEqual(self.b._generation, 1)
        self.assertIn("driver failed", self.b._load_error)

    def test_cancelled_worker_error_does_not_disable_new_profile(self):
        item = iris.QueuedUtterance(checks.np.zeros(512), time.perf_counter(), 0)
        def next_item(*args, **kwargs):
            if self.b._generation == 0:
                return item
            self.b._stop_event.set()
            raise queue.Empty
        def cancelled(*args):
            self.b._generation += 1
            self.b._mode = "fast"
            raise RuntimeError("old request failed")
        self.b.transcribe_and_send = Mock(side_effect=cancelled)
        with patch.object(self.b._utterance_queue, "get", side_effect=next_item):
            self.b._transcription_worker()
        self.assertTrue(self.b._ready.is_set())
        self.b.segmenter.stop.assert_not_called()

    def test_cancellation_before_queued_open_prevents_application_open(self):
        self.b._run_windows_action("notepad")
        callback = self.b.gui._post.call_args.args[0]
        self.b.cancel_pending()
        with patch("tkinter.messagebox.askyesno", side_effect=AssertionError('No opening prompt')), patch.object(iris.subprocess, "Popen") as launch:
            callback()
        launch.assert_not_called()

    def test_stage_timings_do_not_contain_transcript(self):
        self.b._transcribe_audio = Mock(return_value=("ιδιωτικό κείμενο", "el", 1.0))
        self.b._deliver_text = Mock()
        self.b.transcribe_and_send(checks.np.zeros(512), queued_at=time.perf_counter() - .2, endpoint_seconds=1.024)
        self.assertGreaterEqual(self.b._last_metrics["queue_s"], .19)
        self.assertEqual(self.b._last_metrics["endpoint_audio_s"], 1.024)
        self.assertNotIn("ιδιωτικό", json.dumps(self.b._last_metrics))

    def test_manual_correction_neither_routes_nor_learns_without_confirmation(self):
        self.b._last_raw_text = "παλιό κείμενο"
        self.b._run_windows_action = Mock()
        self.b._deliver_text = Mock()
        with patch("tkinter.simpledialog.askstring", return_value="άνοιξε το σημειωματάριο"), \
             patch("tkinter.messagebox.askyesno", return_value=False), patch.object(iris, "remember_correction") as learn:
            self.b.correct_last_text()
        learn.assert_not_called()
        self.b._run_windows_action.assert_not_called()
        self.b._deliver_text.assert_not_called()
        self.assertEqual(self.b._last_text, "άνοιξε το σημειωματάριο")


class FastProtocolTests(unittest.TestCase):
    def test_pcm_validation(self):
        from iris_fast_asr import decode_request
        payload = lambda a: base64.b64encode(checks.np.asarray(a, dtype="<f4").tobytes()).decode("ascii")
        self.assertEqual(decode_request({"id": 1, "audio": payload([0, .5])}).tolist(), [0, .5])
        for request in [{"id": True, "audio": payload([0])}, {"id": 0, "audio": payload([0])},
                        {"id": 1, "audio": "!!!"}, {"id": 1, "audio": ""},
                        {"id": 1, "audio": payload([float("nan")])}, {"id": 1, "audio": payload([2])}]:
            with self.assertRaises(ValueError):
                decode_request(request)

    def test_low_memory_cannot_spawn(self):
        import iris_fast_asr as fast
        with patch.object(fast, "available_memory", return_value=2 * 2**30), patch.object(fast.subprocess, "Popen") as spawn:
            with self.assertRaises(RuntimeError):
                fast.FastRecognizer()
        spawn.assert_not_called()

    def test_reply_id_mismatch_closes_owned_worker(self):
        from iris_fast_asr import FastRecognizer
        client = FastRecognizer.__new__(FastRecognizer)
        client._closed, client._lock, client._sequence = threading.Event(), threading.Lock(), 0
        client._process = checks.NS(stdin=io.StringIO())
        client._wait = Mock(return_value={"id": 99, "text": "not our reply"})
        client.close = Mock()
        with self.assertRaisesRegex(RuntimeError, "Mismatched"):
            client.transcribe(checks.np.zeros(512))
        client.close.assert_called_once()

    def test_missing_or_unapproved_manifest_cannot_reach_model_files(self):
        import iris_fast_asr as fast
        for data, message in [
            ({"repository": "myned-ai/parakeet-tdt-0.6b-v3-greek", "revision": fast.REVISION, "files": []}, "Incomplete"),
            ({"repository": "unknown", "revision": fast.REVISION, "files": []}, "Unapproved")]:
            with patch.object(fast.Path, "read_text", return_value=json.dumps(data)), \
                 patch.object(fast.Path, "open", side_effect=AssertionError("No weight reads after invalid manifest")):
                with self.assertRaisesRegex(ValueError, message):
                    fast.verify_model_files()

    def test_timeout_is_bounded(self):
        import iris_fast_asr as fast
        client = fast.FastRecognizer.__new__(fast.FastRecognizer)
        client._closed, client._replies = threading.Event(), queue.Queue()
        with patch.object(fast, "available_memory", return_value=4 * 2**30), \
             patch.object(fast.time, "monotonic", side_effect=[0, 100]):
            with self.assertRaises(TimeoutError):
                client._wait(1)


if __name__ == "__main__":
    unittest.main()
