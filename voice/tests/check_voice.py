"""Run with the workspace Python: check_voice.py [--speech]. No microphone/GUI/OS actions."""
from pathlib import Path
import dataclasses
import json
import queue
import re
import subprocess
import sys
import threading
import time
from types import SimpleNamespace as NS
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import iris_voice_toggle as iris
import numpy as np


def bridge(cfg):
    b = iris.IrisVoiceBridge.__new__(iris.IrisVoiceBridge)
    b.cfg = cfg
    b.gui = Mock()
    b._stop_event = threading.Event()
    b._ready = threading.Event()
    b._ready.set()
    b._engine_lock = threading.RLock()
    b._route_lock = threading.Lock()
    b._voice_test = False
    b._switch_lock = threading.Lock()
    b._generation = 0
    b._mode = "accurate"
    b._fast = None
    b._load_error = ""
    b._last_raw_text = ""
    b._last_metrics = {}
    b._corpus = None
    b._corpus_active = False
    b._pending_tts = 0
    b.segmenter = NS(last_endpoint_seconds=0.0, is_listening=False, _ignore_audio_until=0.0, stop=Mock())
    b._tts_speaking = threading.Event()
    b._tts_lock = threading.Lock()  # Mirrors IrisVoiceBridge.__init__ (guards _pending_tts).
    b._voice_active = True
    b._wake_gating_enabled = True
    b._last_voice_activity_at = 0
    b._last_text = ""
    b._model = None
    b.ai_layer = None
    b._utterance_queue = queue.Queue(maxsize=8)
    return b


def check_input_selection(cfg):
    name = "Mic in at front panel"
    selector = name + ", Windows DirectSound"
    assert cfg.input_device == selector, "This profile must pin the approved physical microphone, not a numeric index"
    front = {"name": name, "hostapi": 0, "max_input_channels": 2}
    camera = {"name": "Μικρόφωνο (USB camera)", "hostapi": 0, "max_input_channels": 1}
    wasapi = {**front, "hostapi": 1}
    hostapi = lambda index: {"name": ("Windows DirectSound", "Windows WASAPI")[index]}
    # Exercise sounddevice's real name/host-API matching without opening hardware.
    with patch.object(iris.sd, "query_hostapis", side_effect=hostapi):
        for devices, expected in [([front, camera, wasapi], 0), ([camera, front, wasapi], 1), ([wasapi, camera, front], 2)]:
            with patch.object(iris.sd, "query_devices", return_value=devices):
                assert iris.sd._get_device_id(selector, "input", raise_on_error=True) == expected
        for devices in ([camera, wasapi], [front, dict(front)]):
            with patch.object(iris.sd, "query_devices", return_value=devices):
                try:
                    iris.sd._get_device_id(selector, "input", raise_on_error=True)
                except ValueError:
                    pass
                else:
                    raise AssertionError("Missing/ambiguous microphone must not select a fallback")
    segmenter = iris.StreamingSegmenter(dataclasses.replace(cfg, use_silero_vad=False, use_webrtcvad=False), Mock())
    with patch.object(iris.sd, "query_devices", side_effect=ValueError("Selected input is missing")), patch.object(iris.sd, "InputStream") as stream:
        try:
            segmenter.start()
        except ValueError:
            pass
        else:
            segmenter.stop()
            raise AssertionError("Microphone lookup failure must abort startup")
        stream.assert_not_called()
        assert not segmenter.is_listening


def word_error_count(reference, actual):
    expected = re.findall(r"\w+", iris._accentless_lower(reference))
    recognized = re.findall(r"\w+", iris._accentless_lower(actual))
    row = list(range(len(recognized) + 1))
    for i, word in enumerate(expected, 1):
        next_row = [i]
        for j, other in enumerate(recognized, 1):
            next_row.append(min(next_row[-1] + 1, row[j] + 1, row[j - 1] + (word != other)))
        row = next_row
    return row[-1], len(expected)


