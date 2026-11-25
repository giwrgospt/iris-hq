"""Button-started local personal voice corpus: 30 development + 10 held-out phrases.

No ASR, TTS, training, network, or automatic microphone opening. Only explicitly
accepted takes reach disk; unaccepted audio stays in memory and is discarded.
"""
from __future__ import annotations

from copy import deepcopy
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import re
import time
import uuid
import wave

import numpy as np
import sounddevice as sd
from iris_audio import MicrophoneLease, save_wave

APP = Path(__file__).resolve().parent
CORPUS_ROOT = APP / ".cache/personal-corpus"
# Fine-tune read-aloud sets (iris-asr-lab/finetune/make_phrases.py); recorded per set, training only.
FINETUNE_PHRASES = APP / "iris-asr-lab/finetune/phrases"
FINETUNE_ROOT = APP / ".cache/finetune-corpus"


def finetune_plan(name):
    if not re.fullmatch(r"set-\d{2}", name):
        raise ValueError("Το σετ γράφεται set-01 … set-12")
    rows = [line.split("\t", 1) for line in (FINETUNE_PHRASES / f"{name}.tsv").read_text(encoding="utf-8").splitlines() if line.strip()]
    return [{"id": f"{name}-{i:02d}", "split": "train", "category": c, "prompt": t} for i, (c, t) in enumerate(rows, 1)]


def prompt_plan(plan=None):
    if plan:
        return finetune_plan(plan)
    development = [
        ("wake", "Ίρις, με ακούς;"),
        ("wake", "Γεια σου Ίρις."),
        ("command", "Ίρις, τι ώρα είναι;"),
        ("command", "Ίρις, άνοιξε το σημειωματάριο."),
        ("command", "Ίρις, άνοιξε την αριθμομηχανή."),
        ("command", "Μπορείς να μου ανοίξεις το σημειωματάριο;"),
        ("command", "Παρακαλώ, άνοιξε την εξερεύνηση αρχείων."),
        ("command", "Άνοιξέ μου το σημειωματάριο."),
        ("negative", "Μην ανοίξεις το σημειωματάριο."),
        ("negative", "Δεν θέλω να ανοίξεις την αριθμομηχανή."),
        ("ambiguous", "Άνοιξε το σημειωματάριο και την αριθμομηχανή."),
        ("negative", "Μίλησα με την Ίρις σήμερα."),
        ("negative", "Αερίστε το δωμάτιο."),
        ("negative", "Δεν είπα Ίρις, είπα Ήρα."),
        ("dictation", "Αύριο θα περάσω από το φαρμακείο."),
        ("dictation", "Σήμερα έχει καλό καιρό."),
        ("dictation", "Το ραντεβού είναι την Πέμπτη στις πέντε."),
        ("dictation", "Χρειάζομαι ένα σύντομο μήνυμα στα ελληνικά."),
        ("dictation", "Γράψε μια λίστα με τα πράγματα που πρέπει να αγοράσω."),
        ("dictation", "Θέλω να αλλάξω την τελευταία πρόταση."),
        ("dictation", "Η παραγγελία θα παραδοθεί την επόμενη εβδομάδα."),
        ("dictation", "Κράτησε το αρχικό κείμενο χωρίς αλλαγές."),
        ("code", "Θέλω μια συνάρτηση Python που προσθέτει δύο αριθμούς."),
        ("code", "Έλεγξε το αρχείο main.py χωρίς να το αλλάξεις."),
        ("code", "Το μήνυμα σφάλματος εμφανίζεται όταν πατάω αποθήκευση."),
        ("code", "Πρόσθεσε έναν έλεγχο για κενό όνομα χρήστη."),
        ("numbers", "Το σύνολο είναι είκοσι τρία ευρώ και πενήντα λεπτά."),
        ("numbers", "Η νέα έκδοση είναι η τρία τελεία δύο."),
        ("personal", "Πες μία φράση που χρησιμοποιείς συχνά στη δουλειά σου."),
        ("personal", "Πες ένα συνηθισμένο αίτημά σου με ένα δύσκολο όνομα ή όρο."),
    ]
    holdout = [
        ("wake", "Ίρις, μπορείς να με ακούσεις;"),
        ("command", "Θα ήθελα να ανοίξεις το σημειωματάριο."),
        ("command", "Άνοιξε την αριθμομηχανή, παρακαλώ."),
        ("negative", "Μπορείς να μην ανοίξεις το σημειωματάριο;"),
        ("negative", "Χθες συζήτησα με την Ίρις για τη δουλειά."),
        ("dictation", "Την Παρασκευή θα παραλάβω τα έγγραφα από το γραφείο."),
        ("dictation", "Στείλε μου πρώτα το προσχέδιο για να το ελέγξω."),
        ("code", "Η συνάρτηση πρέπει να επιστρέφει μια άδεια λίστα όταν δεν υπάρχουν αποτελέσματα."),
        ("numbers", "Η συνάντηση μεταφέρθηκε για τις δέκα και σαράντα πέντε."),
        ("personal", "Πες μία διαφορετική καθημερινή φράση που δεν χρησιμοποίησες στα προηγούμενα δείγματα."),
    ]
    return [{"id": f"{split}-{i:02d}", "split": split, "category": category, "prompt": text}
            for split, phrases in [("development", development), ("holdout", holdout)]
            for i, (category, text) in enumerate(phrases, 1)]


