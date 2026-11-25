"""Opt-in, button-started LOCAL microphone sample. No network or STT.
Default: 10 seconds. --extended: 20 seconds with three different Greek phrases.
--self-test checks the chosen preset/WAV writing without opening a microphone.
"""
from pathlib import Path
import argparse
import json
import os
import sys
import tempfile
import time
import wave

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import iris_voice_toggle as iris
import numpy as np
from iris_audio import MicrophoneLease, save_wave

SECONDS = 10
REFERENCE = "Ίρις, με ακούς; Σήμερα δοκιμάζουμε την ελληνική φωνή."
EXTENDED_REFERENCE = ("Σήμερα έχει καλό καιρό.\n"
                      "Άνοιξε το σημειωματάριο.\n"
                      "Θέλω να γράψεις ένα σύντομο μήνυμα στα ελληνικά.")


def main(seconds, reference):
    import tkinter as tk
    cfg = iris.load_config()
    device = iris.sd.query_devices(cfg.input_device, "input")
    # Confirm the authorized physical input, regardless of Windows device numbering.
    if "mic in at front panel" not in device["name"].lower():
        raise RuntimeError("Το επιλεγμένο μικρόφωνο δεν είναι η μπροστινή ροζ θύρα")
    folder = ROOT / ".cache" / "mic-check" / (time.strftime("%Y%m%d-%H%M%S") + f"-{os.getpid()}")
    folder.mkdir(parents=True)
    pointer = folder.parent / "current.json"
    metadata = {"pid": os.getpid(), "folder": str(folder), "reference": reference,
                "input_device": cfg.input_device, "device_name": device["name"],
                "sample_rate": cfg.sample_rate, "duration_seconds": seconds,
                "configured_mic_gain": cfg.mic_gain, "audio_gain_applied": 1.0}
    state = {"audio": None, "started": 0.0, "finished": False, "lease": None}

    def release_microphone():
        if state["lease"] is not None:
            state["lease"].release()
            state["lease"] = None

    def status(value, **extra):
        metadata.update(status=value, **extra)
        temporary = pointer.with_suffix(".tmp")
        temporary.write_text(json.dumps(metadata, ensure_ascii=False, indent=2), encoding="utf-8")
        temporary.replace(pointer)

    root = tk.Tk()
    root.title("Ίρις — τοπική δοκιμή μικροφώνου")
    root.geometry("820x520")
    root.configure(bg="#101925")
    tk.Label(root, text=f"Δοκιμή {seconds} δευτερολέπτων", font=("Segoe UI", 21),
             bg="#101925", fg="#72e8ed").pack(pady=(20, 8))
    tk.Label(root, text=f"Μικρόφωνο: {device['name']}", font=("Segoe UI", 10),
             bg="#101925", fg="white").pack()
    tk.Label(root, text="Πάτησε Έναρξη. Μείνε σιωπηλός για 2 δευτερόλεπτα.\n"
             "Όταν εμφανιστεί «ΜΙΛΑ ΤΩΡΑ», διάβασε φυσικά,\nμε μικρή παύση ανάμεσα στις φράσεις:",
             font=("Segoe UI", 12), bg="#101925", fg="white").pack(pady=(18, 8))
    tk.Label(root, text=reference, font=("Segoe UI", 17), wraplength=760,
             bg="#101925", fg="#72e8ed").pack(pady=8)
    message = tk.StringVar(value="Δεν καταγράφεται τίποτα πριν πατήσεις Έναρξη.")
    tk.Label(root, textvariable=message, font=("Segoe UI", 12), wraplength=760,
             bg="#101925", fg="#ffcf7a").pack(pady=12)

    def fail(exc):
        iris.sd.stop()
        release_microphone()
        state["finished"] = True
        status("error", error=str(exc))
        message.set(f"Η δοκιμή απέτυχε: {exc}")

    def progress():
        try:
            if iris.sd.get_stream().active:
                elapsed = time.monotonic() - state["started"]
                if elapsed < 2:
                    message.set(f"ΣΙΩΠΗ — μέτρηση θορύβου: {max(1, int(2 - elapsed + .99))}…")
                else:
                    message.set(f"ΜΙΛΑ ΤΩΡΑ — απομένουν περίπου {max(0, int(seconds - elapsed + .99))} δευτερόλεπτα")
                root.after(100, progress)
                return
            flags = iris.sd.wait()
            release_microphone()
            audio = state["audio"].reshape(-1)
            path = folder / "microphone.wav"
            save_wave(path, audio, cfg.sample_rate)
            state["finished"] = True
            status("done", audio_path=str(path), frames=len(audio),
                   elapsed_seconds=round(time.monotonic() - state["started"], 3),
                   input_overflow=bool(flags and flags.input_overflow), peak=float(np.max(np.abs(audio))))
            (folder / "metadata.json").write_text(json.dumps(metadata, ensure_ascii=False, indent=2), encoding="utf-8")
            message.set("Ολοκληρώθηκε. Το δείγμα έμεινε στο workspace.\nΓύρισε στο Pi με Alt+Tab.")
        except Exception as exc:
            fail(exc)

    def start():
        button.configure(state="disabled")
        try:
            state["lease"] = MicrophoneLease().acquire()
            state["started"] = time.monotonic()
            state["audio"] = iris.sd.rec(int(seconds * cfg.sample_rate), samplerate=cfg.sample_rate,
                                         channels=1, dtype="float32", device=cfg.input_device, blocking=False)
            status("recording")
            progress()
        except Exception as exc:
            fail(exc)

    def close():
        if not state["finished"]:
            iris.sd.stop()
            status("cancelled")  # Partial audio is never saved.
        release_microphone()
        root.destroy()

    button = tk.Button(root, text="Έναρξη", command=start, font=("Segoe UI", 13), width=20)
    button.pack(pady=4)
    tk.Button(root, text="Κλείσιμο / Ακύρωση", command=close).pack(pady=5)
    root.protocol("WM_DELETE_WINDOW", close)
    status("waiting_for_user")
    root.mainloop()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--extended", action="store_true", help="20 seconds; three different Greek phrases")
    parser.add_argument("--self-test", action="store_true", help="Do not open a microphone or GUI")
    args = parser.parse_args()
    seconds = 20 if args.extended else SECONDS
    reference = EXTENDED_REFERENCE if args.extended else REFERENCE
    if args.self_test:
        assert seconds * 16000 == (320000 if args.extended else 160000)
        assert len(reference.splitlines()) == (3 if args.extended else 1)
        with tempfile.TemporaryDirectory(dir=ROOT / ".cache" / "tmp") as directory:
            path = Path(directory) / "test.wav"
            save_wave(path, np.array([-.5, 0, .5], dtype=np.float32), 16000)
            with wave.open(str(path), "rb") as recorded:
                assert (recorded.getnchannels(), recorded.getsampwidth(), recorded.getframerate(), recorded.getnframes()) == (1, 2, 16000, 3)
                samples = np.frombuffer(recorded.readframes(3), dtype="<i2")
                assert samples.tolist() == [-16383, 0, 16383]
        print(f"PASS {seconds}s preset and local WAV writing; microphone was not opened")
    else:
        main(seconds, reference)
