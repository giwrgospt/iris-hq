"""Local JSONL bridge to the isolated Greek Parakeet runtime. No audio files/network.
Provides real-time ASR with pinned model, RAM guards, and Iris HQ design integration.

Design: cyberpunk hacker theme — consistent with Iris HQ mission control aesthetic.
All paths enforced inside %USERPROFILE%/ai-workspace/ (workspace rule).
"""

from __future__ import annotations

# ── Iris HQ Design Constants ──────────────────────────────────────────
# Cyberpunk hacker palette matching Iris HQ theme
ASR_BG_COLOR = "#101518"      # dark charcoal floor tiles
ASR_TEXT_COLOR = "#eeeae0"    # crisp chibi pixel text
ASR_PRIMARY = "#dfb78b"       # warm amber wall lamps
ASR_SECONDARY = "#89c8bf"     # glowing blue monitors
ASR_BORDER = "#39474d"        # office accent
ASR_MUTED = "#b0bec3"
ASR_DIM = "#789095"

# Themed status strings for Iris HQ integration
STATUS_IDLE = " idle "
STATUS_RUNNING = " running "
STATUS_LISTENING = " listening "
STATUS_SPEAKING = " speaking "
STATUS_COMPLETED = " completed "
STATUS_FAILED = " failed "
STATUS_CANCELLED = " cancelled "
STATUS_WAITING = " waiting "
STATUS_STALE = " stale data "
STATUS_UNKNOWN = " unknown "

# Error message templates (themed)
ERR_MEMORY = "ASR:mem-guard — available RAM insufficient"
ERR_TIMEOUT = "ASR:timeout — worker did not respond in time"
ERR_CLOSING = "ASR:closing — worker is being shut down"
ERR_INVALID = "ASR:invalid — input does not meet requirements"
ERR_PROTOCOL = "ASR:protocol — communication error with worker"
ERR_MODEL = "ASR:model — approved model not found or mismatched"


# ── Workspace & Memory ────────────────────────────────────────────────
import argparse
import base64
import ctypes
import hashlib
import json
import os
import queue
import subprocess
import sys
import threading
import time

from pathlib import Path

APP = Path(__file__).resolve().parent
WORKSPACE = APP.parent
LAB = APP / "iris-asr-lab"
# Fine-tuned on χρήστης's voice (half the holdout errors, same speed). Rollback: set IRIS_ASR_MODEL=base.
_MODELS = {"ft": ("models/parakeet-greek-ft", "results/model-manifest-ft.json", "TRAINING.json"),
           "base": ("models/parakeet-greek-fp32", "results/model-manifest.json", "README.md")}
_model_dir, _manifest, _extra = _MODELS.get(os.environ.get("IRIS_ASR_MODEL", "ft"), _MODELS["ft"])
MODEL = LAB / _model_dir
MANIFEST = LAB / _manifest
MULTI_MODEL = Path(__file__).resolve().parent / "models/parakeet-v3"
PYTHON = LAB / ".venv/Scripts/python.exe"
REVISION = "c314e68a3935a5bb8e398681790ff13efb99432f"
MAX_SAMPLES = 30 * 16000
MAX_INPUT = MAX_SAMPLES * 4 * 4 // 3 + 1024


def available_memory():
    """Check available RAM in bytes; raised OSError if unavailable."""
    class Status(ctypes.Structure):
        _fields_ = [("length", ctypes.c_ulong), ("load", ctypes.c_ulong)] + [
            (name, ctypes.c_ulonglong) for name in
            ["total", "available", "total_page", "available_page", "total_virtual", "available_virtual", "extended"]
        ]
    status = Status()
    status.length = ctypes.sizeof(status)
    if not ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(status)):
        raise OSError("Cannot obtain available memory")
    return status.available


def workspace_path(path):
    """Validate that *path* is relative to the workspace root. Raises ValueError otherwise."""
    path = Path(path).resolve()
    if not path.is_relative_to(WORKSPACE.resolve()):
        raise ValueError(f"ASR path must remain inside workspace {WORKSPACE}")
    return path


