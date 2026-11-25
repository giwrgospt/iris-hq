"""Shared local WAV writing and an exclusive Windows microphone lease."""
from pathlib import Path
import msvcrt
import wave
import numpy as np

APP = Path(__file__).resolve().parent


class MicrophoneLease:
    """A byte lock is released by Windows even if the owning process crashes."""
    def __init__(self, path=None):
        self.path = Path(path) if path is not None else APP / ".cache/microphone.lock"
        if not self.path.resolve().is_relative_to(APP.parent.resolve()):
            raise ValueError("Microphone lock must remain inside the workspace")
        self.handle = None

    def acquire(self):
        if self.handle is not None:
            raise RuntimeError("Microphone lease already acquired")
        self.path.parent.mkdir(parents=True, exist_ok=True)
        handle = self.path.open("a+b")
        try:
            if handle.seek(0, 2) == 0:
                handle.write(b"\0")
                handle.flush()
            handle.seek(0)
            msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
        except OSError as exc:
            handle.close()
            raise RuntimeError("Το μικρόφωνο χρησιμοποιείται ήδη από την Ίριδα ή έναν καταγραφέα.") from exc
        self.handle = handle
        return self

    def release(self):
        if self.handle is not None:
            handle, self.handle = self.handle, None
            try:
                handle.seek(0)
                msvcrt.locking(handle.fileno(), msvcrt.LK_UNLCK, 1)
            finally:
                handle.close()

    def __enter__(self):
        return self.acquire()

    def __exit__(self, *unused):
        self.release()


def save_wave(path, samples, rate):
    samples = np.asarray(samples, dtype=np.float32)
    if samples.ndim != 1 or not len(samples) or not np.isfinite(samples).all():
        raise ValueError("Το μικρόφωνο επέστρεψε μη έγκυρα δείγματα")
    temporary = path.with_suffix(".part")
    with wave.open(str(temporary), "wb") as output:
        output.setnchannels(1)
        output.setsampwidth(2)
        output.setframerate(rate)
        output.writeframes((np.clip(samples, -1, 1) * 32767).astype("<i2").tobytes())
    temporary.replace(path)