def utc_now():
    return datetime.now(timezone.utc).isoformat()


class CorpusStore:
    def __init__(self, folder, cfg, plan=None):
        self.plan = plan
        self.folder = Path(folder).resolve()
        if not self.folder.is_relative_to(APP.parent.resolve()):
            raise ValueError("Corpus must remain inside the workspace")
        self.folder.mkdir(parents=True, exist_ok=True)
        self.path = self.folder / "manifest.json"
        self.lease = MicrophoneLease(self.folder / "session.lock")
        try:
            self.lease.acquire()
        except RuntimeError as exc:
            raise RuntimeError("Αυτή η συνεδρία δειγμάτων είναι ήδη ανοιχτή.") from exc
        try:
            if self.path.exists():
                self.data = json.loads(self.path.read_text(encoding="utf-8"))
                self.validate()
                if (self.data["sample_rate"] != cfg.sample_rate or self.data["input_device"] != cfg.input_device
                        or self.data["configured_mic_gain"] != cfg.mic_gain):
                    raise ValueError("Άλλαξαν οι ρυθμίσεις εισόδου· δημιούργησε νέα συνεδρία με --new.")
            else:
                self.data = {"schema": 1, "created_utc": utc_now(), "sample_rate": cfg.sample_rate,
                    "input_device": cfg.input_device, "configured_mic_gain": cfg.mic_gain,
                    "audio_gain_applied": 1.0, "holdout_usage": "evaluation_only",
                    **({"plan": plan, "usage": "training"} if plan else {}),
                    "entries": [{**item, "status": "pending", "takes": []} for item in prompt_plan(plan)]}
                self._save(self.data)
        except BaseException:
            self.close()
            raise

    def validate(self):
        if self.data.get("schema") != 1 or self.data.get("holdout_usage") != "evaluation_only":
            raise ValueError("Unsupported corpus schema")
        entries = self.data.get("entries", [])
        if self.data.get("plan") != self.plan:
            raise ValueError("Άλλο σετ φράσεων σε αυτόν τον φάκελο")
        expected = prompt_plan(self.plan)
        if len(entries) != len(expected):
            raise ValueError("Invalid prompt count")
        for entry, template in zip(entries, expected):
            if any(entry.get(k) != v for k, v in template.items()):
                raise ValueError("Prompt or development/holdout assignment changed")
            if entry.get("status") not in {"pending", "accepted", "skipped"}:
                raise ValueError("Invalid sample status")
            if entry["status"] == "accepted" and not entry.get("takes"):
                raise ValueError("Accepted sample has no recording")
            for take in entry.get("takes", []):
                path = self.folder / take["file"]
                if Path(take["file"]).name != take["file"] or not path.resolve().is_relative_to(self.folder):
                    raise ValueError("Invalid recording path")
                if take.get("reference_confirmed") is not True or not isinstance(take.get("reference"), str) or not take["reference"].strip():
                    raise ValueError("Missing confirmed reference")
                with path.open("rb") as source:
                    if hashlib.file_digest(source, "sha256").hexdigest() != take["sha256"]:
                        raise ValueError("Recording checksum mismatch")

    def _save(self, data):
        temporary = self.path.with_suffix(".tmp")
        temporary.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
        temporary.replace(self.path)
        self.data = data

    def accept(self, index, audio, reference, confirmed, device, overflow=False):
        if confirmed is not True or not reference.strip() or len(reference) > 2000:
            raise ValueError("Επιβεβαίωσε το κείμενο που πραγματικά είπες πριν αποθηκεύσεις.")
        if overflow:
            raise ValueError("Υπήρξε απώλεια ήχου. Επανάλαβε το δείγμα.")
        audio = np.asarray(audio, dtype=np.float32)
        if audio.ndim != 1 or not 0 < len(audio) <= 20 * self.data["sample_rate"] or not np.isfinite(audio).all():
            raise ValueError("Μη έγκυρος ήχος")
        updated = deepcopy(self.data)
        entry = updated["entries"][index]
        path = self.folder / f"{entry['id']}-{uuid.uuid4().hex[:12]}.wav"
        if path.exists():
            raise FileExistsError(path)
        try:
            save_wave(path, audio, self.data["sample_rate"])
            with path.open("rb") as source:
                digest = hashlib.file_digest(source, "sha256").hexdigest()
            entry["takes"].append({"file": path.name, "sha256": digest, "reference": reference.strip(),
                "reference_confirmed": True, "accepted_utc": utc_now(), "device": device,
                "frames": len(audio), "duration_seconds": len(audio) / self.data["sample_rate"],
                "peak": float(np.max(np.abs(audio))), "clipped_fraction": float(np.mean(np.abs(audio) >= .995)),
                "input_overflow": False})
            entry["status"] = "accepted"
            self._save(updated)
        except BaseException:
            path.unlink(missing_ok=True)
            path.with_suffix(".part").unlink(missing_ok=True)
            raise

    def skip(self, index):
        updated = deepcopy(self.data)
        if updated["entries"][index]["status"] != "accepted":
            updated["entries"][index]["status"] = "skipped"
            self._save(updated)

    def close(self):
        self.lease.release()


