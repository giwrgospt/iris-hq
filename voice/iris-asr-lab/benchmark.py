"""Pinned, offline Iris ASR experiment. Never starts the application or microphone."""
from __future__ import annotations

import argparse
import ctypes
import hashlib
import importlib.metadata
import json
import os
from pathlib import Path
import re
import statistics
import sys
import time
import unicodedata
from datetime import datetime, timezone

LAB = Path(__file__).resolve().parent
APP = LAB.parent
WORKSPACE = APP.parent


def inside(path, root=WORKSPACE):
    path = Path(path).resolve()
    if not path.is_relative_to(root.resolve()):
        raise ValueError(f"Path outside allowed directory: {path}")
    return path


def environment():
    inside(LAB)
    for key, relative in {"TEMP": "tmp", "TMP": "tmp", "HF_HOME": "cache/huggingface",
                          "XDG_CACHE_HOME": "cache/xdg", "NUMBA_CACHE_DIR": "cache/numba"}.items():
        folder = inside(LAB / relative, LAB)
        folder.mkdir(parents=True, exist_ok=True)
        os.environ[key] = str(folder)
    os.environ.update(HF_HUB_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1",
                      TRANSFORMERS_OFFLINE="1", PYTHONDONTWRITEBYTECODE="1",
                      PYTHONNOUSERSITE="1", TOKENIZERS_PARALLELISM="false",
                      OMP_NUM_THREADS="6", OPENBLAS_NUM_THREADS="6", MKL_NUM_THREADS="6")
    sys.dont_write_bytecode = True


def sha256(path):
    with inside(path).open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def read_json(path):
    return json.loads(inside(path).read_text(encoding="utf-8"))


def save_json(path, value):
    path = inside(path, LAB)
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding="utf-8")


def verify_protected():
    protected = read_json(LAB / "results/protected-before.json")
    changed = [name for name, digest in protected.items() if sha256(WORKSPACE / name) != digest]
    if changed:
        raise RuntimeError(f"Protected files changed; stop and investigate: {changed}")
    return len(protected)


def words(text, accents=False):
    text = unicodedata.normalize("NFC", text).casefold()
    if not accents:
        text = "".join(c for c in unicodedata.normalize("NFD", text) if not unicodedata.combining(c))
    return re.findall(r"\w+", text)


def distance(a, b):
    row = list(range(len(b) + 1))
    for i, item in enumerate(a, 1):
        nxt = [i]
        for j, other in enumerate(b, 1):
            nxt.append(min(nxt[-1] + 1, row[j] + 1, row[j - 1] + (item != other)))
        row = nxt
    return row[-1]


def score(reference, actual):
    expected, recognized = words(reference), words(actual)
    chars, actual_chars = " ".join(expected), " ".join(recognized)
    errors = distance(expected, recognized)
    char_errors = distance(chars, actual_chars)
    return {"word_errors": errors, "reference_words": len(expected),
            "wer": errors / len(expected) if expected else None,
            "character_errors": char_errors, "reference_characters": len(chars),
            "cer": char_errors / len(chars) if chars else None,
            "accent_sensitive_word_errors": distance(words(reference, True), words(actual, True)),
            "empty_reference_insertions": len(recognized) if not expected else 0}


def self_test():
    assert distance([], ["a"]) == 1 and distance(["a"], []) == 1
    assert distance(["a", "b"], ["a", "c"]) == 1
    assert score("Μία φωνή.", "μια φωνη")["word_errors"] == 0
    assert score("Μία φωνή.", "μια φωνη")["accent_sensitive_word_errors"] == 2
    assert score("καλή μέρα", "καλή")["wer"] == .5
    assert score("", "ευχαριστώ")["empty_reference_insertions"] == 1
    assert score("", "")["wer"] is None
    assert score("φωνή", "φωνη")["cer"] == 0
    assert words("ΟΣ ος οσ") == ["οσ"] * 3
    assert words("Python GitHub") == ["python", "github"]
    for outside in [WORKSPACE.parent / "not-allowed", LAB / "../outside-lab"]:
        try:
            inside(outside, LAB)
        except ValueError:
            pass
        else:
            raise AssertionError("Path escape accepted")
    assert available_memory() > 0
    assert peak_memory()["peak_working_set_bytes"] > 0
    print("PASS scoring, empty-reference handling, Greek normalization, path boundaries, Windows memory counters")