def check_logic(cfg):
    check_input_selection(cfg)
    assert word_error_count("Μία φωνή.", "μια φωνη") == (0, 2)
    assert word_error_count("Καλή μέρα", "καλή") == (1, 2)
    warming = bridge(cfg)
    warming.segmenter = NS(is_listening=True, _ignore_audio_until=101.0)
    with patch.object(iris.time, "monotonic", return_value=100.0):
        warming._listening_status()
        assert warming.gui.thread_safe_set_status.call_args.args[0].startswith("Προετοιμάζω")
        warming.gui._post.assert_any_call(warming.gui.root.after, 1000, warming._listening_status)
        warming.segmenter._ignore_audio_until = 99.0
        warming._listening_status()
        warming.gui.thread_safe_set_status.assert_called_with("Σε ακούω — μίλα ελληνικά.")
        warming.segmenter.is_listening = False
        warming._listening_status()
        assert warming.gui.thread_safe_set_status.call_args.args[0].startswith("Ακρόαση σε παύση")
    original = "Γεια σου Ίρις, γράψε μου μια συνάρτηση Python για το iris_voice.py"
    expected = "γράψε μου μια συνάρτηση Python για το iris_voice.py"
    assert iris.wake_residual_text(original) == expected
    for text in ["iris_voice.py", "iris.py", "subiris", "Μίλησα με την Ίρις σήμερα.",
                 "αερίς.py", "Μίλησα με την Αερίς σήμερα.", "αερίστε το δωμάτιο."]:
        assert not iris.is_wake_phrase(text, cfg.wake_phrases), text
        assert iris.wake_residual_text(text, cfg.wake_phrases) == text
        assert iris.correct_transcription(text) == text
    assert iris.correct_transcription(expected) == expected
    for gating in (False, True):
        for phrase in ("Ίρις, με ακούς;", "Άιρις, μ'ακούς;", "Άιρις, Μακούς;", "αερίς, μακούς"):
            addressed = bridge(cfg)
            addressed._wake_gating_enabled = gating
            addressed._voice_active = not gating
            addressed._transcribe_audio = Mock(return_value=(phrase, "el", 1.0))
            addressed._speak_response = Mock()
            addressed.transcribe_and_send(np.zeros(16000, dtype=np.float32))
            addressed._speak_response.assert_called_once_with("Σε ακούω, χρήστη.")
            # The shown text spells the name as "Ίρις" (normalize_iris_name); raw ASR is kept as-is.
            assert addressed._voice_active and addressed._last_raw_text == phrase
            assert addressed._last_text == iris.normalize_iris_name(phrase), addressed._last_text
    decoded = bridge(cfg)
    model = Mock()
    model.transcribe.return_value = ([NS(text="Σωστή δοκιμή.")], NS(language="el", language_probability=1.0))
    decoded.load_model = Mock(return_value=model)
    assert decoded._transcribe_whisper(np.zeros(16000, dtype=np.float32))[0] == "Σωστή δοκιμή."
    kwargs = model.transcribe.call_args.kwargs
    assert kwargs["temperature"] == 0.0 and kwargs["best_of"] == 1
    assert kwargs["without_timestamps"] == (not cfg.word_timestamps)
    assert iris.transcription_reject_reason("ναι ναι ναι", "ναι ναι ναι", cfg, True) is None
    b = bridge(cfg)
    assert b._parse_intent("τρέξε python Test_File.py --help") == ("terminal", "python Test_File.py --help")
    assert b._parse_intent("άνοιξε σημειωματάριο") == ("windows", "notepad")
    assert b._parse_intent("Άνοιξε το σημειωματάριο.") == ("windows", "notepad")
    assert b._parse_intent(expected) is None
    assert b._parse_intent("σβήσε τα αρχεία μου") is None
    b._transcribe_audio = Mock(return_value=(original, "el", 1.0))
    b._voice_active = False
    b.transcribe_and_send(np.zeros(16000, dtype=np.float32))
    assert b._voice_active and b._last_text == expected
    b.enqueue_utterance("first")
    b.enqueue_utterance("second")
    assert [b._utterance_queue.get_nowait().audio, b._utterance_queue.get_nowait().audio] == ["first", "second"]
    with patch.object(iris.subprocess, "Popen") as popen:
        b._run_windows_action("start notepad & echo unexpected")
        b.gui._post.assert_not_called()
        b._run_windows_action("notepad")
        b.gui._post.assert_called_once()
        popen.assert_not_called()  # GUI confirmation must happen before any process exists.
    with patch.object(iris, "focus_window_by_title", return_value=False), patch.object(iris, "send_native_ctrl_v") as paste:
        b.paste_to_active_window("hello")
        b.paste_to_active_window("one\ntwo")
        paste.assert_not_called()
    b._transcribe_whisper = Mock(side_effect=RuntimeError("simulated model error"))
    b._transcribe_google = Mock()
    try:
        b._transcribe_audio = iris.IrisVoiceBridge._transcribe_audio.__get__(b)
        b._transcribe_audio(np.zeros(512, dtype=np.float32))
        raise AssertionError("STT failure should be visible")
    except RuntimeError:
        pass
    b._transcribe_google.assert_not_called()
    b.cfg = dataclasses.replace(cfg, ai_enabled=True, intent_parser_enabled=False)
    b._transcribe_audio = Mock(return_value=("Πώς λειτουργεί η βαρύτητα;", "el", 1.0))
    b.ai_layer = NS(process=lambda _: None)
    b._deliver_text = Mock()
    b.transcribe_and_send(np.zeros(16000, dtype=np.float32))
    b._deliver_text.assert_not_called()
    ai = iris.IrisAILayer.__new__(iris.IrisAILayer)
    ai.cfg, ai._provider, ai._available = cfg, "openai_compatible", True
    for payload in [{"action": "speak", "text": None}, {"action": ["windows"], "command": "notepad"}, {"action": "unknown"}]:
        ai._client = NS(chat=NS(completions=NS(create=lambda **k: NS(choices=[NS(message=NS(content=json.dumps(payload)))]))))
        assert ai.process("test") is None
    g = iris.IrisVoiceGUI.__new__(iris.IrisVoiceGUI)
    g._closed, g._ui_queue, g.root = False, queue.SimpleQueue(), Mock()
    g.thread_safe_update_text("Ελληνικά")
    g.root.after.assert_not_called()
    assert g._ui_queue.qsize() == 1
    completed = threading.Event()
    failures = []
    with patch.object(iris, "_speak_piper_sync", side_effect=RuntimeError("simulated TTS failure")):
        iris.speak("Δοκιμή", dataclasses.replace(cfg, tts_provider="piper", tts_fallback_provider=""),
                   on_finished=completed.set, on_error=failures.append)
        assert completed.wait(5) and failures
    print("PASS named microphone pinning/fail-closed, truthful microphone readiness, text preservation, wake+request routing, FIFO, safe actions/paste, explicit STT/TTS failures, AI validation, Tk queue")