def latest_folder():
    sessions = list(CORPUS_ROOT.glob("*/manifest.json"))
    return max(sessions, key=lambda path: path.stat().st_mtime).parent if sessions else None


def new_folder():
    return CORPUS_ROOT / (datetime.now().strftime("%Y%m%d-%H%M%S") + "-" + uuid.uuid4().hex[:6])


class CorpusRecorder:
    def __init__(self, parent, cfg, on_close=lambda: None, folder=None, new=False, plan=None):
        import tkinter as tk
        self.cfg, self.on_close = cfg, on_close
        self.root = tk.Toplevel(parent) if parent is not None else tk.Tk()
        try:
            if plan:  # one resumable folder per fine-tune set
                folder = folder or FINETUNE_ROOT / plan
            self.store = CorpusStore(folder or (None if new else latest_folder()) or new_folder(), cfg, plan)
        except BaseException:
            self.root.destroy()
            raise
        self.root.title("Ίρις — προσωπικά δείγματα, μόνο τοπικά")
        self.root.geometry("900x650")
        self.root.minsize(760, 610)
        self.audio = None
        self.recording = False
        self.closed = False
        self.lease = None
        self.overflow = False
        self.device = None
        self.started = 0.0
        self.record_seconds = 0
        self.index = next((i for i, e in enumerate(self.store.data["entries"]) if e["status"] == "pending"), 0)
        self.title = tk.StringVar()
        self.prompt = tk.StringVar()
        self.message = tk.StringVar(value="Δεν καταγράφεται τίποτα πριν πατήσεις Εγγραφή.")
        self.confirmed = tk.BooleanVar(value=False)
        self.seconds = tk.IntVar(value=8)
        tk.Label(self.root, textvariable=self.title, font=("Segoe UI", 17)).pack(pady=12)
        tk.Label(self.root, text=(f"Σετ εκπαίδευσης {plan}: διάβασε φυσικά τη φράση. Μένει τοπικά μέχρι να το ανεβάσεις εσύ." if plan else
                 "30 δείγματα ανάπτυξης + 10 ανεξάρτητα ελέγχου. Καμία αυτόματη εκμάθηση ή αποστολή."),
                 wraplength=840).pack()
        tk.Label(self.root, textvariable=self.prompt, font=("Segoe UI", 17), wraplength=840).pack(padx=20, pady=18)
        duration = tk.Frame(self.root)
        duration.pack()
        tk.Label(duration, text="Διάρκεια λήψης (δευτερόλεπτα):").pack(side="left")
        tk.OptionMenu(duration, self.seconds, 6, 8, 12).pack(side="left")
        tk.Label(self.root, text="Πάτησε Εγγραφή, μείνε ήσυχος για 1 δευτερόλεπτο και μετά μίλα φυσικά.").pack(pady=6)
        controls = tk.Frame(self.root)
        controls.pack(pady=6)
        self.record_button = tk.Button(controls, text="Εγγραφή", command=self.record, width=18)
        self.record_button.pack(side="left", padx=6)
        tk.Button(controls, text="Απόρριψη / Επανάληψη", command=self.discard).pack(side="left", padx=6)
        tk.Button(controls, text="Άκουσμα", command=self.play).pack(side="left", padx=6)
        tk.Label(self.root, text="Έλεγξε ή διόρθωσε τι ΠΡΑΓΜΑΤΙΚΑ είπες, όχι τι έγραφε η προτροπή:").pack(pady=(14, 4))
        self.reference = tk.Text(self.root, height=3, width=85, wrap="word", font=("Segoe UI", 12))
        self.reference.pack(padx=20, fill="x")
        tk.Checkbutton(self.root, text="Επιβεβαιώνω ότι αυτό είναι το κείμενο που πραγματικά είπα.",
                       variable=self.confirmed).pack(pady=8)
        self.accept_button = tk.Button(self.root, text="Αποθήκευση και επόμενο", command=self.accept, state="disabled")
        self.accept_button.pack()
        tk.Label(self.root, textvariable=self.message, wraplength=840, fg="#784000").pack(pady=12)
        navigation = tk.Frame(self.root)
        navigation.pack()
        tk.Button(navigation, text="Προηγούμενο", command=self.previous).pack(side="left", padx=8)
        tk.Button(navigation, text="Παράλειψη / Επόμενο", command=self.skip).pack(side="left", padx=8)
        tk.Button(navigation, text="Κλείσιμο", command=self.close).pack(side="left", padx=8)
        tk.Label(self.root, text=str(self.store.folder), wraplength=850, font=("Segoe UI", 9)).pack(pady=10)
        self.root.protocol("WM_DELETE_WINDOW", self.close)
        self.render()

    def render(self):
        entries = self.store.data["entries"]
        if self.index >= len(entries):
            self.title.set("Ο κύκλος ολοκληρώθηκε")
            accepted = sum(e["status"] == "accepted" for e in entries)
            self.prompt.set(f"Αποθηκεύτηκαν {accepted}/{len(entries)} φράσεις. Οι υπόλοιπες παραλείφθηκαν.")
            self.record_button.configure(state="disabled")
            return
        entry = entries[self.index]
        group = {"development": "ΑΝΑΠΤΥΞΗ", "train": "ΕΚΠΑΙΔΕΥΣΗ"}.get(entry["split"], "ΕΛΕΓΧΟΣ — όχι για ρυθμίσεις/διορθώσεις")
        self.title.set(f"{self.index + 1}/{len(entries)} · {group} · {entry['status']}")
        self.prompt.set(entry["prompt"])
        self.reference.delete("1.0", "end")
        text = entry["takes"][-1]["reference"] if entry["takes"] else ("" if entry["category"] == "personal" else entry["prompt"])
        self.reference.insert("1.0", text)
        self.confirmed.set(False)
        self.record_button.configure(state="normal")
        self.accept_button.configure(state="disabled")

    def record(self):
        if self.recording or self.index >= len(self.store.data["entries"]):
            return
        try:
            self.discard(announce=False)
            self.device = dict(sd.query_devices(self.cfg.input_device, "input"))
            if "mic in at front panel" not in self.device["name"].lower():
                raise RuntimeError("Δεν επιλέχθηκε η εγκεκριμένη μπροστινή ροζ θύρα.")
            self.lease = MicrophoneLease().acquire()
            self.started = time.monotonic()
            self.record_seconds = self.seconds.get()
            self.recording = True
            self.audio = sd.rec(int(self.record_seconds * self.cfg.sample_rate), samplerate=self.cfg.sample_rate,
                                channels=1, dtype="float32", device=self.cfg.input_device, blocking=False)
            self.record_button.configure(state="disabled")
            self.progress()
        except Exception as exc:
            self.discard(announce=False)
            self.message.set(f"Δεν ξεκίνησε η λήψη: {exc}")

    def progress(self):
        if self.closed or not self.recording:
            return
        try:
            if sd.get_stream().active:
                elapsed = time.monotonic() - self.started
                self.message.set("ΣΙΩΠΗ για 1 δευτερόλεπτο…" if elapsed < 1 else
                                 f"ΜΙΛΑ ΤΩΡΑ — απομένουν περίπου {max(0, int(self.record_seconds - elapsed + .99))} δευτερόλεπτα")
                self.root.after(100, self.progress)
                return
            flags = sd.wait()
            self.recording = False
            self.lease.release()
            self.lease = None
            self.overflow = bool(flags and flags.input_overflow)
            self.audio = self.audio.reshape(-1)
            if not self.audio.size or not np.isfinite(self.audio).all():
                raise ValueError("Το μικρόφωνο επέστρεψε μη έγκυρα δείγματα.")
            self.confirmed.set(False)
            self.accept_button.configure(state="normal" if not self.overflow else "disabled")
            self.record_button.configure(state="normal")
            self.message.set("Χάθηκε ήχος — επανάλαβε τη λήψη." if self.overflow else
                             "Η λήψη είναι μόνο στη μνήμη. Άκουσέ την, έλεγξε το κείμενο και επιβεβαίωσε για αποθήκευση.")
            if not self.overflow and np.max(np.abs(self.audio)) < .001:
                self.message.set(self.message.get() + " Προσοχή: πολύ χαμηλή στάθμη — έλεγξέ την με Άκουσμα.")
            elif not self.overflow and np.mean(np.abs(self.audio) >= .995) > .01:
                self.message.set(self.message.get() + " Προσοχή: πιθανό clipping — προτίμησε επανάληψη.")
        except Exception as exc:
            self.discard(announce=False)
            self.message.set(f"Η λήψη απέτυχε: {exc}")

    def discard(self, announce=True):
        sd.stop()  # Also stop an explicitly requested local preview.
        self.recording = False
        if self.lease is not None:
            self.lease.release()
            self.lease = None
        self.audio = None
        self.confirmed.set(False)
        self.accept_button.configure(state="disabled")
        self.record_button.configure(state="normal" if self.index < len(self.store.data["entries"]) else "disabled")
        if announce:
            self.message.set("Η μη αποθηκευμένη λήψη απορρίφθηκε. Πάτησε Εγγραφή για νέα — δεν ξεκινά αυτόματα.")

    def play(self):
        if self.recording:
            return
        try:
            audio = self.audio
            if audio is None and self.index < len(self.store.data["entries"]):
                entry = self.store.data["entries"][self.index]
                if entry["takes"]:
                    with wave.open(str(self.store.folder / entry["takes"][-1]["file"]), "rb") as source:
                        audio = np.frombuffer(source.readframes(source.getnframes()), dtype="<i2").astype(np.float32) / 32768
            if audio is not None:
                sd.play(audio, self.cfg.sample_rate, blocking=False)
        except Exception as exc:
            self.message.set(f"Δεν αναπαράχθηκε το δείγμα: {exc}")

    def accept(self):
        if self.audio is None or self.recording:
            return
        try:
            self.store.accept(self.index, self.audio, self.reference.get("1.0", "end"), self.confirmed.get(), self.device, self.overflow)
            self.discard(announce=False)
            self.index += 1
            self.render()
            self.message.set("Αποθηκεύτηκε τοπικά. Δεν έγινε εκπαίδευση μοντέλου ή αλλαγή διορθώσεων.")
        except Exception as exc:
            self.message.set(f"Δεν αποθηκεύτηκε: {exc}")

    def skip(self):
        if self.index >= len(self.store.data["entries"]):
            return
        self.discard(announce=False)
        try:
            self.store.skip(self.index)
            self.index += 1
            self.render()
            self.message.set("Μετάβαση χωρίς νέα λήψη.")
        except Exception as exc:
            self.message.set(f"Δεν αποθηκεύτηκε η παράλειψη: {exc}")

    def previous(self):
        self.discard(announce=False)
        self.index = max(0, self.index - 1)
        self.render()

    def close(self):
        if self.closed:
            return
        self.discard(announce=False)
        self.closed = True
        self.store.close()
        self.root.destroy()
        self.on_close()  # The main application's microphone remains paused.


if __name__ == "__main__":
    import argparse
    from iris_voice_toggle import load_config
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--new", action="store_true", help="Create a new dataset instead of resuming the latest one")
    parser.add_argument("--set", dest="plan", help="Record a fine-tune phrase set, e.g. set-01 (resumes where you stopped)")
    args = parser.parse_args()
    recorder = CorpusRecorder(None, load_config(), new=args.new, plan=args.plan)
    recorder.root.mainloop()