def prepare():
    import dataclasses
    from unittest.mock import patch
    import numpy as np
    sys.path.insert(0, str(APP))
    import iris_voice_toggle as iris
    from faster_whisper.audio import decode_audio
    environment()  # Iris imports set its own caches; restore lab-only runtime caches.
    verify_protected()
    cfg = iris.load_config()
    cfg = dataclasses.replace(cfg, stop_stream_after_silence=False)
    samples = []

    def add(name, audio, reference, source, kind):
        audio = np.asarray(audio, dtype=np.float32)
        if audio.ndim != 1 or not len(audio) or not np.isfinite(audio).all():
            raise ValueError("Invalid audio")
        if np.max(np.abs(audio)) > 1:
            raise ValueError("Audio exceeds float PCM range")
        path = LAB / "fixtures" / (name + ".npy")
        inside(path, LAB)
        np.save(path, audio, allow_pickle=False)
        samples.append({"id": name, "kind": kind, "reference": reference,
                        "source": str(source), "source_sha256": sha256(source) if source else None,
                        "file": str(path.relative_to(LAB)), "sha256": sha256(path),
                        "sample_rate": 16000, "audio_seconds": len(audio) / 16000})

    metadata = [APP / ".cache/mic-check/reference-10s.json",
                APP / ".cache/mic-check/20261026-202511-32096/metadata.json"]
    with patch.object(iris, "log", lambda _: None), \
         patch.object(iris, "external_mute_requested", return_value=False), \
         patch.object(iris.sd, "InputStream", side_effect=RuntimeError("Microphone forbidden")):
        for label, meta_path, count in zip(["real-10s", "real-20s"], metadata, [1, 2]):
            meta = read_json(meta_path)
            if meta["status"] != "done" or meta["input_overflow"]:
                raise ValueError("Unapproved or overflowed fixture")
            source = inside(meta["audio_path"], APP / ".cache/mic-check")
            audio = np.clip(decode_audio(str(source), sampling_rate=16000) * cfg.mic_gain, -1, 1)
            chunks = []
            segmenter = iris.StreamingSegmenter(cfg, lambda chunk: chunks.append(chunk.copy()))
            segmenter._clear_state()
            for i in range(0, len(audio), 512):
                block = audio[i:i + 512]
                segmenter._handle_block(np.pad(block, (0, 512 - len(block))))
            for _ in range(40):
                segmenter._handle_block(np.zeros(512, dtype=np.float32))
            references = meta["reference"].splitlines()
            if label == "real-20s":
                # The existing extended-analysis-turbo.json establishes two VAD chunks:
                # the first contains two sentences, the second the remaining sentence.
                if len(references) != 3 or [len(c) for c in chunks] != [82432, 64000]:
                    raise ValueError("Pinned 20s segmentation changed; review alignment manually")
                references = [" ".join(references[:2]), references[2]]
            if len(chunks) != count or len(references) != count:
                raise ValueError("Unexpected segmentation; do not guess transcript alignment")
            for i, (chunk, reference) in enumerate(zip(chunks, references), 1):
                add(f"{label}-{i}", chunk, reference, source, "real-recorded")

    folder = APP / ".cache/speech-check-google"
    source = inside(folder / "reference.mp3")
    add("synthetic-reference", decode_audio(str(source), sampling_rate=16000),
        read_json(folder / "reference.json")["text"], source, "synthetic-cached")
    phrases = ["Γεια σου Ίρις. Με ακούς;", "Άνοιξε το σημειωματάριο.",
               "Θέλω να γράψεις μια συνάρτηση που υπολογίζει το άθροισμα δύο αριθμών.",
               "Σήμερα θα ελέγξουμε τον κώδικα Python και θα ανοίξουμε το GitHub."]
    for i, reference in enumerate(phrases, 1):
        source = inside(APP / f".cache/speech-check/greek-{i}.wav")
        add(f"synthetic-piper-{i}", decode_audio(str(source), sampling_rate=16000),
            reference, source, "synthetic-cached")
    add("diagnostic-silence", np.zeros(32000, dtype=np.float32), "", None, "diagnostic")
    keys = ["language", "vad_filter", "beam_size", "word_timestamps", "initial_prompt", "hotwords"]
    manifest = {"sample_rate": 16000, "mic_gain": cfg.mic_gain, "samples": samples,
                "whisper_model": cfg.model, "cpu_threads": cfg.cpu_threads,
                "compute_type": cfg.compute_type, "device": cfg.device,
                "whisper_kwargs": {key: getattr(cfg, key) for key in keys},
                "config_sha256": sha256(APP / "config.json"),
                "note": "Real audio: existing Iris Silero segmentation + configured gain. Synthetic: cached audio without microphone gain. Same float32 arrays for both models; no new recording."}
    save_json(LAB / "fixtures/manifest.json", manifest)
    verify_protected()
    print(f"Prepared {len(samples)} fixtures: 3 real segments, 5 cached synthetic, 1 silence control")