def check_segmentation(cfg):
    class Classifier:
        def __init__(self, cfg): pass
        def reset(self): pass
        def is_speech_block(self, block): return bool(np.max(np.abs(block)) > .01)
    voiced = np.full(512, .1, dtype=np.float32)
    quiet = np.zeros(512, dtype=np.float32)
    emitted = []
    with patch.object(iris, "SileroVAD", Classifier), patch.object(iris.time, "monotonic", return_value=10.0), patch.object(iris, "external_mute_requested", return_value=False):
        s = iris.StreamingSegmenter(cfg, emitted.append)
        s._clear_state()
        for block in [quiet] * 12 + [voiced] * 100 + [quiet] * 40:
            s._handle_block(block)
        assert len(emitted) == 1 and len(emitted[0]) > 3 * cfg.sample_rate
        emitted.clear()
        for block in [voiced] * 1100 + [quiet] * 40:
            s._handle_block(block)
        assert len(emitted) >= 3
        assert all(len(x) <= int(cfg.max_utterance_seconds * cfg.sample_rate) + 512 for x in emitted)
        emitted.clear()
        s.input_suppressed = lambda: True
        for block in [voiced] * 100 + [quiet] * 40:
            s._handle_block(block)
        assert not emitted
    # Actual bundled ONNX inference, not a simulated classifier.
    vad = iris.SileroVAD(cfg)
    assert not vad.is_speech_block(quiet)
    print("PASS complete multi-block phrases, audio-time pause detection, max duration, TTS suppression, real Silero v6 contract")


