"""Hidden Tk integration smoke check. Hardware, playback and ASR are forbidden."""
from pathlib import Path
import dataclasses
import sys
import tempfile
import time
import tkinter as tk
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import iris_voice_toggle as iris
import iris_corpus as corpus


def main():
    cfg = dataclasses.replace(iris.load_config(), gui_fullscreen=False, start_listening_on_launch=False,
        always_on_wake_word=False, use_silero_vad=False, use_webrtcvad=False, ai_enabled=False, beep=False)
    real_tk, real_toplevel = tk.Tk, tk.Toplevel
    def hidden_root(*args, **kwargs):
        root = real_tk(*args, **kwargs)
        root.withdraw()
        root.geometry("1280x800")
        return root
    def hidden_child(*args, **kwargs):
        child = real_toplevel(*args, **kwargs)
        child.withdraw()
        return child
    with tempfile.TemporaryDirectory(dir=ROOT / ".cache/tmp") as directory, \
         patch.object(corpus, "CORPUS_ROOT", Path(directory) / "corpus"), \
         patch.object(tk, "Tk", side_effect=hidden_root), patch.object(tk, "Toplevel", side_effect=hidden_child), \
         patch.object(iris.sd, "InputStream", side_effect=AssertionError("No microphone in GUI smoke")) as stream, \
         patch.object(iris.sd, "rec", side_effect=AssertionError("No recording in GUI smoke")) as record, \
         patch.object(iris.sd, "play", side_effect=AssertionError("No playback in GUI smoke")) as play, \
         patch.object(iris.sd, "stop"), patch.object(iris, "log"), \
         patch.object(iris, "WhisperModel", side_effect=AssertionError("No model in GUI smoke")) as whisper, \
         patch.object(iris, "FastRecognizer", side_effect=AssertionError("No model in GUI smoke")) as fast:
        bridge = iris.IrisVoiceBridge(cfg)
        try:
            bridge.gui.root.update_idletasks()
            assert bridge.gui.mode.get() == 'meta' and not bridge.gui.mode_buttons
            bridge.gui.voice_test_button.invoke()
            bridge._route_transcript('Ίρις, άνοιξε το σημειωματάριο', 'el', 0.0)
            bridge.gui._drain_ui()
            assert 'Πρόβλεψη: Άνοιγμα εφαρμογής: notepad' in bridge.gui.history.get('1.0', 'end')
            bridge.gui.voice_test_button.invoke()
            assert not bridge._voice_test and not bridge.segmenter.is_listening
            metrics = {"mode": "accurate", "queue_s": .1, "asr_s": 1.2, "routing_s": 0.0, "endpoint_audio_s": 1.024}
            bridge.gui.thread_safe_set_metrics(metrics, time.perf_counter() - 1.3)
            bridge.gui._drain_ui()
            assert metrics["segment_to_ui_s"] >= 1.3 and "Τμήμα→UI" in bridge.gui.metrics.get()
            assert str(bridge.gui.corpus_button.cget("state")) == "normal"
            bridge.gui.corpus_button.invoke()
            assert bridge._corpus_active and bridge._corpus is not None
            recorder = bridge._corpus
            recorder.root.update_idletasks()
            assert len(recorder.store.data["entries"]) == 40
            assert not recorder.recording and recorder.audio is None
            recorder.skip()
            recorder.previous()
            assert recorder.store.data["entries"][0]["status"] == "skipped"
            bridge.request_mode('accurate')
            bridge.gui._drain_ui()
            assert bridge._mode == 'meta' and bridge.gui.mode.get() == 'meta'
            bridge.gui.toggle_button.invoke()
            assert not bridge.segmenter.is_listening
            recorder.close()
            assert not bridge._corpus_active and bridge._corpus is None
            assert not bridge.segmenter.is_listening
            assert not list(Path(directory).rglob("*.wav"))
        finally:
            bridge.close()
            bridge._worker.join(timeout=2)
            bridge._auto_off_worker.join(timeout=2)
        assert not bridge._worker.is_alive() and not bridge._auto_off_worker.is_alive()
        for forbidden in [stream, record, play, whisper, fast]:
            forbidden.assert_not_called()
    print("PASS hidden Tk controls, corpus navigation, mode/hotkey interlocks, paused close; no hardware, playback or ASR model")


if __name__ == "__main__":
    main()
