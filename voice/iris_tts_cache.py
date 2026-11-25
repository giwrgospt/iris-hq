"""Small process-local cache: no transcript text or persistent audio is stored here."""
from collections import OrderedDict
import hashlib
import json
from pathlib import Path
import threading


def piper_key(text: str, model: Path, config: Path, speaker: int, volume: int) -> str:
    """Invalidate when a voice asset's path, size or modification time changes."""
    assets = []
    for path in (model, config):
        stat = path.stat()
        assets.append((str(path.resolve()), stat.st_size, stat.st_mtime_ns))
    payload = json.dumps([text, assets, speaker, volume], ensure_ascii=False).encode('utf-8')
    return hashlib.sha256(payload).hexdigest()


class AudioCache:
    def __init__(self, max_bytes=8 * 1024 * 1024, max_entries=16):
        if max_bytes < 1 or max_entries < 1:
            raise ValueError('Cache bounds must be positive')
        self.max_bytes = max_bytes
        self.max_entries = max_entries
        self._items = OrderedDict()
        self._bytes = 0
        self._lock = threading.Lock()

    def get(self, key):
        with self._lock:
            value = self._items.get(key)
            if value is not None:
                self._items.move_to_end(key)
            return value

    def put(self, key, audio):
        # Oversized replies are played normally, but never retained in the cache.
        if not audio or len(audio) > self.max_bytes:
            return
        with self._lock:
            previous = self._items.pop(key, None)
            if previous is not None:
                self._bytes -= len(previous)
            self._items[key] = bytes(audio)
            self._bytes += len(audio)
            while len(self._items) > self.max_entries or self._bytes > self.max_bytes:
                _, removed = self._items.popitem(last=False)
                self._bytes -= len(removed)

    def clear(self):
        with self._lock:
            self._items.clear()
            self._bytes = 0

    @property
    def retained_bytes(self):
        with self._lock:
            return self._bytes