def peak_memory():
    class Counters(ctypes.Structure):
        _fields_ = [("cb", ctypes.c_ulong), ("PageFaultCount", ctypes.c_ulong)] + [
            (name, ctypes.c_size_t) for name in ["PeakWorkingSetSize", "WorkingSetSize",
            "QuotaPeakPagedPoolUsage", "QuotaPagedPoolUsage", "QuotaPeakNonPagedPoolUsage",
            "QuotaNonPagedPoolUsage", "PagefileUsage", "PeakPagefileUsage", "PrivateUsage"]]
    counters = Counters()
    counters.cb = ctypes.sizeof(counters)
    fn = ctypes.windll.psapi.GetProcessMemoryInfo
    fn.argtypes = [ctypes.c_void_p, ctypes.POINTER(Counters), ctypes.c_ulong]
    fn.restype = ctypes.c_int
    if not fn(ctypes.c_void_p(-1), ctypes.byref(counters), counters.cb):
        raise OSError("Cannot obtain process memory counters")
    return {"peak_working_set_bytes": counters.PeakWorkingSetSize,
            "peak_commit_bytes": counters.PeakPagefileUsage}


def available_memory():
    class Status(ctypes.Structure):
        _fields_ = [("length", ctypes.c_ulong), ("load", ctypes.c_ulong)] + [
            (name, ctypes.c_ulonglong) for name in
            ["total", "available", "total_page", "available_page", "total_virtual", "available_virtual", "extended"]]
    status = Status()
    status.length = ctypes.sizeof(status)
    if not ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(status)):
        raise OSError("Cannot obtain available memory")
    return status.available


def compare():
    import subprocess
    self_test()
    verify_protected()
    interpreters = {"whisper": APP / "venv/Scripts/python.exe",
                    "parakeet": LAB / ".venv/Scripts/python.exe"}
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    supervision = []
    for provider, executable in interpreters.items():
        initial = available_memory()
        if initial < 3 * 2**30:
            raise RuntimeError("Less than 3 GiB available RAM; close applications manually before retrying")
        log_path = LAB / f"results/{provider}-{stamp}.log"
        record = {"provider": provider, "available_start_bytes": initial,
                  "minimum_available_bytes": initial, "log": log_path.name}
        supervision.append(record)
        env = os.environ.copy()
        env.pop("PYTHONPATH", None)
        env["PYTHONIOENCODING"] = "utf-8"
        started = time.monotonic()
        print(f"Starting {provider}; free RAM {initial / 2**30:.2f} GiB", flush=True)
        try:
            with log_path.open("w", encoding="utf-8") as log:
                with subprocess.Popen([str(inside(executable)), "-B", str(Path(__file__).resolve()), provider],
                                      cwd=LAB, env=env, stdout=log, stderr=subprocess.STDOUT) as process:
                    try:
                        while True:
                            try:
                                code = process.wait(timeout=.5)
                                break
                            except subprocess.TimeoutExpired:
                                free = available_memory()
                                record["minimum_available_bytes"] = min(record["minimum_available_bytes"], free)
                                if free < .75 * 2**30:
                                    raise RuntimeError("Stopped benchmark child: available RAM below 0.75 GiB")
                                if time.monotonic() - started > 600:
                                    raise TimeoutError("Benchmark child exceeded 10 minutes")
                    except BaseException:
                        process.kill()  # Only this experiment's child, never the running Iris.
                        process.wait()
                        raise
            record["exit_code"] = code
            if code:
                raise RuntimeError(f"{provider} failed: {log_path.read_text(encoding='utf-8')[-1600:]}")
            result_lines = [line for line in log_path.read_text(encoding="utf-8").splitlines() if line.startswith("RESULT ")]
            if len(result_lines) != 1:
                raise RuntimeError("Missing unambiguous completed benchmark result")
            record["result"] = str(inside(result_lines[0][7:], LAB))
            print(f"Completed {provider}: {record['result']}", flush=True)
        except BaseException as exc:
            record["error"] = str(exc)
            raise
        finally:
            record["wall_seconds"] = time.monotonic() - started
            save_json(LAB / f"results/supervision-{stamp}.json", supervision)
    verify_protected()