def check_speech(cfg):
    from faster_whisper.audio import decode_audio
    voice = sys.argv[sys.argv.index("--voice") + 1] if "--voice" in sys.argv else "piper"
    out = ROOT / ".cache" / ("speech-check" if voice == "piper" else "speech-check-edge")
    out.mkdir(parents=True, exist_ok=True)
    phrases = ["Γεια σου Ίρις. Με ακούς;", "Άνοιξε το σημειωματάριο.",
               "Θέλω να γράψεις μια συνάρτηση που υπολογίζει το άθροισμα δύο αριθμών.",
               "Σήμερα θα ελέγξουμε τον κώδικα Python και θα ανοίξουμε το GitHub."]
    b = bridge(cfg)
    started = time.perf_counter()
    b.load_model()
    load_seconds = time.perf_counter() - started
    records = []
    for i, expected in enumerate(phrases):
        wav = out / f"greek-{i + 1}{'.mp3' if voice == 'edge' else '.wav'}"
        if not wav.exists() or not wav.stat().st_size:
            if voice == "edge":
                import asyncio
                import edge_tts
                part = wav.with_suffix(".part.mp3")
                asyncio.run(edge_tts.Communicate(expected, voice=cfg.tts_voice).save(str(part)))
                part.replace(wav)
            else:
                p = subprocess.run([sys.executable, "-m", "piper", "-m", cfg.piper_model_path,
                                    "-c", cfg.piper_config_path, "-f", str(wav)],
                                   input=expected + "\n", text=True, encoding="utf-8",
                                   capture_output=True, timeout=90, cwd=ROOT)
                if p.returncode:
                    raise RuntimeError(p.stderr[-2000:])
        audio = decode_audio(str(wav), sampling_rate=cfg.sample_rate)
        started = time.perf_counter()
        actual, language, probability = b._transcribe_whisper(audio)
        seconds = time.perf_counter() - started
        chunks = []
        s = iris.StreamingSegmenter(cfg, chunks.append)
        s._clear_state()
        padded = np.pad(audio, (512 * 12, 512 * 45))
        padded = np.pad(padded, (0, (-len(padded)) % 512))
        for frame in padded.reshape(-1, 512):
            s._handle_block(frame)
        assert chunks, f"Real Silero failed to emit speech: {expected}"
        assert actual.strip() and any("α" <= c <= "ω" for c in actual.lower()), actual
        records.append({"expected": expected, "actual": actual, "audio_seconds": round(len(audio) / 16000, 2),
                        "decode_seconds": round(seconds, 2), "utterances": len(chunks), "language": language})
    def distance(a, b):
        previous = list(range(len(b) + 1))
        for i, word in enumerate(a, 1):
            current = [i]
            for j, other in enumerate(b, 1):
                current.append(min(current[-1] + 1, previous[j] + 1, previous[j - 1] + (word != other)))
            previous = current
        return previous[-1]
    edits = words = 0
    for record in records:
        expected = re.findall(r"\w+", iris._accentless_lower(record["expected"]))
        actual = re.findall(r"\w+", iris._accentless_lower(record["actual"]))
        edits += distance(expected, actual)
        words += len(expected)
    report = {"scope": f"Synthetic Greek {voice} speech, NOT the user's live microphone", "model": cfg.model,
              "beam_size": cfg.beam_size, "word_error_rate": round(edits / words, 3),
              "load_seconds": round(load_seconds, 2), "samples": records}
    label = re.sub(r"[^\w-]", "_", Path(cfg.model).name)
    (out / f"results-{label}-beam{cfg.beam_size}.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(report, ensure_ascii=False, indent=2))


def check_cached_reference(cfg):
    """A repeatable offline quality check; this is not a live-microphone accuracy claim."""
    from faster_whisper.audio import decode_audio
    folder = ROOT / ".cache" / "speech-check-google"
    reference = json.loads((folder / "reference.json").read_text(encoding="utf-8"))["text"]
    b = bridge(cfg)
    audio = decode_audio(str(folder / "reference.mp3"), sampling_rate=16000)
    start = time.perf_counter()
    actual, language, _ = b._transcribe_whisper(audio)
    errors, words = word_error_count(reference, actual)
    wer = errors / words
    assert language == "el" and wer <= .15, f"Greek reference regression: WER={wer:.3f}; {actual}"
    print(json.dumps({"check": "cached synthetic Greek reference", "word_errors": errors,
                      "reference_words": words, "seconds_including_load": round(time.perf_counter() - start, 2),
                      "actual": actual}, ensure_ascii=False))


def check_microphone_sample(cfg):
    """Replay the pinned, approved 10s baseline; never record or follow a newer diagnostic sample."""
    import wave
    meta = json.loads((ROOT / ".cache/mic-check/reference-10s.json").read_text(encoding="utf-8"))
    assert meta["status"] == "done" and not meta["input_overflow"]
    path = Path(meta["audio_path"]).resolve()
    assert path.is_relative_to((ROOT / ".cache/mic-check").resolve())
    with wave.open(str(path), "rb") as source:
        assert source.getframerate() == cfg.sample_rate and source.getnchannels() == 1
        raw = np.frombuffer(source.readframes(source.getnframes()), dtype="<i2").astype(np.float32) / 32768
    chunks = []
    with patch.object(iris, "log", lambda _: None), patch.object(iris, "external_mute_requested", return_value=False):
        s = iris.StreamingSegmenter(cfg, chunks.append)
        s._clear_state()
        audio = np.clip(raw * cfg.mic_gain, -1, 1)
        for i in range(0, len(audio), 512):
            block = audio[i:i + 512]
            s._handle_block(np.pad(block, (0, 512 - len(block))))
        for _ in range(40):
            s._handle_block(np.zeros(512, dtype=np.float32))
    assert len(chunks) == 1, "The reference contains one phrase; a trailing noise chunk is a regression"
    b = bridge(cfg)
    b._wake_gating_enabled = bool(cfg.wake_toggle_enabled or cfg.always_on_wake_word)
    started = time.perf_counter()
    result = b._transcribe_audio(chunks[0])
    text = result[0]
    assert iris.is_wake_phrase(text, cfg.wake_phrases), text
    residual = iris.wake_residual_text(text, cfg.wake_phrases)
    key = iris.canonical_greek(residual)
    assert key.startswith(("μακουσ", "μεακουσ")), text
    assert key.endswith("σημεραδοκιμαζουμετηνελληνικηφωνη"), text
    assert "<unk>" not in text
    b._transcribe_audio = Mock(return_value=result)
    b._deliver_text = Mock()
    b.transcribe_and_send(chunks[0])
    b._deliver_text.assert_called_once_with(residual)
    print(json.dumps({"check": "approved 10-second baseline: VAD → STT → routing", "chunks": len(chunks),
                      "seconds_including_load": round(time.perf_counter() - started, 2), "actual": text}, ensure_ascii=False))


if __name__ == "__main__":
    cfg = iris.load_config()
    if "--model" in sys.argv:
        cfg.model = sys.argv[sys.argv.index("--model") + 1]
    if "--beam" in sys.argv:
        cfg.beam_size = int(sys.argv[sys.argv.index("--beam") + 1])
    with patch.object(iris, "log", lambda _: None):
        check_logic(cfg)
        check_segmentation(cfg)
    if "--speech" in sys.argv:
        check_speech(cfg)
    if "--reference" in sys.argv:
        check_cached_reference(cfg)
    if "--microphone-sample" in sys.argv:
        check_microphone_sample(cfg)