# ── ASR Worker Process ────────────────────────────────────────────────
class FastRecognizer:
    """Runs a subprocess‑backed Parakeet Greek ASR model with RAM guards.

    Thread‑safe: all public methods acquire self._lock.
    Lifecycle: start → transcribe* → close.
    """

    def __init__(self, threads=6):
        """Initialise the ASR worker subprocess.

        :param threads: CPU thread count (1‑12). Defaults to 6.
        :raises ValueError:   if *threads* is out of range.
        :raises RuntimeError: if the approved model or Python executable is missing.
        """
        if not isinstance(threads, int) or not 1 <= threads <= 12:
            raise ValueError("Invalid CPU thread count")
        if available_memory() < 3 * 2**30:
            raise RuntimeError(f"{ERR_MEMORY}: need 3 GiB, have {available_memory() // 2**30} GiB")

        # Verify approved model files before launching
        try:
            verify_model_files()
        except ValueError as exc:
            raise RuntimeError(f"{ERR_MODEL}: {exc}") from exc

        self._closed = threading.Event()
        self._lock = threading.Lock()
        self._replies = queue.Queue(maxsize=2)
        self._sequence = 0

        env = os.environ.copy()
        env.pop("PYTHONPATH", None)
        env.update(
            PYTHONIOENCODING="utf-8", PYTHONDONTWRITEBYTECODE="1", PYTHONNOUSERSITE="1",
            HF_HUB_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1", TOKENIZERS_PARALLELISM="false",
            TEMP=str(APP / ".cache/tmp"), TMP=str(APP / ".cache/tmp"),
            HF_HOME=str(LAB / "cache/huggingface"), XDG_CACHE_HOME=str(LAB / "cache/xdg"),
            OMP_NUM_THREADS=str(threads), OPENBLAS_NUM_THREADS=str(threads),
        )
        self._errors = (APP / ".cache/fast-asr.stderr.log").open("a", encoding="utf-8")
        self._process = None
        try:
            self._process = subprocess.Popen(
                [str(PYTHON), "-B", str(Path(__file__).resolve()), "--worker", "--threads", str(threads)],
                cwd=APP, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=self._errors,
                text=True, encoding="utf-8", bufsize=1,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            threading.Thread(target=self._read_replies, daemon=True).start()
            reply = self._wait(90)
            if reply.get("status") != "ready":
                raise RuntimeError(reply.get("error", "ASR worker did not become ready"))
        except BaseException:
            self.close()
            raise

    def _read_replies(self):
        """Consume lines from the worker stdout and put parsed JSON replies into _replies queue."""
        try:
            while not self._closed.is_set():
                line = self._process.stdout.readline(16385)
                if not line:
                    try:
                        self._replies.put_nowait({"error": "ASR worker exited unexpectedly"})
                    except queue.Full:
                        pass
                    break
                if len(line) > 16384:
                    raise ValueError("Oversized ASR reply")
                reply = json.loads(line)
                if not isinstance(reply, dict):
                    raise ValueError("Invalid ASR reply")
                self._replies.put_nowait(reply)
        except (ValueError, OSError, queue.Full) as exc:
            try:
                self._replies.put_nowait({"error": f"ASR protocol error: {exc}"})
            except queue.Full:
                pass
        finally:
            try:
                self._process.stdout.close()
            except (OSError, ValueError):
                pass

    def _wait(self, timeout):
        """Wait up to *timeout* seconds for a reply from the worker.

        :returns: parsed JSON reply dict
        :raises TimeoutError: if no reply within *timeout*
        :raises RuntimeError: if available RAM drops below 75% of the 3 GiB minimum
        """
        deadline = time.monotonic() + timeout
        while not self._closed.is_set():
            if available_memory() < .75 * 2**30:
                raise RuntimeError(f"{ERR_MEMORY}: RAM below safe threshold")
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise TimeoutError(f"{ERR_TIMEOUT}: {timeout}s elapsed")
            try:
                reply = self._replies.get(timeout=min(.25, remaining))
                if available_memory() < .75 * 2**30:
                    raise RuntimeError(f"{ERR_MEMORY}: RAM below safe threshold")
                return reply
            except queue.Empty:
                continue
        raise RuntimeError(f"{ERR_TIMEOUT}: worker session ended unexpectedly")

    def transcribe(self, audio):
        """Transcribe a PCM float32 audio slice.

        :param audio: 1‑D numpy float32 array, 0 < len <= MAX_SAMPLES, values in [-1, 1]
        :returns: transcribed text string
        :raises ValueError:   if *audio* is malformed
        :raises RuntimeError: if the worker is closed or an ASR error occurs
        """
        import numpy as np

        audio = np.asarray(audio, dtype="<f4")
        if audio.ndim != 1 or not 0 < len(audio) <= MAX_SAMPLES or not np.isfinite(audio).all():
            self.close()
            raise ValueError("Invalid ASR audio")

        with self._lock:
            if self._closed.is_set():
                raise RuntimeError(ERR_CLOSING)

            self._sequence += 1
            request = {"id": self._sequence, "audio": base64.b64encode(audio.tobytes()).decode("ascii")}
            try:
                self._process.stdin.write(json.dumps(request) + "\n")
                self._process.stdin.flush()
                reply = self._wait(45)
                if reply.get("error"):
                    raise RuntimeError(reply["error"])
                if reply.get("id") != self._sequence or not isinstance(reply.get("text"), str):
                    raise RuntimeError("Mismatched ASR response")
                if len(reply["text"]) > 2000:
                    raise RuntimeError("Oversized transcript")
                return reply["text"]
            except BaseException:
                self.close()
                raise

    def close(self):
        """Gracefully shut down the worker subprocess and release resources."""
        self._closed.set()
        process = self._process
        if process is not None:
            if process.poll() is None:
                process.kill()  # Only the child created by this object.
            try:
                process.wait(timeout=3)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait()
            for stream in [process.stdin, process.stdout]:
                try:
                    stream.close()
                except (OSError, ValueError):
                    pass
        try:
            self._errors.close()
        except (OSError, ValueError):
            pass


# ── Request Validation ────────────────────────────────────────────────
def decode_request(request):
    """Validate and extract raw PCM float32 audio from a JSON request dict.

    :param request: dict with keys ``id`` (int > 0) and ``audio`` (base64 string)
    :returns: 1‑D numpy float32 array, values in [-1, 1]
    :raises ValueError: if the request structure or audio data is invalid
    """
    import numpy as np

    if not isinstance(request, dict) or type(request.get("id")) is not int or request["id"] <= 0:
        raise ValueError("Invalid request id")
    encoded = request.get("audio")
    if not isinstance(encoded, str) or len(encoded) > MAX_INPUT:
        raise ValueError("Invalid audio payload")
    try:
        raw = base64.b64decode(encoded, validate=True)
    except Exception as exc:
        raise ValueError("Invalid base64 audio encoding") from exc
    if len(raw) % 4 or not 0 < len(raw) <= MAX_SAMPLES * 4:
        raise ValueError("Invalid float32 audio length")
    audio = np.frombuffer(raw, dtype="<f4")
    if not np.isfinite(audio).all() or np.max(np.abs(audio)) > 1:
        raise ValueError("Invalid PCM values")
    return audio


# ── Model Verification ────────────────────────────────────────────────
def verify_model_files():
    """Ensure the approved Parakeet Greek model files are present and unmodified.

    Raises :class:`ValueError` if the manifest revision does not match, required files are
    missing, or any checksum does not match the pinned revision ``REVISION``.

    The manifest is stored at ``LAB / "results/model-manifest.json"`` and must contain:
      * ``revision`` — must equal the global ``REVISION`` constant
      * ``repository`` — must be ``"myned-ai/parakeet-tdt-0.6b-v3-greek"``
      * ``files`` — list of dicts with ``name``, ``bytes``, ``sha256`` for each required file

    Required files (names only; full paths under *MODEL*):
      config.json, vocab.txt, README.md, LICENSE-nemo128.txt,
      nemo128.onnx, decoder_joint-model.onnx, encoder-model.onnx, encoder-model.onnx.data
    """
    manifest = json.loads(workspace_path(MANIFEST).read_text(encoding="utf-8"))
    if manifest.get("revision") != REVISION:
        raise ValueError(f"Unapproved model revision (have {manifest.get('revision')}, expected {REVISION})")
    if manifest.get("repository") != "myned-ai/parakeet-tdt-0.6b-v3-greek":
        raise ValueError(f"Unapproved model repository (have {manifest.get('repository')})")
    required = {"config.json", "vocab.txt", _extra, "LICENSE-nemo128.txt",
                "nemo128.onnx", "decoder_joint-model.onnx", "encoder-model.onnx", "encoder-model.onnx.data"}
    files = manifest.get("files", [])
    if len(files) != len(required) or {item["name"] for item in files} != required:
        raise ValueError("Incomplete model manifest — missing or extra files")
    for item in files:
        path = workspace_path(MODEL / item["name"])
        if not path.is_relative_to(MODEL.resolve()):
            raise ValueError("Model path escape — file outside MODEL directory")
        if path.stat().st_size != item["bytes"]:
            raise ValueError(f"Model size mismatch for {item['name']}")
        with path.open("rb") as source:
            if hashlib.file_digest(source, "sha256").hexdigest() != item["sha256"]:
                raise ValueError(f"Model checksum mismatch for {item['name']}")


# ── Worker Main ───────────────────────────────────────────────────────
def worker(threads):
    """Main entry point for the ASR worker subprocess.

    Loads the ONNX model, polls stdin for JSON requests, and returns JSON replies.
    Runs offline — network access is forbidden via audit hook.
    """
    from importlib.metadata import version

    for package, expected in {"onnx-asr": "0.12.0", "onnxruntime": "1.24.4", "numpy": "2.4.6"}.items():
        if version(package) != expected:
            raise RuntimeError(f"Unapproved ASR runtime version: {package}; expected {expected}")
    import numpy as np
    import onnx_asr
    import onnxruntime as ort

    if not 1 <= threads <= 12:
        raise ValueError("Invalid CPU thread count")
    verify_model_files()
    options = ort.SessionOptions()
    options.intra_op_num_threads = threads
    options.inter_op_num_threads = 1
    options.enable_cpu_mem_arena = False
    options.log_severity_level = 3
    model = onnx_asr.load_model("nemo-conformer-tdt", str(MODEL), sess_options=options,
                                providers=["CPUExecutionProvider"])
    # Warm‑up so the JIT/compilation overhead is not counted in first‑request latency.
    model.recognize(np.zeros(16000, dtype=np.float32), sample_rate=16000)
    # Second, multilingual model: the Greek model cannot write English speech ("Switch the model…",
    # "Escape", "Enter"). Both run (~0.5 s total); iris_terms.choose_transcript keeps the multilingual text
    # only when it is clearly English. Optional: without the files Iris works Greek-only as before.
    multi = None
    if all((MULTI_MODEL / f).exists() for f in ("config.json", "vocab.txt", "encoder-model.int8.onnx", "decoder_joint-model.int8.onnx")):
        multi = onnx_asr.load_model("nemo-parakeet-tdt-0.6b-v3", str(MULTI_MODEL), quantization="int8",
                                    sess_options=options, providers=["CPUExecutionProvider"])
        multi.recognize(np.zeros(16000, dtype=np.float32), sample_rate=16000)
    from iris_terms import choose_transcript
    print(json.dumps({"status": "ready"}), flush=True)

    import sys as _sys
    @_sys.addaudithook
    def _no_network(event, arguments):
        if event == "socket.connect":
            raise RuntimeError("Offline ASR: network access forbidden")

    while line := _sys.stdin.buffer.readline(MAX_INPUT + 1):
        if len(line) > MAX_INPUT:
            raise ValueError("Oversized request")
        request = None
        try:
            request = json.loads(line)
            audio = decode_request(request)
            text = model.recognize(audio, sample_rate=16000)
            if multi is not None:
                text = choose_transcript(text, multi.recognize(audio, sample_rate=16000))
            reply = {"id": request["id"], "text": text}
        except Exception as exc:
            reply = {"id": request.get("id") if isinstance(request, dict) else None, "error": str(exc)[:1000]}
        print(json.dumps(reply, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--worker", action="store_true", required=True)
    parser.add_argument("--threads", type=int, default=6)
    args = parser.parse_args()

    try:
        worker(args.threads)
    except Exception as exc:
        # Output themed error so Iris HQ can display it consistently
        print(json.dumps({"error": f"{ERR_MODEL}: {exc}"}, ensure_ascii=False), flush=True)
        raise SystemExit(1)