def worker(provider):
    import numpy as np
    verify_protected()
    manifest = read_json(LAB / "fixtures/manifest.json")
    fixtures = []
    for sample in manifest["samples"]:
        path = inside(LAB / sample["file"], LAB)
        if sha256(path) != sample["sha256"]:
            raise ValueError("Fixture changed")
        fixtures.append(np.load(path, allow_pickle=False))
    settings = {"cpu_threads": manifest["cpu_threads"]}
    if provider == "whisper":
        from faster_whisper import WhisperModel
        packages = ["faster-whisper", "ctranslate2", "numpy"]
        started = time.perf_counter()
        model = WhisperModel(str(inside(manifest["whisper_model"])), device=manifest["device"],
                             compute_type=manifest["compute_type"], cpu_threads=manifest["cpu_threads"],
                             local_files_only=True)
        kwargs = manifest["whisper_kwargs"].copy()
        kwargs.update(temperature=0.0, best_of=1, condition_on_previous_text=False,
                      without_timestamps=not kwargs["word_timestamps"])
        kwargs["initial_prompt"] = kwargs["initial_prompt"] or None
        kwargs["hotwords"] = kwargs["hotwords"] or None
        settings.update(compute_type=manifest["compute_type"], kwargs=kwargs)

        def recognize(audio):
            segments, _ = model.transcribe(audio, **kwargs)
            return "".join(segment.text for segment in segments).strip()
    else:
        import onnx_asr
        import onnxruntime as ort
        packages = ["onnx-asr", "onnxruntime", "numpy"]
        model_dir = inside(LAB / "models/parakeet-greek-fp32", LAB)
        model_manifest = read_json(LAB / "results/model-manifest.json")
        for f in model_manifest["files"]:
            if sha256(model_dir / f["name"]) != f["sha256"]:
                raise ValueError("Model file changed")
        options = ort.SessionOptions()
        options.intra_op_num_threads = manifest["cpu_threads"]
        options.inter_op_num_threads = 1
        options.enable_cpu_mem_arena = False
        options.log_severity_level = 3
        settings.update(precision="fp32", providers=["CPUExecutionProvider"],
                        inter_op_num_threads=1, enable_cpu_mem_arena=False,
                        graph_optimization="ORT_ENABLE_ALL", revision=model_manifest["revision"])
        started = time.perf_counter()
        model = onnx_asr.load_model("nemo-conformer-tdt", model_dir,
                                   sess_options=options, providers=["CPUExecutionProvider"])

        def recognize(audio):
            return model.recognize(audio, sample_rate=16000)

    load_seconds = time.perf_counter() - started
    started = time.perf_counter()
    warmup_text = recognize(fixtures[0])
    warmup_seconds = time.perf_counter() - started
    measurements = [[] for _ in fixtures]
    for repeat in range(3):
        for i, audio in enumerate(fixtures):
            started = time.perf_counter()
            actual = recognize(audio)
            seconds = time.perf_counter() - started
            measurements[i].append({"text": actual, "seconds": seconds,
                                    "score": score(manifest["samples"][i]["reference"], actual)})
            print(f"{provider} round {repeat + 1}: {manifest['samples'][i]['id']} {seconds:.3f}s", flush=True)
    results = []
    for sample, runs in zip(manifest["samples"], measurements):
        seconds = statistics.median(r["seconds"] for r in runs)
        results.append({**sample, "runs": runs, "median_seconds": seconds,
                        "rtf": seconds / sample["audio_seconds"],
                        "stable_transcript": len({r["text"] for r in runs}) == 1})
    result = {"provider": provider, "settings": settings,
              "versions": {p: importlib.metadata.version(p) for p in packages},
              "fixtures_manifest_sha256": sha256(LAB / "fixtures/manifest.json"),
              "model_load_seconds": load_seconds, "first_inference_seconds": warmup_seconds,
              "first_inference_text": warmup_text, "memory": peak_memory(), "samples": results,
              "scope": "Offline cached clips; 1 warm-up, 3 warm runs; filesystem cache uncontrolled. No live/end-to-end latency claim."}
    verify_protected()
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    output = LAB / f"results/{provider}-{stamp}.json"
    save_json(output, result)
    print(f"RESULT {output}", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["self-test", "prepare", "compare", "whisper", "parakeet", "verify"])
    args = parser.parse_args()
    environment()

    def no_network(event, arguments):
        if event == "socket.connect":
            raise RuntimeError("Network access forbidden in offline benchmark")

    sys.addaudithook(no_network)
    if args.action == "self-test":
        self_test()
    elif args.action == "prepare":
        prepare()
    elif args.action == "compare":
        compare()
    elif args.action == "verify":
        print(f"PASS {verify_protected()} protected files unchanged")
    else:
        worker(args.action)
