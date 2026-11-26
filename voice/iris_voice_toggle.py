#!/usr/bin/env python
"""
Iris Voice Toggle — Greek streaming speech-to-text bridge for Pi/cmuxw.

Default behavior:
- Press Ctrl+Alt+Space once to toggle listening ON.
- Speak Greek naturally.
- After a short silence, each utterance is transcribed and sent to Pi/cmux.
- Press Ctrl+Alt+Space again to toggle listening OFF.

Optional modes:
- always_on_wake_word=true starts the microphone on launch and gates output
  through the existing wake-phrase logic.
- ai_enabled=true routes transcribed text through an optional LLM layer.
- tts_enabled=true speaks transcriptions or AI "speak" actions via Edge TTS,
  local/offline Piper, or Windows SAPI fallback.

Local Greek STT, a minimal Tk interface, and optional spoken replies.
All application data and caches stay beside this script in the workspace.
"""

from __future__ import annotations

import argparse
import ctypes
import gc
import hashlib
from datetime import datetime
from ctypes import wintypes
import json
import os
import queue
import re
import subprocess
import sys
import math
import threading
import time
import webbrowser
import sqlite3
from iris_daily import parse_daily, NoteStore, Reminder, ReminderStore, TimerBook, fmt_duration, when_text
import unicodedata
import uuid
from iris_tts_cache import AudioCache, piper_key
from collections import deque
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Callable, Optional

APP_DIR = Path(__file__).resolve().parent
WORKSPACE_DIR = APP_DIR.parent
CACHE_DIR = APP_DIR / ".cache"
for _name, _relative in {"TEMP": "tmp", "TMP": "tmp", "HF_HOME": "huggingface", "XDG_CACHE_HOME": "xdg", "NUMBA_CACHE_DIR": "numba"}.items():
    _directory = CACHE_DIR / _relative
    _directory.mkdir(parents=True, exist_ok=True)
    os.environ[_name] = str(_directory)
os.environ["TOKENIZERS_PARALLELISM"] = "false"
os.environ["PYTHONIOENCODING"] = "utf-8"  # Also applies to hidden Piper child processes.
os.environ["PYTHONDONTWRITEBYTECODE"] = "1"
sys.dont_write_bytecode = True

import numpy as np
from iris_fast_asr import FastRecognizer, ERR_MEMORY, available_memory
from iris_terms import restore_english_terms
from iris_meta import MetaRecognizer
from iris_audio import MicrophoneLease
import pyperclip
import sounddevice as sd
from pynput import keyboard

# Lazy import for faster_whisper (requires PyAV which may not be available on Python 3.14+)
WhisperModel = None
try:
    from faster_whisper import WhisperModel
    _FASTER_WHISPER_AVAILABLE = True
except ImportError:
    _FASTER_WHISPER_AVAILABLE = False

try:
    import speech_recognition as sr  # type: ignore
except Exception:  # pragma: no cover - optional cloud STT dependency
    sr = None  # type: ignore[assignment]

try:
    import webrtcvad  # type: ignore
except Exception:  # pragma: no cover - optional VAD dependency
    webrtcvad = None  # type: ignore[assignment]

try:
    import pvporcupine  # type: ignore
except Exception:  # pragma: no cover - optional wake-word dependency
    pvporcupine = None  # type: ignore[assignment]

try:
    import onnxruntime as ort  # type: ignore
except Exception:  # pragma: no cover - optional Silero VAD dependency
    ort = None  # type: ignore[assignment]

try:
    import winsound
except Exception:  # pragma: no cover
    winsound = None

CONFIG_PATH = APP_DIR / "config.json"
LOG_PATH = APP_DIR / "iris_voice.log"
LOCK_PATH = APP_DIR / "iris_voice.lock"
MUTE_UNTIL_PATH = APP_DIR / "iris_mute_until.txt"
CORRECTIONS_PATH = APP_DIR / "greek_corrections.json"
_MUTEX_HANDLE = None
_CUSTOM_CORRECTIONS_CACHE: Optional[dict[str, str]] = None
_TTS_LOCK = threading.Lock()
_TTS_STOP = threading.Event()
_TTS_INTERRUPT_GENERATION = 0
_TTS_INTERRUPT_LOCK = threading.Lock()
_PIPER_AUDIO_CACHE = AudioCache()
_EDGE_COOLDOWN_UNTIL: float = 0.0
_EDGE_COOLDOWN_LOCK = threading.Lock()
_LOG_ROTATION_LOCK = threading.Lock()

DEFAULT_AI_SYSTEM_PROMPT = """You are Iris, a voice assistant running on Windows. The user speaks Greek.
You receive transcribed voice input and must decide what to do.

Respond with ONLY a JSON object — no explanation, no markdown, just JSON.

Option 1 — send text to the terminal:
{"action": "terminal", "text": "the exact command or text to paste"}

Option 2 — open an allowed Windows application only on an explicit opening request:
{"action": "windows", "command": "notepad"}

Option 3 — speak a reply (no terminal action):
{"action": "speak", "text": "your spoken reply in Greek"}

Rules:
- Terminal commands or text to type → use "terminal".
- To open an allowed application, use "windows" with its exact name, never a shell command.
- Questions or conversation → use "speak".
- Always reply in Greek unless the command itself is English.
- For "windows", only use: explorer, notepad, calc. No arguments, files, deletion or process termination.
- Never claim an action has already run. Ask for clarification when the request is unclear.
- Never include anything outside the JSON object."""

GREEK_TERMINAL_PROMPT = (
    "Μικτές ελληνικές και αγγλικές εντολές για terminal/coding. "
    "Κράτα αγγλικές τεχνικές λέξεις όπως Python, GitHub, file, folder, model, install, run, command, cmux, Pi."
)
GREEK_HOTWORDS = (
    "internet, file, folder, model, install, run, command, terminal, code, prompt, voice, assistant, "
    "Python, GitHub, OpenAI, Claude, Gemini, cmux, Pi, Iris, Windows, PowerShell, bash, pip, npm, git, "
    "φάκελος, αρχείο, τερματικό, μοντέλο, κώδικας, εντολή, παράθυρο, πλήρης οθόνη, Ίρις, άνοιξε, "
    "κλείσε, εκτέλεσε, αντιγραφή, επικόλληση, νέο αρχείο, αποθήκευσε"
)

# Codec-inspired safety layer: Whisper sometimes hallucinates fluent text from
# short noise bursts. Keep these local and deterministic; never ask an LLM to
# decide whether a transcript is safe to paste.
FOREIGN_SCRIPT_RE = re.compile(r"[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]")
HALLUCINATION_FRAGMENTS = (
    "yourblood", "makeup", "yourunintodanger", "butiwishitdidnthavetobethisway",
    "ηγεννηυπογραμμη", "ελπιζωναδωενασυ", "τακαλασταειχεφανταμενει",
    "τεχνικεσλεξεισ", "εξαιρετικηφωνη", "ευχαριστωβραγκολ",
)
TECH_LATIN_TOKENS = {
    "python", "github", "git", "npm", "pip", "terminal", "command", "model", "file", "folder",
    "cmux", "pi", "windows", "powershell", "bash", "openai", "claude", "gemini", "voice",
    "run", "install", "update", "code", "prompt", "lms", "lm", "studio",
}

WEB_PAGES = {
    'google': 'https://www.google.com/',
    'youtube': 'https://www.youtube.com/',
    'gmail': 'https://mail.google.com/',
    'github': 'https://github.com/',
}
WEB_ALIASES = {
    'google': 'google', 'γκουγκλ': 'google', 'browser': 'google', 'internet': 'google',
    'ίντερνετ': 'google', 'περιηγητή': 'google', 'φυλλομετρητή': 'google',
    'youtube': 'youtube', 'γιουτιουμπ': 'youtube', 'γιουτιουπ': 'youtube', 'γιουτουμπ': 'youtube',
    'gmail': 'gmail', 'τζιμέιλ': 'gmail', 'τζι μέιλ': 'gmail',
    'github': 'github', 'γκίτχαμπ': 'github', 'γκιτ χαμπ': 'github',
}

# App name mapping for Greek -> executable
GREEK_APP_MAP = {
    "notepad": "notepad",
    "σημειώσεις": "notepad",
    "σημειωματάριο": "notepad",
    "σημιωματάριο": "notepad",
    "σημετάριο": "notepad",
    "αριθμομηχανή": "calc",
    "κομπιουτεράκι": "calc",
    "calculator": "calc",
    "calc": "calc",
    "explorer": "explorer",
    "εξερεύνηση αρχείων": "explorer",
    "εξερευνητή αρχείων": "explorer",
    "φάκελος": "explorer",
    "φάκελο": "explorer",
    "υπολογιστή": "explorer",
    "αρχεία": "explorer",
    "φακέλους": "explorer",
}


@dataclass
class Config:
    hotkey: str = "<ctrl>+<alt>+<space>"
    start_listening_on_launch: bool = True
    wake_toggle_enabled: bool = True
    always_on_wake_word: bool = False
    voice_active_on_launch: bool = False
    wake_phrases: str = "hey iris, hey ίρις, χέι ίρις, ει ίρις, χέι άιρις, ει άιρις"
    porcupine_wake_phrase: str = "Ξύπνα Ίρις"
    auto_stop_after_silence: bool = True
    auto_stop_silence_seconds: float = 8.0
    stop_stream_after_silence: bool = False
    language: str | None = "el"
    model: str = "small"
    device: str = "cpu"
    compute_type: str = "int8"
    cpu_threads: int = 4
    sample_rate: int = 16000
    channels: int = 1
    input_device: int | str | None = None
    mic_gain: float = 1.0  # Software microphone gain multiplier

    # Streaming / utterance segmentation.
    speech_threshold: float = 0.006
    speech_start_blocks: int = 3
    silence_seconds: float = 1.10
    pre_speech_seconds: float = 0.30
    min_utterance_seconds: float = 0.30
    max_utterance_seconds: float = 22.0
    block_ms: int = 30
    use_webrtcvad: bool = True
    vad_aggressiveness: int = 1
    # Silero VAD (SOTA, replaces WebRTC VAD when available)
    use_silero_vad: bool = True
    silero_threshold: float = 0.5
    silero_min_speech_ms: int = 250
    silero_min_silence_ms: int = 100
    silero_window_size: int = 512  # 512 samples @ 16kHz = 32ms

    # Transcript guardrails.
    max_transcript_chars: int = 2000
    reject_foreign_scripts: bool = True
    reject_hallucination_fragments: bool = True
    reject_repeated_words: bool = True

    # Transcription / delivery.
    vad_filter: bool = False
    auto_paste: bool = False
    press_enter: bool = False
    restore_clipboard: bool = False
    paste_delay_ms: int = 120
    focus_before_paste: bool = True
    focus_window_title: str = "cmux windows"
    beep: bool = True
    initial_prompt: str = GREEK_TERMINAL_PROMPT
    hotwords: str = GREEK_HOTWORDS
    beam_size: int = 5
    word_timestamps: bool = False
    stt_provider: str = "whisper"  # Local faster-whisper; Google only if explicitly configured.
    # Startup recognizer (measured on the owner's own recordings, CPU int8):
    #   "parakeet" = Greek Parakeet, ~0.6 s/phrase, Greek script (default)
    #   "whisper"  = Greek Whisper large-v3-turbo, most accurate, ~9.5 s/phrase
    #   "meta"     = OmniASR, fast but writes short Greek phrases in Latin letters ("ti ganis")
    stt_engine: str = "parakeet"
    # Let the fast (Parakeet) mode pass free speech to the terminal/Pi, not only short commands.
    fast_dictation: bool = True
    stt_fallback_provider: str = ""
    google_language: str = "el-GR"

    # AI layer.
    ai_enabled: bool = False
    ai_provider: str = "anthropic"
    ai_model: str = "claude-3-5-haiku-20241022"
    ai_api_key_env: str = "ANTHROPIC_API_KEY"
    ai_api_key: str = ""
    ai_base_url: str = ""
    ai_system_prompt: str = ""

    # Intent Parser (fast path before AI layer)
    intent_parser_enabled: bool = True
    gui_fullscreen: bool = True

    # Text-to-speech.
    tts_enabled: bool = False
    tts_provider: str = "sapi"  # sapi, edge, piper, none
    tts_voice: str = ""
    tts_rate: int = 0
    tts_volume: int = 100
    tts_fallback_provider: str = "piper"
    tts_echo_transcription: bool = False
    tts_post_speech_mute_seconds: float = 1.6
    piper_exe_path: str = ""
    piper_model_path: str = ""
    piper_config_path: str = ""
    piper_speaker: int = 0
    suppress_input_while_speaking: bool = True
    wake_ack_enabled: bool = True
    wake_ack_text: str = "Σε ακούω."
    # Porcupine wake word detection. Requires Picovoice access key; otherwise
    # Iris falls back to the Whisper wake-phrase gate instead of crashing.
    porcupine_enabled: bool = False
    porcupine_access_key_env: str = "PICOVOICE_ACCESS_KEY"
    porcupine_access_key: str = ""
    porcupine_library_path: str = ""
    porcupine_model_path: str = ""
    porcupine_keyword_path: str = ""
    porcupine_sensitivity: float = 0.6


@dataclass
class QueuedUtterance:
    audio: np.ndarray
    queued_at: float
    generation: int
    endpoint_seconds: float = 0.0


def external_mute_requested() -> bool:
    """Return True when another Iris helper is speaking through the speakers."""
    try:
        until = float(MUTE_UNTIL_PATH.read_text(encoding="utf-8").strip())
    except Exception:
        return False
    return time.time() < until


def request_external_mic_mute(seconds: float) -> None:
    try:
        APP_DIR.mkdir(parents=True, exist_ok=True)
        MUTE_UNTIL_PATH.write_text(str(time.time() + max(0.0, float(seconds))), encoding="utf-8")
    except Exception:
        pass


def _rotate_log_if_needed() -> None:
    """Rotate iris_voice.log when > 2 MB: .log -> .1 -> .2 -> .3 (oldest dropped). Never raises."""
    with _LOG_ROTATION_LOCK:
        try:
            if LOG_PATH.exists() and LOG_PATH.stat().st_size > 2 * 1024 * 1024:
                (LOG_PATH.parent / f"{LOG_PATH.name}.3").unlink(missing_ok=True)
                for i in (2, 1, 0):
                    old = LOG_PATH.parent / f"{LOG_PATH.name}.{i}" if i else LOG_PATH
                    if old.exists():
                        os.replace(old, LOG_PATH.parent / f"{LOG_PATH.name}.{i + 1}")
        except Exception:
            pass  # rotation failure must not block logging


def log(message: str) -> None:
    timestamp = time.strftime("%Y-%m-%d %H:%M:%S")
    message = re.sub(r"(?i)((?:api[_-]?key|token|secret|Ocp-Apim-Subscription-Key|Sec-MS-GEC)=)[^&\s]+", r"\1[redacted]", str(message))
    line = f"[{timestamp}] {message}"
    try:
        print(line, flush=True)
    except Exception:
        # pythonw.exe has no console.
        pass
    try:
        APP_DIR.mkdir(parents=True, exist_ok=True)
        _rotate_log_if_needed()
        with LOG_PATH.open("a", encoding="utf-8") as f:
            f.write(line + "\n")
    except Exception:
        pass


def _accentless_lower(text: str) -> str:
    decomposed = unicodedata.normalize("NFD", text.lower())
    without_accents = "".join(ch for ch in decomposed if unicodedata.category(ch) != "Mn")
    return without_accents.replace("ς", "σ")


def canonical_greek(text: str) -> str:
    return re.sub(r"[^α-ωa-z0-9]+", "", _accentless_lower(text))


# Spoken keyboard symbols (Greek + English), applied only at the start of an utterance.
SPOKEN_SYMBOLS = {
    "σλασ": "/", "σλαs": "/", "slash": "/", "καθετοσ": "/", "καθετη": "/",
    "μπακσλασ": "\\", "backslash": "\\",
    "τελεια": ".", "dot": ".",
    "παυλα": "-", "dash": "-",
    "underscore": "_",
    "τιλντα": "~", "tilde": "~",
    "παπακι": "@", "at": "@",
    "διεσ": "#", "hash": "#",
}


def leading_symbols(text: str) -> Optional[str]:
    """'σλας model' / 'slash model' -> '/model'; None if no leading symbol word."""
    words = text.split()
    symbols = ""
    while words:
        key = canonical_greek(words[0])
        if key == "κατω" and len(words) > 1 and canonical_greek(words[1]) == "παυλα":
            symbols, words = symbols + "_", words[2:]
        elif key in SPOKEN_SYMBOLS:
            symbols, words = symbols + SPOKEN_SYMBOLS[key], words[1:]
        else:
            break
    if not symbols:
        return None
    return (symbols + " ".join(words)).rstrip(".,;!· ")


_GREEK_DIGITS = {
    "μηδεν": "0", "ενα": "1", "ενασ": "1", "μια": "1", "δυο": "2",
    "τρια": "3", "τρεισ": "3", "τεσσερα": "4", "τεσσερισ": "4", "πεντε": "5",
    "εξι": "6", "επτα": "7", "εφτα": "7", "οκτω": "8", "οχτω": "8",
    "εννια": "9", "εννεα": "9", "δεκα": "10",
}


def join_spoken_dashes(text: str) -> str:
    """'opus 5, παύλα πέντε' -> 'opus 5-5' (number words next to a dash become digits)."""
    def digit(word: str) -> str:
        return _GREEK_DIGITS.get(canonical_greek(word), word)

    def join(m: re.Match) -> str:
        return digit(m[1]) + "-" + digit(m[2])

    return re.sub(r"(\w+)[,.]?\s+(?i:π[αά][υύ]λα|dash)\s+(\w+)", join, text, flags=re.UNICODE)


def canonical_greek_tokens(text: str) -> list[str]:
    return [token for token in re.split(r"[^α-ωa-z0-9]+", _accentless_lower(text)) if token]


def load_custom_corrections() -> dict[str, str]:
    """Exact, user-approved whole-transcript corrections; preserve punctuation/case."""
    global _CUSTOM_CORRECTIONS_CACHE
    if _CUSTOM_CORRECTIONS_CACHE is not None:
        return _CUSTOM_CORRECTIONS_CACHE
    corrections: dict[str, str] = {}
    try:
        raw = json.loads(CORRECTIONS_PATH.read_text(encoding="utf-8"))
        if isinstance(raw, dict):
            corrections = {unicodedata.normalize("NFC", k.strip()): v.strip()
                           for k, v in raw.items() if k.strip() and isinstance(v, str) and v.strip()}
    except FileNotFoundError:
        pass
    except Exception as exc:
        log(f"Correction table read warning: {exc}")
    _CUSTOM_CORRECTIONS_CACHE = corrections
    return corrections


def remember_correction(source: str, replacement: str) -> None:
    """Called only after an explicit GUI confirmation; never learn from ASR output."""
    global _CUSTOM_CORRECTIONS_CACHE
    source, replacement = unicodedata.normalize("NFC", source.strip()), replacement.strip()
    if not source or not replacement or max(len(source), len(replacement)) > 2000:
        raise ValueError("Η διόρθωση χρειάζεται δύο μη κενές φράσεις έως 2000 χαρακτήρες.")
    if any(c in source + replacement for c in "\r\n\x00\x1b"):
        raise ValueError("Η αποθηκευμένη διόρθωση πρέπει να είναι μία απλή γραμμή.")
    raw = json.loads(CORRECTIONS_PATH.read_text(encoding="utf-8")) if CORRECTIONS_PATH.exists() else {}
    if not isinstance(raw, dict) or not all(isinstance(v, str) for v in raw.values()):
        raise ValueError("Ο πίνακας διορθώσεων είναι μη έγκυρος· δεν αντικαταστάθηκε.")
    raw[source] = replacement
    temporary = CORRECTIONS_PATH.with_suffix(".tmp")
    temporary.write_text(json.dumps(raw, ensure_ascii=False, indent=2), encoding="utf-8")
    temporary.replace(CORRECTIONS_PATH)
    _CUSTOM_CORRECTIONS_CACHE = None


# ASR spellings of the assistant's name (accentless). "Άρης" is a real name, so it is
# only rewritten as the very first word of the transcript, where it addresses Iris.
_IRIS_SPELLINGS = {"αιρησ", "αιρη", "αιρισ", "αιρυσ", "αερησ", "αερισ", "αηρυσ", "αηρισ", "αηρησ", "αρισ", "ηρησ"}
_IRIS_LEADING_ONLY = {"αρησ"}


def normalize_iris_name(text: str) -> str:
    """Write the assistant's name as "Ίρις" (Parakeet often hears "Άιρης")."""
    _VOCATIVE_TRIGGERS = {"ειπα", "λεω", "σου", "ξυπνα", "hey", "εσυ"}
    words = list(re.finditer(r"\w+", text, re.UNICODE))
    result = text
    offset = 0
    for i, m in enumerate(words):
        key = _accentless_lower(m.group())
        should_replace = False
        if key in _IRIS_SPELLINGS:
            should_replace = True
        elif key in _IRIS_LEADING_ONLY:
            # Check if first word
            if not text[:m.start()].strip():
                should_replace = True
            # Check if followed by comma (vocative)
            elif m.end() < len(text) and text[m.end():].lstrip().startswith(","):
                should_replace = True
            # Check if preceded by vocative trigger word
            elif i > 0:
                prev_word = _accentless_lower(words[i - 1].group())
                if prev_word in _VOCATIVE_TRIGGERS:
                    should_replace = True
                # Check if preceded by punctuation
                elif words[i - 1].end() < m.start():
                    between = text[words[i - 1].end():m.start()]
                    if any(p in between for p in ",.!?"):
                        should_replace = True
        if should_replace:
            old_len = len(m.group())
            new_text = "Ίρις"
            pos = m.start() + offset
            result = result[:pos] + new_text + result[pos + old_len:]
            offset += len(new_text) - old_len
    return result


def _wake_prefix_end(text: str, wake_phrases: str = "") -> int:
    """Match whole leading words, retaining offsets into the ORIGINAL text."""
    words = list(re.finditer(r"\w+", text, re.UNICODE))
    if not words or text[:words[0].start()].strip():
        return 0  # Shell/path prefixes are not spoken addresses.
    normalized = [_accentless_lower(m.group()) for m in words]
    phrases = wake_phrases.split(",") + [
        "Ίρις", "Ίρης", "Άιρις", "Iris", "hey Iris", "γεια σου Ίρις", "ξύπνα Ίρις",
    ]
    end = 0
    for phrase in phrases:
        prefix = [_accentless_lower(w) for w in re.findall(r"\w+", phrase)]
        if prefix and normalized[:len(prefix)] == prefix:
            candidate = words[len(prefix) - 1].end()
            if not re.match(r"^[./\\_-]\w", text[candidate:]):
                end = max(end, candidate)
    return end


def wake_residual_text(text: str, wake_phrases: str = "") -> str:
    end = _wake_prefix_end(text, wake_phrases)
    return text[end:].lstrip(" \t\r\n,.:;·!?—–-") if end else text.strip()


def is_wake_phrase(text: str, wake_phrases: str) -> bool:
    return _wake_prefix_end(text, wake_phrases) > 0


def transcription_reject_reason(raw_text: str, text: str, cfg: Config, voice_active: bool) -> Optional[str]:
    stripped = (text or "").strip()
    if not stripped:
        return "empty"
    key = canonical_greek(stripped)
    if len(key) <= 1:
        return "one-character/noise"
    if len(stripped) > int(getattr(cfg, "max_transcript_chars", 180)):
        return f"too long ({len(stripped)} chars)"
    if getattr(cfg, "reject_foreign_scripts", True) and FOREIGN_SCRIPT_RE.search(stripped):
        return "contains CJK/Hangul/Kana characters"
    if getattr(cfg, "reject_hallucination_fragments", True):
        if any(fragment and fragment in key for fragment in HALLUCINATION_FRAGMENTS):
            return "known Whisper hallucination fragment"
    tokens = canonical_greek_tokens(stripped)
    if getattr(cfg, "reject_repeated_words", True) and len(tokens) >= 6:
        for i in range(len(tokens) - 4):
            if len(tokens[i]) > 1 and len(set(tokens[i:i + 5])) == 1:
                return "excessive repeated token"
    # When still waiting for the wake phrase, English-only text is almost always
    # a Whisper hallucination from room noise. Keep technical English allowed
    # after wake activation so commands like `run update` still work.
    if not voice_active and not is_wake_phrase(stripped, getattr(cfg, "wake_phrases", "")):
        alpha = [ch for ch in _accentless_lower(stripped) if ch.isalpha()]
        if alpha:
            greek = sum(1 for ch in alpha if "α" <= ch <= "ω")
            latin = sum(1 for ch in alpha if "a" <= ch <= "z")
            latin_tokens = {t for t in tokens if re.fullmatch(r"[a-z0-9]+", t)}
            if latin > 0 and greek == 0 and not latin_tokens.intersection(TECH_LATIN_TOKENS):
                return "English-only while waiting for wake"
    return None


def correct_transcription(text: str) -> str:
    # Only explicit, exact user corrections; never guess away part of a sentence.
    stripped = text.strip()
    return load_custom_corrections().get(unicodedata.normalize("NFC", stripped), stripped)


def acquire_single_instance_lock() -> bool:
    """Return True if this is the only running Iris Voice instance.

    Keep a real named Windows mutex handle alive for the whole process. Explicit
    ctypes signatures matter on 64-bit Python; without them the handle can be
    truncated and duplicate hidden pythonw instances may survive.
    """
    global _MUTEX_HANDLE
    ERROR_ALREADY_EXISTS = 183
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.CreateMutexW.argtypes = [wintypes.LPVOID, wintypes.BOOL, wintypes.LPCWSTR]
    kernel32.CreateMutexW.restype = wintypes.HANDLE
    ctypes.set_last_error(0)
    _MUTEX_HANDLE = kernel32.CreateMutexW(None, True, "Local\\IrisVoiceToggle")
    last_error = ctypes.get_last_error()
    if not _MUTEX_HANDLE:
        raise RuntimeError(f"Could not acquire the Iris instance guard (Windows error {last_error}).")
    if last_error == ERROR_ALREADY_EXISTS:
        log("Another Iris Voice Toggle instance is already running; exiting.")
        return False
    try:
        APP_DIR.mkdir(parents=True, exist_ok=True)
        LOCK_PATH.write_text(str(os.getpid()), encoding="utf-8")
    except Exception:
        pass
    return True


def save_config(cfg: Config, keys=None) -> None:
    """Persist settings changed from Iris HQ into config.json.

    Only the given keys are updated inside the existing file, so unknown keys, their order and
    relative paths (e.g. piper_model_path, which load_config makes absolute) stay as written.
    The write is atomic (temp file + replace) so a crash never leaves a truncated config.
    """
    raw = {}
    if CONFIG_PATH.exists():
        raw = json.loads(CONFIG_PATH.read_text(encoding="utf-8-sig"))
        if not isinstance(raw, dict):
            raise ValueError("config.json must contain a JSON object")
    for key in (keys if keys is not None else asdict(cfg).keys()):
        raw[key] = getattr(cfg, key)
    tmp = CONFIG_PATH.with_name(f"{CONFIG_PATH.name}.tmp-{os.getpid()}")
    try:
        tmp.write_text(json.dumps(raw, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        os.replace(tmp, CONFIG_PATH)
    finally:
        tmp.unlink(missing_ok=True)


def load_config() -> Config:
    APP_DIR.mkdir(parents=True, exist_ok=True)
    defaults = asdict(Config())
    source = CONFIG_PATH if CONFIG_PATH.exists() else APP_DIR / "config.example.json"
    if source.exists():
        raw = json.loads(source.read_text(encoding="utf-8-sig"))
        if not isinstance(raw, dict):
            raise ValueError("config.json must contain a JSON object")
        defaults.update({k: v for k, v in raw.items() if k in defaults})
    cfg = Config(**defaults)
    for field in ('piper_model_path', 'piper_config_path'):
        value = getattr(cfg, field)
        if value and not Path(value).expanduser().is_absolute():
            setattr(cfg, field, str(APP_DIR / Path(value).expanduser()))
    for flag in ("auto_paste", "press_enter", "ai_enabled", "tts_enabled", "start_listening_on_launch", "use_silero_vad"):
        if not isinstance(getattr(cfg, flag), bool):
            raise ValueError(f"{flag} must be true or false, not a string")
    if cfg.tts_provider not in {"piper", "edge", "sapi", "none"} or cfg.tts_fallback_provider not in {"", "piper", "edge", "sapi", "none"}:
        raise ValueError("Unsupported TTS provider")
    if cfg.sample_rate != 16000 or cfg.channels != 1:
        raise ValueError("Greek STT requires sample_rate=16000 and channels=1")
    if cfg.stt_engine not in {"parakeet", "whisper", "meta"}:
        raise ValueError("stt_engine must be parakeet, whisper or meta")
    if cfg.stt_provider not in {"whisper", "google"} or cfg.stt_fallback_provider not in {"", "whisper", "google"}:
        raise ValueError("Select stt_provider=whisper (local) or google (cloud)")
    if not 0 < cfg.silero_threshold < 1 or not 0.1 <= cfg.mic_gain <= 10:
        raise ValueError("Invalid VAD threshold or microphone gain")
    if not 0 < cfg.min_utterance_seconds < cfg.max_utterance_seconds <= 30 or cfg.silence_seconds <= 0:
        raise ValueError("Invalid utterance/silence limits")
    if cfg.block_ms not in {10, 20, 30, 32} or cfg.speech_start_blocks < 1 or cfg.pre_speech_seconds < 0:
        raise ValueError("Invalid audio frame/pre-roll configuration")
    if cfg.auto_paste and not cfg.focus_window_title.strip():
        raise ValueError("Auto-paste requires a specific target window title")
    return cfg


class SileroVAD:
    """Streaming classifier using faster-whisper 1.2.1's bundled Silero v6.

    Only classify frames here. StreamingSegmenter alone owns utterance buffers.
    The 64-sample context and recurrent state follow the bundled VAD contract.
    """
    def __init__(self, cfg: Config):
        from faster_whisper.vad import get_vad_model
        if cfg.sample_rate != 16000:
            raise ValueError("Silero streaming requires 16 kHz audio")
        self.cfg = cfg
        self.session = get_vad_model().session
        if {x.name for x in self.session.get_inputs()} != {"input", "h", "c"}:
            raise RuntimeError("Unsupported Silero model; use the pinned faster-whisper 1.2.1 runtime")
        self.reset()
        log(f"Bundled Silero v6 ready (threshold={cfg.silero_threshold}, frame=512 samples)")

    def reset(self) -> None:
        self._h = np.zeros((1, 1, 128), dtype=np.float32)
        self._c = np.zeros((1, 1, 128), dtype=np.float32)
        self._context = np.zeros((1, 64), dtype=np.float32)
        self.probability = 0.0

    def is_speech_block(self, block: np.ndarray) -> bool:
        if len(block) != 512:
            raise ValueError(f"Expected 512 contiguous samples, received {len(block)}")
        frame = np.asarray(block, dtype=np.float32).reshape(1, 512)
        output, self._h, self._c = self.session.run(None, {
            "input": np.concatenate((self._context, frame), axis=1),
            "h": self._h, "c": self._c,
        })
        self._context = frame[:, -64:].copy()
        self.probability = float(output.reshape(-1)[0])
        return self.probability >= self.cfg.silero_threshold


def beep(kind: str, enabled: bool) -> None:
    if not enabled or winsound is None:
        return
    try:
        if kind == "on":
            winsound.Beep(880, 90)
            winsound.Beep(1040, 90)
        elif kind == "off":
            winsound.Beep(660, 90)
            winsound.Beep(520, 90)
        elif kind == "send":
            winsound.Beep(1320, 65)
        elif kind == "empty":
            winsound.Beep(330, 120)
        else:
            winsound.MessageBeep()
    except Exception:
        pass


def send_native_ctrl_v(shift: bool = False) -> None:
    """Send Ctrl+V through the Windows keyboard API.

    pynput can occasionally type a literal 'v' into cmux/Pi when the
    modifier state is not delivered correctly. Native key events are more
    reliable for Windows Terminal/full-screen cmux.
    """
    user32 = ctypes.WinDLL("user32", use_last_error=True)
    KEYEVENTF_KEYUP = 0x0002
    VK_CONTROL = 0x11
    VK_V = 0x56
    VK_SHIFT = 0x10
    user32.keybd_event(VK_CONTROL, 0, 0, 0)
    try:
        if shift:
            user32.keybd_event(VK_SHIFT, 0, 0, 0)
        time.sleep(0.03)
        user32.keybd_event(VK_V, 0, 0, 0)
        time.sleep(0.03)
    finally:
        user32.keybd_event(VK_V, 0, KEYEVENTF_KEYUP, 0)
        if shift:
            user32.keybd_event(VK_SHIFT, 0, KEYEVENTF_KEYUP, 0)
        user32.keybd_event(VK_CONTROL, 0, KEYEVENTF_KEYUP, 0)


def send_native_enter() -> None:
    """Send Enter through the Windows keyboard API."""
    user32 = ctypes.WinDLL("user32", use_last_error=True)
    KEYEVENTF_KEYUP = 0x0002
    VK_RETURN = 0x0D
    user32.keybd_event(VK_RETURN, 0, 0, 0)
    time.sleep(0.03)
    user32.keybd_event(VK_RETURN, 0, KEYEVENTF_KEYUP, 0)


def window_is_tabby(hwnd) -> bool:
    """Match the owning executable, not a tab title controlled by shell output."""
    user32 = ctypes.WinDLL("user32", use_last_error=True)
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    user32.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
    kernel32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    kernel32.OpenProcess.restype = wintypes.HANDLE
    kernel32.QueryFullProcessImageNameW.argtypes = [wintypes.HANDLE, wintypes.DWORD, wintypes.LPWSTR, ctypes.POINTER(wintypes.DWORD)]
    kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
    pid = wintypes.DWORD()
    if not hwnd or not user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid)):
        return False
    handle = kernel32.OpenProcess(0x1000, False, pid.value)
    if not handle:
        return False
    try:
        size = wintypes.DWORD(32768)
        path = ctypes.create_unicode_buffer(size.value)
        if not kernel32.QueryFullProcessImageNameW(handle, 0, path, ctypes.byref(size)):
            return False
        return Path(path.value).name.casefold() == "tabby.exe"
    finally:
        kernel32.CloseHandle(handle)


def foreground_window_matches(title_part: str) -> bool:
    if not title_part.strip():
        return False
    user32 = ctypes.WinDLL("user32", use_last_error=True)
    user32.GetForegroundWindow.restype = wintypes.HWND
    if title_part.strip().casefold() == "tabby":
        return window_is_tabby(user32.GetForegroundWindow())
    user32.GetWindowTextW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
    title = ctypes.create_unicode_buffer(1024)
    user32.GetWindowTextW(user32.GetForegroundWindow(), title, len(title))
    return title_part.casefold() in title.value.casefold()


def focus_window_by_title(title_part: str) -> bool:
    """Best-effort focus of cmuxw before paste."""
    if not title_part:
        return False

    user32 = ctypes.WinDLL("user32", use_last_error=True)
    EnumWindows = user32.EnumWindows
    EnumWindowsProc = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    IsWindowVisible = user32.IsWindowVisible
    GetWindowTextLengthW = user32.GetWindowTextLengthW
    GetWindowTextW = user32.GetWindowTextW
    ShowWindow = user32.ShowWindow
    SetForegroundWindow = user32.SetForegroundWindow

    EnumWindows.argtypes = [EnumWindowsProc, wintypes.LPARAM]
    EnumWindows.restype = wintypes.BOOL
    IsWindowVisible.argtypes = [wintypes.HWND]
    GetWindowTextLengthW.argtypes = [wintypes.HWND]
    GetWindowTextW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
    ShowWindow.argtypes = [wintypes.HWND, ctypes.c_int]
    SetForegroundWindow.argtypes = [wintypes.HWND]
    target = title_part.lower()
    found: list[int] = []

    def window_title(hwnd) -> str:  # noqa: ANN001
        length = GetWindowTextLengthW(hwnd)
        if length <= 0:
            return ""
        buff = ctypes.create_unicode_buffer(length + 1)
        GetWindowTextW(hwnd, buff, length + 1)
        return buff.value

    def callback(hwnd, lparam):  # noqa: ANN001
        if not IsWindowVisible(hwnd):
            return True
        current_title = window_title(hwnd)
        matches = window_is_tabby(hwnd) if target == "tabby" else target in current_title.lower()
        if matches:
            found.append(int(hwnd))
            return target == "tabby"
        return True

    EnumWindows(EnumWindowsProc(callback), 0)
    if not found:
        return False

    if target == "tabby" and len(found) != 1:
        log("Multiple Tabby windows: refusing ambiguous paste target.")
        return False
    hwnd = wintypes.HWND(found[0])
    ShowWindow(hwnd, 9)  # SW_RESTORE
    time.sleep(0.08)

    # Robust foreground activation for background pythonw.exe. Plain
    # SetForegroundWindow often fails when another app (e.g. Brave/video) owns
    # focus. Attach input queues temporarily, then verify the foreground title.
    GetForegroundWindow = user32.GetForegroundWindow
    GetWindowThreadProcessId = user32.GetWindowThreadProcessId
    AttachThreadInput = user32.AttachThreadInput
    BringWindowToTop = user32.BringWindowToTop
    SetActiveWindow = user32.SetActiveWindow
    GetCurrentThreadId = ctypes.WinDLL("kernel32", use_last_error=True).GetCurrentThreadId
    GetForegroundWindow.restype = wintypes.HWND
    GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
    GetWindowThreadProcessId.restype = wintypes.DWORD
    AttachThreadInput.argtypes = [wintypes.DWORD, wintypes.DWORD, wintypes.BOOL]
    BringWindowToTop.argtypes = [wintypes.HWND]
    SetActiveWindow.argtypes = [wintypes.HWND]
    SetActiveWindow.restype = wintypes.HWND
    GetCurrentThreadId.restype = wintypes.DWORD
    KEYEVENTF_KEYUP = 0x0002
    VK_MENU = 0x12  # Alt key nudges Windows into allowing foreground changes.

    fg = GetForegroundWindow()
    current_thread = GetCurrentThreadId()
    target_thread = GetWindowThreadProcessId(hwnd, None)
    foreground_thread = GetWindowThreadProcessId(fg, None) if fg else 0
    attached_target = False
    attached_foreground = False
    try:
        if target_thread and target_thread != current_thread:
            attached_target = bool(AttachThreadInput(current_thread, target_thread, True))
        if foreground_thread and foreground_thread != current_thread:
            attached_foreground = bool(AttachThreadInput(current_thread, foreground_thread, True))
        user32.keybd_event(VK_MENU, 0, 0, 0)
        user32.keybd_event(VK_MENU, 0, KEYEVENTF_KEYUP, 0)
        BringWindowToTop(hwnd)
        SetActiveWindow(hwnd)
        SetForegroundWindow(hwnd)
        time.sleep(0.15)
    finally:
        if attached_target:
            AttachThreadInput(current_thread, target_thread, False)
        if attached_foreground:
            AttachThreadInput(current_thread, foreground_thread, False)

    active_title = ""
    active = GetForegroundWindow()
    if active:
        active_title = window_title(active)
    log(f"Foreground after focus attempt: {active_title!r}")
    return foreground_window_matches(title_part)


class StreamingSegmenter:
    def __init__(self, cfg: Config, on_utterance):  # noqa: ANN001
        self.cfg = cfg
        self.on_utterance = on_utterance
        self._audio_queue: queue.Queue[np.ndarray] = queue.Queue(maxsize=128)
        self._overflow = False
        self.input_suppressed = lambda: False
        self.on_error = lambda message: log(message)
        self.level = 0.0
        self._stream: Optional[sd.InputStream] = None
        self._mic_lease = None
        self._thread: Optional[threading.Thread] = None
        self._stop_event = threading.Event()
        self._lock = threading.Lock()
        self.is_listening = False

        self._in_speech = False
        self._utterance: list[np.ndarray] = []
        self._pre_roll: deque[np.ndarray] = deque()
        self._last_speech_at = 0.0
        self._speech_started_at = 0.0
        self._last_level_log_at = 0.0
        self._max_rms_since_log = 0.0
        self._ignore_audio_until = 0.0
        self._speech_candidate_blocks = 0
        self._last_activity_at = time.monotonic()
        self._auto_stop_requested = False
        self._vad = None
        self._silero_vad = None
        self.last_endpoint_seconds = 0.0
        
        if cfg.use_silero_vad:
            self._silero_vad = SileroVAD(cfg)
        
        # Fallback to WebRTC VAD
        if self._silero_vad is None and bool(getattr(cfg, "use_webrtcvad", False)) and webrtcvad is not None:
            aggressiveness = max(0, min(3, int(getattr(cfg, "vad_aggressiveness", 1))))
            self._vad = webrtcvad.Vad(aggressiveness)
            log(f"WebRTC VAD enabled (aggressiveness={aggressiveness}, frame={cfg.block_ms}ms).")
        elif self._silero_vad is None and bool(getattr(cfg, "use_webrtcvad", False)):
            log("WebRTC VAD requested but unavailable; falling back to RMS threshold.")

    @property
    def blocksize(self) -> int:
        return 512 if self._silero_vad is not None else int(self.cfg.sample_rate * self.cfg.block_ms / 1000.0)

    @property
    def pre_roll_blocks(self) -> int:
        return max(1, math.ceil(self.cfg.pre_speech_seconds * self.cfg.sample_rate / self.blocksize))

    def _callback(self, indata, frames, time_info, status) -> None:  # noqa: ANN001
        capture_queue = self._audio_queue  # Keep this frame on its original side of a mode change.
        if self._stop_event.is_set():
            return
        if status:
            log(f"audio status: {status}")
        audio = np.asarray(indata, dtype=np.float32)
        if audio.ndim > 1:
            audio = audio.mean(axis=1)
        # Apply software microphone gain
        gain = getattr(self.cfg, "mic_gain", 1.0)
        if gain != 1.0:
            audio = audio * gain
            # Clip to prevent overflow
            audio = np.clip(audio, -1.0, 1.0)
        try:
            capture_queue.put_nowait(audio.copy())
        except queue.Full:
            if capture_queue is self._audio_queue:
                self._overflow = True

    def discard_capture(self):
        with self._lock:
            self._audio_queue = queue.Queue(maxsize=self._audio_queue.maxsize)
            self._overflow = False
            self._clear_state()

    def start(self) -> None:
        with self._lock:
            if self.is_listening:
                return
            if self._mic_lease is not None or (self._thread is not None and self._thread.is_alive()):
                raise RuntimeError("Η προηγούμενη ακρόαση δεν έχει τερματιστεί ακόμη.")
            self._clear_state()
            if self._silero_vad is not None:
                self._silero_vad.reset()
            self._stop_event.clear()
            self._overflow = False
            while not self._audio_queue.empty():
                try:
                    self._audio_queue.get_nowait()
                except queue.Empty:
                    break
            # A named selector must resolve uniquely; never fall back to another microphone.
            device_info = sd.query_devices(self.cfg.input_device, "input")
            hostapi = sd.query_hostapis(device_info["hostapi"])["name"]
            log(f"Input device: {device_info['name']} [{hostapi}] (selector={self.cfg.input_device!r})")
            self._mic_lease = MicrophoneLease().acquire()

            def _open_stream():
                self._stream = sd.InputStream(
                    samplerate=self.cfg.sample_rate,
                    channels=self.cfg.channels,
                    dtype="float32",
                    device=self.cfg.input_device,
                    blocksize=self.blocksize,
                    callback=self._callback,
                )
                self._stream.start()

            try:
                try:
                    _open_stream()
                except Exception as e:
                    # After a Windows audio device change PortAudio keeps a stale device list
                    # (DirectSound -9999). Reload it and retry the SAME selector once.
                    err_msg = str(e).lower()
                    if "portaudioerror" not in type(e).__name__.lower() or not (
                        "-9999" in err_msg or "unanticipated host error" in err_msg or "directsound error" in err_msg
                    ):
                        raise
                    if self._stream is not None:
                        self._stream.close()
                    self._stream = None
                    log("Microphone open failed; reloading audio devices and retrying once.")
                    sd._terminate()
                    sd._initialize()
                    sd.query_devices(self.cfg.input_device, "input")
                    _open_stream()
            except BaseException:
                if self._stream is not None:
                    self._stream.close()  # Keep the lease if the driver cannot close safely.
                self._stream = None
                self._mic_lease.release()
                self._mic_lease = None
                raise
            now = time.monotonic()
            self._ignore_audio_until = now + 1.0
            self._last_activity_at = now
            self._auto_stop_requested = False
            self.is_listening = True
            self._thread = threading.Thread(target=self._process_loop, daemon=True)
            self._thread.start()
        beep("on", self.cfg.beep)
        log("🟢 Streaming voice ON. Speak Greek; utterances send after a short pause.")

    def stop(self) -> None:
        with self._lock:
            if not self.is_listening and self._stream is None:
                return
            self.is_listening = False
            self._stop_event.set()
            stream = self._stream
            self._stream = None
        if stream is not None:
            try:
                stream.stop()
            except Exception as exc:
                log(f"audio stop warning: {exc}")
            try:
                stream.close()
            except Exception as exc:
                with self._lock:
                    self._stream = stream  # Retain the lease; do not open a competing recorder.
                raise RuntimeError("Δεν έκλεισε με ασφάλεια το μικρόφωνο.") from exc
        thread = self._thread
        if thread is not None and thread is not threading.current_thread():
            thread.join(timeout=3)
        with self._lock:
            if self._mic_lease is not None:
                self._mic_lease.release()
                self._mic_lease = None
        beep("off", self.cfg.beep)
        log("🔴 Streaming voice OFF.")

    def toggle(self) -> None:
        if self.is_listening:
            self.stop()
        else:
            self.start()

    def mute_for(self, seconds: float, reason: str = "") -> None:
        """Temporarily ignore microphone audio and clear any partial utterance.

        Used while Iris is speaking so her own TTS output is not transcribed and
        pasted back into Pi/cmux as if χρήστης had said it.
        """
        until = time.monotonic() + max(0.0, float(seconds))
        with self._lock:
            self._ignore_audio_until = max(self._ignore_audio_until, until)
            self._clear_state()
            while not self._audio_queue.empty():
                try:
                    self._audio_queue.get_nowait()
                except queue.Empty:
                    break
        if reason:
            log(f"Mic muted for {seconds:.1f}s ({reason}).")

    def _clear_state(self) -> None:
        self._in_speech = False
        self._utterance = []
        self._pre_roll = deque(maxlen=self.pre_roll_blocks)
        self._last_speech_at = 0.0
        self._speech_started_at = 0.0
        self._speech_candidate_blocks = 0
        self._silence_samples = 0
        self._utterance_samples = 0
        self._voiced_samples = 0
        if self._silero_vad is not None:
            self._silero_vad.reset()

    @staticmethod
    def _rms(audio: np.ndarray) -> float:
        if audio.size == 0:
            return 0.0
        return float(np.sqrt(np.mean(np.square(audio))))

    def _is_speech_block(self, block: np.ndarray, rms: float) -> bool:
        # Try Silero VAD first (SOTA)
        if getattr(self.cfg, "use_silero_vad", False) and hasattr(self, "_silero_vad") and self._silero_vad is not None:
            return self._silero_vad.is_speech_block(block)
        
        # Fallback to WebRTC VAD
        if self._vad is not None:
            try:
                clipped = np.clip(block.reshape(-1), -1.0, 1.0)
                pcm16 = (clipped * 32767.0).astype(np.int16).tobytes()
                return bool(self._vad.is_speech(pcm16, int(self.cfg.sample_rate)))
            except Exception as exc:
                log(f"VAD warning: {exc}; using RMS threshold for this block.")
        
        # Final fallback: RMS threshold
        return rms >= self.cfg.speech_threshold

    def _process_loop(self) -> None:
        try:
            while not self._stop_event.is_set() or not self._audio_queue.empty():
                capture_queue = self._audio_queue
                try:
                    block = capture_queue.get(timeout=0.15)
                except queue.Empty:
                    continue
                with self._lock:
                    if capture_queue is not self._audio_queue:
                        continue
                    if self._overflow:
                        raise RuntimeError("Ο ήχος συσσωρεύτηκε. Η ακρόαση σταμάτησε· δοκίμασε ξανά.")
                    self._handle_block(block)
        except Exception as exc:
            log(f"Audio processing failed: {exc}")
            with self._lock:
                self._clear_state()
            self.stop()
            self.on_error(f"Σφάλμα ήχου: {exc}")
        finally:
            with self._lock:
                self._finalize_current(force=True)

    def _handle_block(self, block: np.ndarray) -> None:
        now = time.monotonic()
        self.level = self._rms(block)
        if now < self._ignore_audio_until or self.input_suppressed() or external_mute_requested():
            self._clear_state()
            return
        self._max_rms_since_log = max(self._max_rms_since_log, self.level)
        if now - self._last_level_log_at >= 2.0:
            log(f"mic rms={self.level:.4f} peak={self._max_rms_since_log:.4f}")
            self._last_level_log_at = now
            self._max_rms_since_log = 0.0

        is_speech = self._is_speech_block(block, self.level)
        if is_speech:
            self._last_activity_at = now
        elif (self.cfg.stop_stream_after_silence and not self.cfg.always_on_wake_word
              and not self._in_speech and not self._auto_stop_requested
              and now - self._last_activity_at >= self.cfg.auto_stop_silence_seconds):
            self._auto_stop_requested = True
            threading.Thread(target=self.stop, daemon=True).start()
            return

        if not self._in_speech:
            self._pre_roll.append(block)
            self._speech_candidate_blocks = self._speech_candidate_blocks + 1 if is_speech else 0
            if self._speech_candidate_blocks >= self.cfg.speech_start_blocks:
                self._in_speech = True
                self._utterance = list(self._pre_roll)
                self._utterance_samples = sum(len(x) for x in self._utterance)
                self._voiced_samples = self._speech_candidate_blocks * len(block)
                self._silence_samples = 0
                log("Speech started.")
            return

        self._utterance.append(block)
        self._utterance_samples += len(block)
        if is_speech:
            self._voiced_samples += len(block)
            self._silence_samples = 0
        else:
            self._silence_samples += len(block)
        # Use AUDIO time, not how quickly queued frames happen to be processed.
        if (self._silence_samples >= self.cfg.silence_seconds * self.cfg.sample_rate
                or self._utterance_samples >= self.cfg.max_utterance_seconds * self.cfg.sample_rate):
            self._finalize_current(force=False)

    def _finalize_current(self, force: bool) -> None:
        if not self._in_speech or not self._utterance:
            self._clear_state()
            return

        audio = np.concatenate(self._utterance).astype(np.float32)
        duration = len(audio) / float(self.cfg.sample_rate)
        voiced_ms = 1000 * self._voiced_samples / self.cfg.sample_rate
        self.last_endpoint_seconds = self._silence_samples / self.cfg.sample_rate
        self._clear_state()

        if duration < self.cfg.min_utterance_seconds or voiced_ms < self.cfg.silero_min_speech_ms:
            if force:
                log(f"Ignored very short utterance ({duration:.2f}s).")
            return

        log(f"💬 Utterance ready ({duration:.1f}s). Sending to transcription.")
        self.on_utterance(audio)


class IrisAILayer:
    """Optional LLM router. Supports Anthropic, OpenAI, and LM Studio/OpenAI-compatible APIs."""

    def __init__(self, cfg: Config):
        self.cfg = cfg
        self._provider = (cfg.ai_provider or "anthropic").strip().lower().replace("-", "_")
        self._client = None
        self._available = False
        self._init_client()

    def _api_key_from_config(self, default_env: str, fallback: str = "") -> Optional[str]:
        env_name = (self.cfg.ai_api_key_env or default_env).strip()
        if env_name:
            env_value = os.environ.get(env_name)
            if env_value:
                return env_value
        configured = (self.cfg.ai_api_key or "").strip()
        if configured:
            return configured
        return fallback or None

    def _init_client(self) -> None:
        if self._provider not in {"anthropic", "openai", "lmstudio", "openai_compatible"}:
            log(f"AI layer unavailable: unsupported ai_provider={self.cfg.ai_provider!r}.")
            return

        try:
            if self._provider == "anthropic":
                api_key = self._api_key_from_config("ANTHROPIC_API_KEY")
                if not api_key:
                    log("AI layer unavailable: missing Anthropic API key.")
                    return

                from anthropic import Anthropic  # type: ignore

                self._client = Anthropic(api_key=api_key)

            else:
                from openai import OpenAI  # type: ignore

                if self._provider == "openai":
                    api_key = self._api_key_from_config("OPENAI_API_KEY")
                    if not api_key:
                        log("AI layer unavailable: missing OpenAI API key.")
                        return
                    base_url = (self.cfg.ai_base_url or "").strip() or None
                else:
                    # LM Studio and most local OpenAI-compatible servers require an API key
                    # field in the client but ignore its value.
                    api_key = self._api_key_from_config("", fallback="lmstudio") or "lmstudio"
                    base_url = (self.cfg.ai_base_url or "").strip() or "http://localhost:1234/v1"

                self._client = OpenAI(api_key=api_key, base_url=base_url)

            self._available = True
            log(f"AI layer ready: provider={self._provider} model={self.cfg.ai_model}")
        except ImportError as exc:
            log(f"AI layer unavailable: {self._provider} SDK is not installed ({exc}).")
        except Exception as exc:
            log(f"AI layer client init failed: {exc}")

    @staticmethod
    def _strip_json_fences(raw: str) -> str:
        cleaned = raw.strip()
        cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned, flags=re.IGNORECASE)
        cleaned = re.sub(r"\s*```$", "", cleaned).strip()
        if not cleaned.startswith("{"):
            start = cleaned.find("{")
            end = cleaned.rfind("}")
            if start >= 0 and end > start:
                cleaned = cleaned[start:end + 1]
        return cleaned.strip()

    def process(self, text: str) -> Optional[dict[str, str]]:
        if not self._available or self._client is None:
            return None

        system_prompt = self.cfg.ai_system_prompt.strip() or DEFAULT_AI_SYSTEM_PROMPT
        try:
            if self._provider == "anthropic":
                response = self._client.messages.create(
                    model=self.cfg.ai_model,
                    max_tokens=512,
                    system=system_prompt,
                    messages=[{"role": "user", "content": text}],
                )
                raw = "".join(
                    getattr(block, "text", "")
                    for block in getattr(response, "content", [])
                    if getattr(block, "type", None) == "text"
                )
            else:
                response = self._client.chat.completions.create(
                    model=self.cfg.ai_model,
                    max_tokens=512,
                    messages=[
                        {"role": "system", "content": system_prompt},
                        {"role": "user", "content": text},
                    ],
                )
                raw = response.choices[0].message.content or ""
        except Exception as exc:
            log(f"AI layer request failed; falling back to paste: {exc}")
            return None

        cleaned = self._strip_json_fences(raw)
        try:
            parsed = json.loads(cleaned)
        except Exception as exc:
            log(f"AI layer returned invalid JSON; falling back to paste: {exc}; raw={cleaned!r}")
            return None

        if not isinstance(parsed, dict):
            log(f"AI layer returned non-object JSON; falling back to paste: {parsed!r}")
            return None
        action = parsed.get("action")
        field = {"terminal": "text", "speak": "text", "windows": "command"}.get(action) if isinstance(action, str) else None
        if field is None or not isinstance(parsed.get(field), str) or not parsed[field].strip():
            log("AI returned an invalid action or payload; no action taken.")
            return None
        return {"action": action, field: parsed[field].strip()}


def _run_powershell_hidden(ps_cmd: str, timeout: float | None = None) -> None:
    kwargs = {}
    if hasattr(subprocess, "CREATE_NO_WINDOW"):
        kwargs["creationflags"] = subprocess.CREATE_NO_WINDOW
    subprocess.run(
        ["powershell", "-NoProfile", "-WindowStyle", "Hidden", "-Command", ps_cmd],
        check=True,
        timeout=timeout,
        **kwargs,
    )


def _play_media_file_sync(path: Path, start_generation: int = -1) -> None:
    from faster_whisper.audio import decode_audio
    audio = decode_audio(str(path), sampling_rate=24000)
    if not _TTS_STOP.is_set():
        global _TTS_INTERRUPT_GENERATION
        if start_generation >= 0 and _TTS_INTERRUPT_GENERATION != start_generation:
            return  # interrupted
        sd.play(audio, samplerate=24000)
        # Poll for interrupt during playback
        while sd.get_stream().active:
            if start_generation >= 0 and _TTS_INTERRUPT_GENERATION != start_generation:
                sd.stop()
                return  # interrupted
            time.sleep(0.05)


def _speak_sapi_sync(text: str, cfg: Config, start_generation: int = -1) -> None:
    global _TTS_INTERRUPT_GENERATION
    if start_generation >= 0 and _TTS_INTERRUPT_GENERATION != start_generation:
        return  # interrupted
    safe_text = text.replace("'", "''").replace("\n", " ").strip()
    safe_voice = (cfg.tts_voice or "").replace("'", "''").strip()
    rate = max(-10, min(10, int(cfg.tts_rate)))
    volume = max(0, min(100, int(cfg.tts_volume)))
    select_voice = (
        f"try {{ $s.SelectVoice('{safe_voice}') }} catch {{ try {{ $s.SelectVoiceByHints('Female') }} catch {{ }} }}; "
        if safe_voice else
        "try { $s.SelectVoiceByHints('Female') } catch { }; "
    )
    ps_cmd = (
        "$ErrorActionPreference = 'Stop'; "
        "Add-Type -AssemblyName System.Speech; "
        "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer; "
        f"$s.Rate = {rate}; $s.Volume = {volume}; "
        + select_voice +
        f"$s.Speak('{safe_text}'); "
        "$s.Dispose()"
    )
    _run_powershell_hidden(ps_cmd, timeout=120)


def _speak_edge_sync(text: str, cfg: Config, start_generation: int = -1) -> None:
    global _EDGE_COOLDOWN_UNTIL, _TTS_INTERRUPT_GENERATION
    if start_generation >= 0 and _TTS_INTERRUPT_GENERATION != start_generation:
        return  # interrupted
    try:
        import asyncio
        import edge_tts  # type: ignore
    except ImportError as exc:
        raise RuntimeError("edge-tts is not installed") from exc

    safe_text = text.replace("\n", " ").strip()
    voice = cfg.tts_voice.strip() or "el-GR-AthinaNeural"
    rate = f"{max(-100, min(100, int(cfg.tts_rate))):+d}%"
    volume = f"{max(-100, min(100, int(cfg.tts_volume) - 100)):+d}%"
    # Disk cache: repeated phrases (wake replies, notices) play instantly, offline, and do not count
    # against Microsoft's rate limit (HTTP 429). A failure raises, so speak() falls back to Piper.
    cache_dir = APP_DIR / "tts-cache" / "edge"
    cache_dir.mkdir(parents=True, exist_ok=True)
    key = hashlib.sha256(f"{voice}|{rate}|{volume}|{safe_text}".encode("utf-8")).hexdigest()[:32]
    cached = cache_dir / f"{key}.mp3"
    if cached.exists() and cached.stat().st_size > 0:
        os.utime(cached)  # keep recently used phrases when trimming
        _play_media_file_sync(cached, start_generation)
        return
    # Check cooldown AFTER cache check so cached phrases still work during cooldown
    with _EDGE_COOLDOWN_LOCK:
        if time.monotonic() < _EDGE_COOLDOWN_UNTIL:
            raise RuntimeError("edge-tts cooling down after failure")
    media_path = cache_dir / f"{key}.tmp-{uuid.uuid4().hex}.mp3"

    async def _save() -> None:
        communicate = edge_tts.Communicate(safe_text, voice=voice, rate=rate, volume=volume)
        await communicate.save(str(media_path))

    try:
        # Synthesis with one retry on transient failures
        for attempt in range(2):
            try:
                asyncio.run(asyncio.wait_for(_save(), timeout=15))
                if not media_path.exists() or media_path.stat().st_size == 0:
                    raise RuntimeError("edge-tts returned no audio")
                break  # success
            except Exception as retry_exc:
                is_transient = (
                    "NoAudioReceived" in type(retry_exc).__name__
                    or "no audio" in str(retry_exc).lower()
                    or isinstance(retry_exc, asyncio.TimeoutError)
                )
                if attempt == 0 and is_transient and "429" not in str(retry_exc):
                    log("Edge TTS: no audio; retrying once.")
                    time.sleep(1.0)
                    try:
                        media_path.unlink(missing_ok=True)
                    except Exception:
                        pass
                else:
                    raise
        os.replace(media_path, cached)
        _play_media_file_sync(cached, start_generation)
        files = sorted(cache_dir.glob("*.mp3"), key=lambda p: p.stat().st_mtime)
        for old in files[:-400]:  # bounded cache (~400 phrases)
            old.unlink(missing_ok=True)
    except Exception as exc:
        if "429" in str(exc):
            with _EDGE_COOLDOWN_LOCK:
                _EDGE_COOLDOWN_UNTIL = time.monotonic() + 600.0
            log("Edge TTS rate-limited (429); using fallback for 10 min.")
        else:
            # Set 5-minute cooldown on no-audio / timeout failures
            is_transient = (
                "NoAudioReceived" in type(exc).__name__
                or "no audio" in str(exc).lower()
                or isinstance(exc, asyncio.TimeoutError)
            )
            if is_transient:
                with _EDGE_COOLDOWN_LOCK:
                    _EDGE_COOLDOWN_UNTIL = time.monotonic() + 300.0
                log("Edge TTS: no audio; using fallback for 5 min.")
        raise
    finally:
        try:
            media_path.unlink(missing_ok=True)
        except Exception:
            pass


def _default_piper_exe_path() -> Path:
    return APP_DIR / "venv" / "Scripts" / "piper.exe"


def _default_piper_model_path() -> Path:
    return APP_DIR / "models" / "piper" / "el_GR-rapunzelina-medium.onnx"


def _default_piper_config_path() -> Path:
    return APP_DIR / "models" / "piper" / "el_GR-rapunzelina-medium.onnx.json"


def _speak_piper_sync(text: str, cfg: Config, start_generation: int = -1) -> None:
    """Speak locally; reuse recent successful synthesis without reloading Piper."""
    global _TTS_INTERRUPT_GENERATION
    if _TTS_STOP.is_set() or (start_generation >= 0 and _TTS_INTERRUPT_GENERATION != start_generation):
        return

    model = Path(cfg.piper_model_path).expanduser() if cfg.piper_model_path else _default_piper_model_path()
    config = Path(cfg.piper_config_path).expanduser() if cfg.piper_config_path else _default_piper_config_path()
    missing = [str(p) for p in (model, config) if not p.exists()]
    if missing:
        raise RuntimeError("missing Piper asset(s): " + ", ".join(missing))

    safe_text = text.replace("\n", " ").strip()
    out_dir = APP_DIR / "tts-cache"
    out_dir.mkdir(parents=True, exist_ok=True)
    media_path = out_dir / f"iris-piper-{uuid.uuid4().hex}.wav"
    speaker = max(0, int(cfg.piper_speaker))
    volume = max(0, min(200, int(cfg.tts_volume)))
    cache_key = piper_key(safe_text, model, config, speaker, volume)
    cached = _PIPER_AUDIO_CACHE.get(cache_key)
    cmd = [
        str(Path(sys.executable).with_name("python.exe")), "-m", "piper",
        "-m", str(model),
        "-c", str(config),
        "-f", str(media_path),
        "-s", str(speaker),
        "--volume", f"{volume / 100:.2f}",
    ]
    kwargs = {"stdout": subprocess.PIPE, "stderr": subprocess.PIPE, "text": True, "encoding": "utf-8"}
    if hasattr(subprocess, "CREATE_NO_WINDOW"):
        kwargs["creationflags"] = subprocess.CREATE_NO_WINDOW
    try:
        if cached is None:
            result = subprocess.run(cmd, input=safe_text + "\n", timeout=120, **kwargs)
            if result.returncode != 0:
                stderr = (result.stderr or "").strip()[-800:]
                raise RuntimeError(f"Piper exited with {result.returncode}: {stderr}")
        else:
            media_path.write_bytes(cached)
        _play_media_file_sync(media_path, start_generation)
        if cached is None and not _TTS_STOP.is_set() and (start_generation < 0 or _TTS_INTERRUPT_GENERATION == start_generation):
            # Cache failure must not trigger fallback after successful playback.
            try:
                if media_path.stat().st_size <= _PIPER_AUDIO_CACHE.max_bytes:
                    _PIPER_AUDIO_CACHE.put(cache_key, media_path.read_bytes())
                    if _TTS_STOP.is_set():
                        _PIPER_AUDIO_CACHE.clear()
            except OSError:
                log("Piper audio played; optional memory-cache update skipped.")
    finally:
        try:
            media_path.unlink(missing_ok=True)
        except Exception:
            pass


def speak(text: str, cfg: Config, on_finished: Optional[Callable[[], None]] = None,
          on_error: Optional[Callable[[str], None]] = None) -> None:
    """Speak in a daemon thread and call on_finished after audio playback ends."""

    provider = (cfg.tts_provider or "sapi").strip().lower().replace("-", "_")
    if not cfg.tts_enabled or provider in {"", "none", "off", "disabled"}:
        if on_finished is not None:
            on_finished()
        return

    def _try_provider(name: str, clean_text: str, start_generation: int) -> None:
        provider_name = (name or "sapi").strip().lower().replace("-", "_")
        if provider_name == "edge":
            _speak_edge_sync(clean_text, cfg, start_generation)
        elif provider_name == "piper":
            _speak_piper_sync(clean_text, cfg, start_generation)
        elif provider_name in {"sapi", "windows", "powershell"}:
            _speak_sapi_sync(clean_text, cfg, start_generation)
        else:
            raise RuntimeError(f"unknown TTS provider {name!r}")

    def _run() -> None:
        global _TTS_INTERRUPT_GENERATION
        # Capture the generation at the start of this speak request
        start_generation = _TTS_INTERRUPT_GENERATION
        try:
            clean_text = text.strip()
            if not clean_text:
                return
            tried: list[str] = []
            providers = [provider]
            fallback = (cfg.tts_fallback_provider or "").strip().lower().replace("-", "_")
            if fallback and fallback not in providers and fallback not in {"none", "off", "disabled"}:
                providers.append(fallback)
            for candidate in providers:
                if _TTS_STOP.is_set() or _TTS_INTERRUPT_GENERATION != start_generation:
                    return
                try:
                    tried.append(candidate)
                    _try_provider(candidate, clean_text, start_generation)
                    if candidate != provider:
                        log(f"TTS succeeded with fallback provider {candidate!r}.")
                    return
                except Exception as exc:
                    log(f"TTS provider {candidate!r} failed: {exc}")
            message = f"TTS error: all providers failed ({', '.join(tried)})."
            log(message)
            if on_error is not None:
                on_error(message)
        finally:
            if on_finished is not None:
                try:
                    on_finished()
                except Exception as exc:
                    log(f"TTS finish callback error: {exc}")

    def _serial_run():
        with _TTS_LOCK:
            _run()
    threading.Thread(target=_serial_run, daemon=True).start()


class LegacyIrisVoiceGUI:
    """Clean, minimal JARVIS-style GUI for Iris voice interface."""
    
    def __init__(self, cfg):
        self.cfg = cfg
        self.root = None
        self.canvas = None
        self.transcript_label = None
        self.status_label = None
        self.waveform_bars = []
        
        # Animation state
        self.speaking = False
        self.listening = False
        
        # Colors - clean, professional palette
        self.primary_color = "#00d4ff"      # Bright cyan
        self.secondary_color = "#00ff88"    # Mint green
        self.accent_color = "#ffaa00"       # Warm amber
        self.bg_color = "#0a0e14"           # Dark navy
        self.text_color = "#e8f4fd"         # Off-white
        self.dim_color = "#3a4a5c"          # Muted blue-gray
        
        import random
        import math
        import time
        self._random = random
        self._ui_queue = queue.SimpleQueue()
        self._closed = False
        self.audio_level = lambda: 0.0
        self._math = math
        self._time = time
        
        self.tk = __import__("tkinter")
        self.setup_gui()

    def setup_gui(self):
        """Create the clean, minimal JARVIS-style GUI."""
        self.root = self.tk.Tk()
        self.root.title("Iris Voice Interface")
        self.root.attributes("-fullscreen", self.cfg.gui_fullscreen)
        self.root.configure(bg=self.bg_color)
        self.root.bind("<Escape>", self.exit_fullscreen)
        self.root.bind("<q>", self.exit_fullscreen)
        
        # Main canvas
        self.canvas = self.tk.Canvas(
            self.root,
            bg=self.bg_color,
            highlightthickness=0
        )
        self.canvas.pack(fill="both", expand=True)
        
        # Get screen dimensions
        self.root.update_idletasks()
        self.w = self.root.winfo_screenwidth()
        self.h = self.root.winfo_screenheight()
        self.cx = self.w // 2
        self.cy = self.h // 2
        
        # Create visual elements
        self._create_orb()
        self._create_waveform()
        self._create_text()
        
        # Start hidden
        self.root.withdraw()
        
        controls = self.tk.Frame(self.root, bg=self.bg_color)
        controls.place(relx=0.5, rely=0.04, anchor="n")
        self.toggle_button = self.tk.Button(controls, text="Ακρόαση · Ctrl+Alt+Space", font=("Segoe UI", 11))
        self.toggle_button.pack(side="left", padx=8)
        self.copy_button = self.tk.Button(controls, text="Αντιγραφή", font=("Segoe UI", 11))
        self.copy_button.pack(side="left", padx=8)
        self.paste_button = self.tk.Button(controls, text="Επικόλληση στο Pi", font=("Segoe UI", 11))
        self.paste_button.pack(side="left", padx=8)
        self.auto_paste = self.tk.BooleanVar(value=self.cfg.auto_paste)
        self.tk.Checkbutton(controls, text="Αυτόματη επικόλληση", variable=self.auto_paste,
            command=lambda: setattr(self.cfg, "auto_paste", self.auto_paste.get()),
            bg=self.bg_color, fg=self.text_color, selectcolor=self.bg_color).pack(side="left", padx=8)
        profiles = self.tk.Frame(self.root, bg=self.bg_color)
        profiles.place(relx=0.5, rely=0.095, anchor="n")
        self.mode = self.tk.StringVar(value="accurate")
        self.mode_buttons = []
        for label, value in [("Ακριβής υπαγόρευση", "accurate"), ("Γρήγορες εντολές · δοκιμή", "fast")]:
            button = self.tk.Radiobutton(profiles, text=label, value=value, variable=self.mode,
                bg=self.bg_color, fg=self.text_color, selectcolor=self.bg_color)
            button.pack(side="left", padx=6)
            self.mode_buttons.append(button)
        self.correct_button = self.tk.Button(profiles, text="Διόρθωση")
        self.correct_button.pack(side="left", padx=6)
        self.cancel_button = self.tk.Button(profiles, text="Ακύρωση φράσεων")
        self.cancel_button.pack(side="left", padx=6)
        self.corpus_button = self.tk.Button(profiles, text="Δείγματα φωνής", state="disabled")
        self.corpus_button.pack(side="left", padx=6)
        self.metrics = self.tk.StringVar(value="Χρόνοι: αναμονή για την πρώτη φράση")
        self.tk.Label(self.root, textvariable=self.metrics, bg=self.bg_color, fg=self.accent_color,
                      font=("Segoe UI", 10)).place(relx=0.5, rely=0.23, anchor="n")
        mode = "AI συνομιλίας ενεργό" if self.cfg.ai_enabled else "AI συνομιλίας ανενεργό · υπαγόρευση στο Pi"
        microphone = self.cfg.input_device if self.cfg.input_device is not None else "προεπιλεγμένο Windows"
        self.tk.Label(self.root, text=f"Ελληνικά · Τοπική αναγνώριση · {mode}\nΜικρόφωνο: {microphone}",
            bg=self.bg_color, fg=self.text_color, font=("Segoe UI", 10)).place(relx=0.5, rely=0.16, anchor="n")
        self._animation_loop()
        self._drain_ui()

    def _create_orb(self):
        """Create the central status orb - single clean circle with pulse."""
        # Outer glow ring
        self.orb_glow = self.canvas.create_oval(
            self.cx - 100, self.cy - 100,
            self.cx + 100, self.cy + 100,
            outline=self.primary_color, width=1, fill=""
        )
        
        # Main orb
        self.orb_main = self.canvas.create_oval(
            self.cx - 60, self.cy - 60,
            self.cx + 60, self.cy + 60,
            outline=self.primary_color, width=2, fill=""
        )
        
        # Inner dot
        self.orb_core = self.canvas.create_oval(
            self.cx - 12, self.cy - 12,
            self.cx + 12, self.cy + 12,
            fill=self.primary_color, outline=""
        )

    def _create_waveform(self):
        """Create minimal waveform bars at bottom."""
        self.waveform_bars = []
        bar_count = 24
        bar_width = 8
        gap = 4
        total_width = bar_count * (bar_width + gap)
        start_x = (self.w - total_width) // 2
        base_y = self.h - 100
        
        for i in range(bar_count):
            x = start_x + i * (bar_width + gap)
            bar = self.canvas.create_rectangle(
                x, base_y,
                x + bar_width, base_y,
                fill=self.primary_color, outline=""
            )
            self.waveform_bars.append({
                'id': bar,
                'x': x,
                'base_y': base_y,
                'width': bar_width,
                'height': 0
            })

    def _create_text(self):
        """Create status and transcript text."""
        # Status text
        self.status_label = self.canvas.create_text(
            self.cx, self.cy + 160,
            text="ΙΡΙΣ — ΕΤΟΙΜΗ",
            font=("Segoe UI", 20, "normal"),
            fill=self.text_color,
            anchor="center"
        )
        
        # Transcript
        self.transcript_label = self.canvas.create_text(
            self.cx, self.cy + 210,
            text="",
            font=("Segoe UI", 14),
            fill=self.dim_color,
            anchor="center",
            width=self.w - 120
        )

    def _animation_loop(self):
        """Main animation loop - 60 FPS."""
        if not self._closed:
            self._animate()
            self.root.after(33, self._animation_loop)

    def _animate(self):
        """Animate all elements."""
        t = self._time.time()
        m = self._math
        
        # Orb pulse - subtle breathing
        pulse = (m.sin(t * 2) + 1) / 2 * 0.15 + 0.85  # 0.85-1.0
        breath = (m.sin(t * 1.2) + 1) / 2 * 0.1 + 0.95  # 0.95-1.05
        
        # Orb breathing
        r_glow = int(100 * pulse)
        r_main = int(60 * breath)
        r_core = 12
        
        self.canvas.coords(
            self.orb_glow,
            self.cx - r_glow, self.cy - r_glow,
            self.cx + r_glow, self.cy + r_glow
        )
        self.canvas.coords(
            self.orb_main,
            self.cx - r_main, self.cy - r_main,
            self.cx + r_main, self.cy + r_main
        )
        
        # Color shift when speaking
        if self.speaking:
            color = self.accent_color
            glow_color = self.accent_color
        elif self.listening:
            color = self.primary_color
            glow_color = self.primary_color
        else:
            color = self.dim_color
            glow_color = self.dim_color
            
        self.canvas.itemconfig(self.orb_main, outline=color, width=2)
        self.canvas.itemconfig(self.orb_glow, outline=glow_color, width=1)
        self.canvas.itemconfig(self.orb_core, fill=color)
        
        # Waveform bars
        if self.speaking or self.listening:
            for i, bar in enumerate(self.waveform_bars):
                freq = m.sin(t * 8 + i * 0.4) * 0.5 + 0.5
                if self.speaking:
                    h = int(40 * freq)  # TTS activity indicator, not a measured output waveform.
                else:
                    h = int(55 * min(1.0, self.audio_level() * 15) * (0.5 + 0.5 * freq))
                
                self.canvas.coords(
                    bar['id'],
                    bar['x'], bar['base_y'],
                    bar['x'] + bar['width'], bar['base_y'] - h
                )
                # Smooth color transition
                if h > 35:
                    c = self.accent_color
                elif h > 20:
                    c = self.secondary_color
                else:
                    c = self.primary_color
                self.canvas.itemconfig(bar['id'], fill=c)
        else:
            # Idle - very subtle
            for bar in self.waveform_bars:
                h = int(6 + m.sin(self._time.time() * 1.5 + bar['x'] * 0.08) * 4)
                self.canvas.coords(
                    bar['id'],
                    bar['x'], bar['base_y'],
                    bar['x'] + bar['width'], bar['base_y'] - h
                )
                self.canvas.itemconfig(bar['id'], fill=self.dim_color)

    def exit_fullscreen(self, event=None):
        self.root.attributes("-fullscreen", False)
        self.root.state("zoomed")

    def show(self):
        if self.root:
            self.root.deiconify()
            self.root.attributes("-topmost", False)

    def hide(self):
        if self.root:
            self.root.withdraw()
            self.listening = False

    def update_text(self, text: str):
        if self.transcript_label:
            self.canvas.itemconfig(self.transcript_label, text=text, fill=self.text_color)

    def start_animation(self):
        self.speaking = True
        self.listening = False

    def stop_animation(self):
        self.speaking = False
        self.listening = True

    def set_status(self, status: str):
        if self.status_label:
            self.canvas.itemconfig(self.status_label, text=status)

    def cleanup(self):
        self._closed = True
        if self.root:
            self.root.destroy()

    def _post(self, callback, *args):
        if not self._closed:
            self._ui_queue.put((callback, args))

    def _drain_ui(self):
        if self._closed:
            return
        for _ in range(64):
            try:
                callback, args = self._ui_queue.get_nowait()
            except queue.Empty:
                break
            try:
                callback(*args)
            except Exception as exc:
                log(f"UI callback failed: {exc}")
            if self._closed:
                return
        if not self._closed:
            self.root.after(30, self._drain_ui)

    # Worker threads never call Tk, including root.after().
    def thread_safe_show(self):
        self._post(self.show)

    def thread_safe_hide(self):
        self._post(self.hide)

    def thread_safe_update_text(self, text: str):
        self._post(self.update_text, text)

    def thread_safe_start_animation(self):
        self._post(self.start_animation)

    def thread_safe_stop_animation(self):
        self._post(self.stop_animation)

    def thread_safe_set_status(self, status: str):
        self._post(self.set_status, status)

    def thread_safe_set_metrics(self, metrics: dict, queued_at: float):
        def applied():
            # Earlier transcript updates in the same FIFO have reached Tk by now.
            metrics["segment_to_ui_s"] = round(max(0.0, time.perf_counter() - queued_at), 3)
            self.metrics.set(
                f"Παύση ήχου {metrics['endpoint_audio_s']:.2f}s · Ουρά {metrics['queue_s']:.2f}s · "
                f"ASR {metrics['asr_s']:.2f}s · Δρομολόγηση {metrics['routing_s']:.3f}s · "
                f"Τμήμα→UI {metrics['segment_to_ui_s']:.2f}s")
            log("TimingUI " + json.dumps(metrics))
        self._post(applied)

from iris_command_center import CommandCenterMixin


class IrisVoiceGUI(CommandCenterMixin, LegacyIrisVoiceGUI):
    """Command Center with the existing worker-safe GUI lifecycle."""

    def show_commands(self):
        """Ensure command center view is visible (no-op since HQ removed)."""
        if hasattr(self, 'body'):
            self.body.grid()


class IrisVoiceBridge:
    _recovery_token = 0  # Class default keeps lightweight test doubles working.

    def __init__(self, cfg: Config):
        self.cfg = cfg
        self._stop_event = threading.Event()
        self._ready = threading.Event()
        self._engine_lock = threading.RLock()
        self._route_lock = threading.Lock()
        self._voice_test = False
        self._reminders = ReminderStore(APP_DIR)
        self._switch_lock = threading.Lock()
        self._generation = 0
        self._mode = {"meta": "meta", "whisper": "accurate"}.get(cfg.stt_engine, "fast")
        self._model = None
        self._fast = None
        self._load_error = ""
        self._last_raw_text = ""
        self._last_metrics = {}
        self._corpus = None
        self._corpus_active = False
        self._last_text = ""
        self._tts_speaking = threading.Event()
        self._tts_lock = threading.Lock()
        self._pending_tts = 0
        self.gui = IrisVoiceGUI(cfg)
        self.segmenter = StreamingSegmenter(cfg, self.enqueue_utterance)
        self.segmenter.input_suppressed = self._tts_speaking.is_set
        self.segmenter.on_error = self.gui.thread_safe_set_status
        self.gui.audio_level = lambda: self.segmenter.level
        self.gui.toggle_button.configure(command=self.on_hotkey)
        self.gui.voice_test_button.configure(command=self.toggle_voice_test)
        self.gui.copy_button.configure(command=self.copy_last_text)
        self.gui.paste_button.configure(command=lambda: self.paste_to_active_window(self._last_text))
        self.gui.correct_button.configure(command=self.correct_last_text)
        self.gui.draft_button.configure(command=self.use_typed_text)
        self.gui.cancel_button.configure(command=self.cancel_pending)
        self.gui.corpus_button.configure(command=self.open_corpus, state="normal")
        for button, mode in zip(self.gui.mode_buttons, ["accurate", "fast"]):
            button.configure(command=lambda value=mode: self.request_mode(value))
        self.gui.root.protocol("WM_DELETE_WINDOW", self.close)
        self._model: Optional[object] = None
        self._utterance_queue: queue.Queue[QueuedUtterance] = queue.Queue(maxsize=8)
        self._wake_gating_enabled = bool(cfg.wake_toggle_enabled or cfg.always_on_wake_word)
        self._voice_active = bool(cfg.voice_active_on_launch) if self._wake_gating_enabled else True
        self._always_on = bool(cfg.always_on_wake_word)
        self.ai_layer = IrisAILayer(cfg) if cfg.ai_enabled else None
        self._sr_recognizer = sr.Recognizer() if sr is not None else None
        if self._sr_recognizer is not None:
            self._sr_recognizer.operation_timeout = 20
        self._last_voice_activity_at = time.monotonic()
        self._last_toggle = 0.0
        self._recovery_token = 0
        self._worker = threading.Thread(target=self._transcription_worker, daemon=True)
        self._worker.start()
        self._auto_off_worker = threading.Thread(target=self._auto_off_loop, daemon=True)
        self._auto_off_worker.start()
        self._porcupine: Optional[object] = None
        self._porcupine_thread: Optional[threading.Thread] = None
        self._porcupine_stop_event = threading.Event()
        if self.cfg.porcupine_enabled:
            self._init_porcupine()

    def _init_porcupine(self) -> None:
        """Best-effort Porcupine setup without breaking the main voice bridge.

        The previous Porcupine experiment left config enabled but did not include
        a complete audio processing loop or Picovoice access-key handling. Keep it
        non-fatal so Iris can still speak/listen through Whisper wake phrases.
        """

        if pvporcupine is None:
            log("Porcupine disabled: pvporcupine is not installed in this venv; using Whisper wake phrases.")
            return
        env_name = (self.cfg.porcupine_access_key_env or "PICOVOICE_ACCESS_KEY").strip()
        access_key = (os.environ.get(env_name, "") if env_name else "") or (self.cfg.porcupine_access_key or "")
        if not access_key.strip():
            log("Porcupine disabled: missing Picovoice access key; using Whisper wake phrases.")
            return
        keyword_path = Path(self.cfg.porcupine_keyword_path).expanduser() if self.cfg.porcupine_keyword_path else None
        if keyword_path is not None and not keyword_path.exists():
            log(f"Porcupine disabled: keyword file not found: {keyword_path}; using Whisper wake phrases.")
            return
        log("Porcupine dependency is available, but the dedicated Porcupine audio loop is not active; using Whisper wake phrases.")

    def load_model(self):
        if not _FASTER_WHISPER_AVAILABLE:
            raise RuntimeError("faster-whisper is unavailable; launch with the workspace Python runtime.")
        if self._model is None:
            log(
                f"Loading Whisper model '{self.cfg.model}' "
                f"device={self.cfg.device} compute_type={self.cfg.compute_type}."
            )
            self._model = WhisperModel(self.cfg.model, device=self.cfg.device,
                compute_type=self.cfg.compute_type, cpu_threads=self.cfg.cpu_threads,
                download_root=str(CACHE_DIR / "models"))
            log("Model ready.")
        return self._model

    def use_typed_text(self) -> None:
        text = self.gui.draft.get().strip()
        if not text:
            return
        if len(text) > 12000:
            self.gui.set_status("Το κείμενο πρέπει να είναι έως 12.000 χαρακτήρες.")
            return
        self._last_text = text
        self.gui.update_text(text)
        self.gui.set_status("Έτοιμο για αντιγραφή ή επικόλληση · δεν εκτελέστηκε εντολή.")
        self.gui.draft.delete(0, "end")

    def toggle_voice_test(self) -> None:
        # Do not block Tk on a live route (which may be awaiting AI/paste).
        if not self._route_lock.acquire(blocking=False):
            self.gui.set_status('Η προηγούμενη φράση εκτελείται ακόμη. Δοκίμασε ξανά σε λίγο.')
            return
        try:
            if self._pending_tts or self._mode != 'meta':
                self.gui.set_status('Η δοκιμή απαιτεί το τοπικό Meta και ολοκλήρωση της εκφώνησης.')
                return
            self.segmenter.discard_capture()
            self._invalidate_utterances()
            self._voice_test = not self._voice_test
            self.gui.voice_test_button.configure(text='Δοκιμή φωνής: ' + ('ON' if self._voice_test else 'OFF'))
            self.gui.set_status('Δοκιμή: μόνο αναγνώριση και πρόβλεψη.' if self._voice_test else 'Κανονική λειτουργία φωνής.')
        finally:
            self._route_lock.release()

    def _invalidate_utterances(self):
        self._generation += 1
        while True:
            try:
                self._utterance_queue.get_nowait()
            except queue.Empty:
                break

    def cancel_pending(self) -> None:
        self._invalidate_utterances()
        self.gui.thread_safe_set_status("Οι εκκρεμείς φράσεις ακυρώθηκαν. Τυχόν αναγνώριση σε εξέλιξη θα αγνοηθεί.")

    def correct_last_text(self) -> None:
        from tkinter import simpledialog, messagebox
        source = self._last_raw_text
        if not source:
            self.gui.thread_safe_set_status("Δεν υπάρχει ακόμη μεταγραφή για διόρθωση.")
            return
        corrected = simpledialog.askstring("Ίρις — διόρθωση", "Τι είπες πραγματικά; Δεν θα εκτελεστεί εντολή.",
                                           initialvalue=source, parent=self.gui.root)
        if corrected is None or not corrected.strip():
            return
        corrected = corrected.strip()
        if messagebox.askyesno("Ίρις — προσωπικό λεξιλόγιο",
                "Να θυμάμαι αυτήν την ακριβή πλήρη φράση; Δεν θα αντικαθιστώ λέξεις μέσα σε άλλες προτάσεις.",
                parent=self.gui.root):
            try:
                remember_correction(source, corrected)
            except (ValueError, OSError) as exc:
                self.gui.thread_safe_set_status(f"Δεν αποθηκεύτηκε η διόρθωση: {exc}")
                return
        self._last_text = corrected
        self.gui.thread_safe_update_text(corrected)
        self.gui.thread_safe_set_status("Διορθωμένο κείμενο για αντιγραφή. Δεν εκτελέστηκε καμία εντολή.")

    def open_corpus(self) -> None:
        if self._corpus is not None:
            self._corpus.root.lift()
            return
        if self._pending_tts:
            self.gui.thread_safe_set_status("Περίμενε να ολοκληρωθεί η φωνητική απάντηση πριν ανοίξεις τον καταγραφέα.")
            return
        from iris_corpus import CorpusRecorder
        self._corpus_active = True
        try:
            self.segmenter.stop()
            self.cancel_pending()
            self._listening_status()
            self._corpus = CorpusRecorder(self.gui.root, self.cfg, on_close=self._corpus_closed)
        except Exception as exc:
            self._corpus_active = False
            self.gui.thread_safe_set_status(f"Δεν άνοιξε ο οδηγός δειγμάτων: {exc}")

    def _corpus_closed(self) -> None:
        self._corpus = None
        self._corpus_active = False
        if not self._stop_event.is_set():
            self.gui.thread_safe_set_status("Ο οδηγός έκλεισε. Η ακρόαση παραμένει σε παύση.")

    def request_mode(self, mode: str) -> None:
        if self._mode == 'meta':
            return  # Production has one recognizer; legacy profiles are offline fixtures only.
        if self._corpus_active:
            self.gui._post(self.gui.mode.set, self._mode)
            self.gui.thread_safe_set_status("Κλείσε τον οδηγό δειγμάτων πριν αλλάξεις λειτουργία.")
            return
        if mode not in {"accurate", "fast"} or self._stop_event.is_set():
            return
        # Cancel any pending recovery
        self._recovery_token += 1
        if (not self._ready.is_set() and not self._load_error) or not self._switch_lock.acquire(blocking=False):
            self.gui._post(self.gui.mode.set, self._mode)
            self.gui.thread_safe_set_status("Περίμενε να τελειώσει η φόρτωση του μοντέλου.")
            return
        if mode == self._mode and self._ready.is_set():
            self._switch_lock.release()
            return
        self._ready.clear()
        self._load_error = ""
        self.cancel_pending()
        try:
            self.segmenter.stop()
        except Exception as exc:
            self._load_error = f"Δεν άλλαξε η λειτουργία: {exc}. Κλείσε και άνοιξε ξανά την Ίριδα."
            self.gui._post(self.gui.mode.set, self._mode)
            self.gui.thread_safe_set_status(self._load_error)
            self._switch_lock.release()
            return
        self.gui._post(setattr, self.gui, "listening", False)
        self.gui.thread_safe_set_status("Αλλάζω λειτουργία — η ακρόαση μένει σε παύση…")
        threading.Thread(target=self._switch_mode, args=(mode,), daemon=True).start()

    def _switch_mode(self, mode: str) -> None:
        try:
            with self._engine_lock:
                if self._fast is not None:
                    self._fast.close()
                    self._fast = None
                self._model = None
                gc.collect()  # Release the old engine BEFORE loading the other one.
                self._mode = mode
                if self._stop_event.is_set():
                    return
                if mode == "fast":
                    if self.cfg.sample_rate != 16000:
                        raise ValueError("Οι γρήγορες εντολές απαιτούν ήχο 16 kHz.")
                    self._fast = FastRecognizer(self.cfg.cpu_threads)
                elif self.cfg.stt_provider == "whisper":
                    self.load_model()
                if self._stop_event.is_set():
                    if self._fast is not None:
                        self._fast.close()
                    return
                self._load_error = ""
                self._ready.set()
                self.gui._post(self.gui.mode.set, mode)
                label = "Γρήγορες εντολές (δοκιμή)" if mode == "fast" else "Ακριβής υπαγόρευση"
                self.gui.thread_safe_set_status(f"{label} έτοιμη · Ακρόαση σε παύση. Πάτησε Ακρόαση.")
        except Exception as exc:
            self._load_error = f"Η λειτουργία δεν είναι έτοιμη: {exc}. Επίλεξε ξανά λειτουργία."
            self.gui.thread_safe_set_status(self._load_error)
            log(f"Profile switch failed: {exc}")
        finally:
            self._switch_lock.release()

    def _memory_recovery(self, was_listening: bool, my_token: int) -> None:
        """Auto-retry fast mode after memory-guard failure when RAM frees up."""
        # Free the failed engine first: its own RAM would otherwise block recovery.
        with self._engine_lock:
            if my_token == self._recovery_token and not self._ready.is_set() and self._fast is not None:
                self._fast.close()
                self._fast = None
                gc.collect()
        start_time = time.monotonic()
        deadline = start_time + 600  # 10 minutes
        log("Memory recovery thread started — waiting for available RAM")
        
        while not self._stop_event.is_set():
            # Abort conditions
            if my_token != self._recovery_token:
                log("Memory recovery cancelled: token changed")
                return
            if time.monotonic() > deadline:
                log("Memory recovery timeout: 10 minutes elapsed")
                self._load_error = "Η γρήγορη λειτουργία απέτυχε — επίλεξε ξανά λειτουργία."
                self.gui.thread_safe_set_status(self._load_error)
                return
            if self._mode != "fast":
                log("Memory recovery cancelled: mode changed")
                return
            if self._ready.is_set():
                log("Memory recovery cancelled: fast mode already ready")
                return
            
            # Check if enough memory is available
            try:
                avail = available_memory()
                if avail >= 3.5 * 2**30:  # 3.5 GiB threshold
                    log(f"Sufficient RAM available ({avail // 2**30} GiB) — attempting fast mode recovery")
                    # Try to acquire switch lock non-blocking
                    if not self._switch_lock.acquire(blocking=False):
                        if self._stop_event.wait(5):
                            return
                        continue  # Retry next tick
                    
                    # Perform the switch to fast mode
                    try:
                        with self._engine_lock:
                            if self._fast is not None:
                                self._fast.close()
                                self._fast = None
                            self._model = None
                            gc.collect()
                            if self._stop_event.is_set():
                                return
                            if self.cfg.sample_rate != 16000:
                                raise ValueError("Οι γρήγορες εντολές απαιτούν ήχο 16 kHz.")
                            self._fast = FastRecognizer(self.cfg.cpu_threads)
                            if self._stop_event.is_set():
                                if self._fast is not None:
                                    self._fast.close()
                                return
                            self._load_error = ""
                            self._ready.set()
                            self.gui._post(self.gui.mode.set, "fast")
                            log("Fast mode auto-recovered after mem-guard")
                            # Resume listening if it was active before failure
                            if was_listening:
                                self._voice_active = True
                                self._last_voice_activity_at = time.monotonic()
                                self.segmenter.start()
                                self._listening_status()
                            self.gui.thread_safe_set_status("Γρήγορες εντολές (δοκιμή) έτοιμη · Αυτόματη ανάκτηση μετά από έλλειψη μνήμης.")
                            return  # Success
                    except Exception as exc:
                        log(f"Memory recovery attempt failed: {exc}")
                        # Keep retrying until deadline
                    finally:
                        self._switch_lock.release()
            except OSError:
                pass  # Treat as not enough memory
            
            # Wait 5 seconds before next check
            if self._stop_event.wait(5):
                return

    def enqueue_utterance(self, audio: np.ndarray) -> None:
        if self._stop_event.is_set() or not self._ready.is_set() or self._corpus_active:
            return
        if self.cfg.suppress_input_while_speaking and self._tts_speaking.is_set():
            log("Dropped utterance captured while Iris was speaking.")
            return
        if self._voice_active:
            self._last_voice_activity_at = time.monotonic()
        try:
            self._utterance_queue.put_nowait(QueuedUtterance(audio, time.perf_counter(), self._generation,
                getattr(self.segmenter, "last_endpoint_seconds", 0.0)))
            log(f"Queued utterance; pending={self._utterance_queue.qsize()}")
        except queue.Full:
            log("Transcription queue full; latest phrase was not accepted.")
            self.gui.thread_safe_set_status("Η ουρά γέμισε — περίμενε και επανάλαβε την τελευταία φράση.")

    def on_hotkey(self) -> None:
        if self._corpus_active:
            self.gui.thread_safe_set_status("Ο οδηγός δειγμάτων ελέγχει το μικρόφωνο. Πάτησε Εγγραφή εκεί.")
            return
        now = time.monotonic()
        if now - self._last_toggle < 0.6 or self._stop_event.is_set():
            return
        self._last_toggle = now
        if not self._ready.is_set():
            self.gui.thread_safe_set_status(self._load_error or "Το ελληνικό μοντέλο φορτώνει ακόμη…")
            return
        try:
            if self.segmenter.is_listening and self._voice_active:
                # The final captured phrase must still be accepted after Stop.
                self.segmenter.stop()
            else:
                self._voice_active = True
                self._last_voice_activity_at = now
                self.segmenter.start()
            self._listening_status()
        except Exception as exc:
            log(f"Microphone toggle failed: {exc}")
            self.gui.thread_safe_set_status(f"Δεν άνοιξε το μικρόφωνο: {exc}")

    def _transcription_worker(self) -> None:
        while not self._stop_event.is_set():
            try:
                item = self._utterance_queue.get(timeout=0.2)
            except queue.Empty:
                continue
            try:
                if item.generation != self._generation:
                    continue
                pending = self._utterance_queue.qsize()
                waiting = f" · {pending} φράσεις σε αναμονή" if pending else ""
                self.gui.thread_safe_set_status(f"Έλαβα τη φράση — αναγνωρίζω ελληνικά…{waiting}")
                self.transcribe_and_send(item.audio, item.queued_at, item.generation, item.endpoint_seconds)
            except Exception as exc:
                log(f"ERROR: {exc}")
                if item.generation != self._generation or self._stop_event.is_set():
                    continue  # A cancelled old request must not invalidate the new profile.
                if self._mode == "fast":
                    self._ready.clear()
                    self.cancel_pending()
                    was_listening = self.segmenter.is_listening
                    # Detect memory-guard errors
                    is_memory_error = ERR_MEMORY in str(exc) or "mem-guard" in str(exc)
                    if is_memory_error:
                        self._load_error = "Λίγη μνήμη — θα ξαναδοκιμάσω μόλις ελευθερωθεί RAM."
                        self._recovery_token += 1  # Supersede any older recovery thread.
                        threading.Thread(target=self._memory_recovery, args=(was_listening, self._recovery_token), daemon=True).start()
                    else:
                        self._load_error = "Η γρήγορη λειτουργία απέτυχε — επίλεξε ξανά λειτουργία."
                    try:
                        self.segmenter.stop()
                        self.gui._post(setattr, self.gui, "listening", False)
                    except Exception as stop_error:
                        log(f"Microphone shutdown failed: {stop_error}")
                self.gui.thread_safe_set_status(f"Η μεταγραφή απέτυχε: {exc}")
                beep("empty", self.cfg.beep)

    def _auto_off_loop(self) -> None:
        while not self._stop_event.wait(0.5):
            if not self._wake_gating_enabled or not self.cfg.auto_stop_after_silence or self._tts_speaking.is_set():
                continue
            if self._voice_active and time.monotonic() - self._last_voice_activity_at >= self.cfg.auto_stop_silence_seconds:
                self._voice_active = False
                self._listening_status()

    def _listening_status(self) -> None:
        listening = self.segmenter.is_listening
        self.gui._post(setattr, self.gui, "listening", listening)
        remaining = self.segmenter._ignore_audio_until - time.monotonic()
        if listening and remaining > 0:
            self.gui.thread_safe_set_status("Προετοιμάζω το μικρόφωνο — περίμενε λίγο…")
            self.gui._post(self.gui.root.after, max(1, math.ceil(remaining * 1000)), self._listening_status)
            return
        status = "Σε ακούω — μίλα ελληνικά." if self._voice_active else "Πες «Ίρις» ή πάτησε Ctrl+Alt+Space."
        if self._mode == "fast" and self._voice_active and not self.cfg.fast_dictation:
            status = "Γρήγορες εντολές: με ακούς, ώρα, άνοιγμα επιτρεπόμενης εφαρμογής."
        self.gui.thread_safe_set_status(status if listening else "Ακρόαση σε παύση · Ctrl+Alt+Space")

    def copy_last_text(self) -> None:
        if self._last_text:
            pyperclip.copy(self._last_text)
            self.gui.thread_safe_set_status("Το κείμενο αντιγράφηκε.")

    def close(self) -> None:
        self._stop_event.set()
        _TTS_STOP.set()
        _PIPER_AUDIO_CACHE.clear()
        if getattr(self, '_daily_timers', None) is not None:
            self._daily_timers.clear()
        if self._corpus is not None:
            self._corpus.close()
        self.segmenter.stop()
        if self._fast is not None:
            self._fast.close()
        sd.stop()
        self.gui.cleanup()

    def _speak_response(self, text: str) -> None:
        if self._stop_event.is_set() or self._corpus_active:
            return
        self.gui.thread_safe_update_text(f"{self._last_text}\n\nΊρις: {text}")
        if self.cfg.tts_enabled:
            with self._tts_lock:
                self._pending_tts += 1
                if self.cfg.suppress_input_while_speaking:
                    self._tts_speaking.set()
            self.segmenter.mute_for(0.1, "voice reply")
            self.gui.thread_safe_start_animation()
            self.gui.thread_safe_set_status("Φωνητική απάντηση…")
            failed = []
            def _failed(message):
                failed.append(message)
            def _finished():
                with self._tts_lock:
                    self._pending_tts -= 1
                    if self._pending_tts:
                        return
                    self._tts_speaking.clear()
                self.segmenter.mute_for(self.cfg.tts_post_speech_mute_seconds, "echo guard")
                self._last_voice_activity_at = time.monotonic()
                self.gui.thread_safe_stop_animation()
                if failed:
                    self.gui.thread_safe_set_status("Δεν αναπαράχθηκε η φωνή. Η απάντηση εμφανίζεται στην οθόνη.")
                else:
                    self._listening_status()
            try:
                speak(text, self.cfg, on_finished=_finished, on_error=_failed)
            except Exception:
                _failed("TTS startup failed")
                _finished()
                raise

    def stop_speaking(self) -> None:
        """Interrupt any ongoing TTS playback and clear pending speech."""
        global _TTS_INTERRUPT_GENERATION
        with _TTS_INTERRUPT_LOCK:
            _TTS_INTERRUPT_GENERATION += 1
        # Stop any currently playing audio
        sd.stop()
        # Clear the TTS state so Iris returns to listening
        with self._tts_lock:
            self._pending_tts = 0
            self._tts_speaking.clear()
        # Update UI to show we're back to listening
        self.gui.thread_safe_stop_animation()
        self._listening_status()

    def _parse_intent(self, text: str) -> Optional[tuple[str, str | Reminder]]:
        key = canonical_greek(text)
        if key in {"μεακουσ", "μακουσ", "δοκιμηφωνησ", "μεακουστωρα", "μπορεισναμεακουσεισ"}:
            return "speak", "Σε ακούω, χρήστη."
        if key in {"τιωραειναι", "πεσμουτηνωρα", "μπορεισναμουπειστηνωρα", "τιωραειναιτωρα"}:
            return "speak", time.strftime("Η ώρα είναι %H:%M.")
        if key in {'τιμεραειναι', 'τιημεραειναι', 'τιημερομηνιαεχουμε', 'ποιαειναιησημερινηημερομηνια'}:
            day = ('Δευτέρα', 'Τρίτη', 'Τετάρτη', 'Πέμπτη', 'Παρασκευή', 'Σάββατο', 'Κυριακή')[time.localtime().tm_wday]
            return 'speak', time.strftime(f'Σήμερα είναι {day}, %d/%m/%Y.')
        if key in {'βοηθεια', 'τιμπορεισνακανεισ', 'ποιεσεντολεσξερεισ'}:
            return 'speak', 'Ανοίγω σημειωματάριο, αριθμομηχανή, αρχεία, Google, YouTube, Gmail και GitHub. Βάζω χρονόμετρα όσο είμαι ανοιχτή, κρατώ τοπικές σημειώσεις, κάνω βασικές πράξεις και μετατροπές μονάδων. Μπορείς να πεις δυνάμωσε την ένταση, τι ώρα είναι ή τι μέρα είναι. Η υπαγόρευση στο terminal δεν πατάει Enter.'
        # Literal dictation remains literal, including negations and filenames.
        literal = re.match(r"^\s*(\w+)[\s,:]+(.+?)\s*$", text, re.DOTALL)
        if literal and _accentless_lower(literal[1]) in {"πληκτρολογησε", "υπαγορευσε", "type", "τρεξε", "εκτελεσε", "run"}:
            return "terminal", literal[2]
        symbolic = leading_symbols(text)
        if symbolic:
            return "terminal", symbolic
        book = getattr(self, '_daily_timers', None)
        spoken = ' '.join(canonical_greek_tokens(text))
        if book is not None and book.items and re.search(r'(?:ποσ\w*|how)\b.*(?:μεν\w*|μειν\w*|εμειν\w*|απομεν\w*|left|remaining)', spoken) \
                and (len(spoken.split()) <= 4 or re.search(r'(?:χρον|ωρ|λεπτ|time|timer|ταιμερ)', spoken)):
            return 'timer_status', ''  # short "πόσο (έχει) μείνει;" or one about time, not "πόσα μήλα έμειναν..."
        daily = parse_daily(text)
        if daily is not None:
            return daily
        tokens = canonical_greek_tokens(text)
        if any(word in {"μη", "μην", "δεν", "οχι"} for word in tokens):
            return None
        normalized = " ".join(tokens)
        request = re.fullmatch(
            r"(?:παρακαλω )?(?:ανοιξε(?: μου)?|ανοιγεισ(?: μου)?|(?:μπορεισ|θελω|θα ηθελα) να (?:μου )?ανοιξεισ|"
            r"βαλε(?: μου)?|δειξε μου|φερε(?: μου)?|πηγαινε|ξεκινα|open|start) "
            r"(?:το |τον |την |τη |τα |στο |στον |στην |στη )?(.+?)(?: παρακαλω)?", normalized)
        if request:
            aliases = {" ".join(canonical_greek_tokens(k)): v for k, v in GREEK_APP_MAP.items()}
            app = aliases.get(request[1])
            if app in {"notepad", "calc", "explorer"}:
                return "windows", app
            web_aliases = {' '.join(canonical_greek_tokens(k)): v for k, v in WEB_ALIASES.items()}
            page = web_aliases.get(request[1])
            if page in WEB_PAGES:
                return 'web', page
            return None
        return None

    def _run_windows_action(self, command: str) -> None:
        # No shell, arbitrary arguments, paths, deletions or process killing.
        name = command.strip().lower().removeprefix("start ")
        system = Path(os.environ.get("SystemRoot", "C:/Windows"))
        applications = {"notepad": system / "System32/notepad.exe",
                        "calc": system / "System32/calc.exe",
                        "explorer": system / "explorer.exe"}
        executable = applications.get(name)
        if executable is None:
            self.gui.thread_safe_set_status("Η εντολή δεν ανήκει στις επιτρεπόμενες εφαρμογές.")
            return
        generation = self._generation
        def open_allowed_application():
            if self._stop_event.is_set() or generation != self._generation or self._corpus_active:
                return
            try:
                subprocess.Popen([str(executable)], shell=False)
                self.gui.set_status(f"Άνοιξε η εφαρμογή {name}.")
            except OSError as exc:
                self.gui.set_status(f"Δεν άνοιξε η εφαρμογή: {exc}")
        self.gui._post(open_allowed_application)

    def _poll_reminders(self):
        if self._stop_event.is_set():
            return
        try:
            for key, reminder in self._reminders.due(time.time()):
                self.gui.show_commands()
                self.gui.update_text(f'Υπενθύμιση #{key} · {reminder}')
                self.gui.set_status('Έληξε υπενθύμιση · δες τη ροή κειμένου.')
                self._speak_response('Ξυπνητήρι! Είναι ' + time.strftime('%H:%M') + '.' if reminder.text == 'Ξυπνητήρι' else 'Υπενθύμιση: ' + reminder.text)
                if reminder.text == 'Ξυπνητήρι':
                    self._timer_event('alarm', key)
                self._reminders.acknowledge(key)  # Only after presentation, so restart can retry.
        except (ValueError, OSError, sqlite3.Error) as exc:
            self.gui.set_status(f'Δεν έγινε έλεγχος υπενθυμίσεων: {exc}')
        self.gui.root.after(5000, self._poll_reminders)

    def _timer_event(self, event: str, key, seconds: int | None = None) -> None:
        """Hook for Iris HQ (the IPC bridge replaces it): timer started / done / cancelled."""

    def cancel_timer(self, key: int) -> bool:
        """Cancel one timer (Iris HQ timer bar ✕)."""
        book = getattr(self, '_daily_timers', None)
        if book is None or not book.cancel(key):
            return False
        getattr(self, '_timer_lengths', {}).pop(key, None)
        self._timer_event('cancelled', key)
        return True

    def list_timers(self) -> list[dict]:
        book = getattr(self, '_daily_timers', None)
        lengths = getattr(self, '_timer_lengths', {})
        now = time.time()
        return [{'id': key, 'seconds': lengths.get(key, left), 'endsAt': int((now + left) * 1000)}
                for key, left in (book.remaining() if book else [])]

    def _run_daily_action(self, action: str, value: str | Reminder) -> None:
        if action not in {'reminder', 'timer', 'timer_cancel', 'timer_status', 'note', 'note_show', 'volume'}:
            self.gui.thread_safe_set_status('Άγνωστη τοπική εντολή.')
            return
        generation = self._generation
        def notify_timer(key):
            if self._stop_event.is_set():
                return
            self._timer_event('done', key)
            length = getattr(self, '_timer_lengths', {}).pop(key, None)
            message = f'Το τάιμερ για {fmt_duration(length)} τελείωσε.' if length else f'Το τάιμερ {key} τελείωσε.'
            if self._corpus_active or self._voice_test:
                self.gui.thread_safe_set_status(message + ' Σιωπηλή ειδοποίηση.')
            else:
                self._speak_response(message)
        def run():
            if self._stop_event.is_set() or generation != self._generation or self._corpus_active:
                return
            try:
                if action.startswith('timer'):
                    if getattr(self, '_daily_timers', None) is None:
                        self._daily_timers = TimerBook(self.gui.root, notify_timer)
                    if action == 'timer':
                        key = self._daily_timers.start(int(value))
                        if getattr(self, '_timer_lengths', None) is None:
                            self._timer_lengths = {}
                        self._timer_lengths[key] = int(value)
                        self._timer_event('started', key, int(value))
                        self._speak_response(f'Εντάξει, τάιμερ {fmt_duration(int(value))}.')
                    elif action == 'timer_cancel':
                        count = len(self._daily_timers.items)
                        self._daily_timers.clear()
                        getattr(self, '_timer_lengths', {}).clear()
                        self._timer_event('cancelled', None)
                        self._speak_response('Δεν υπήρχε ενεργό τάιμερ.' if not count else 'Ακύρωσα το τάιμερ.' if count == 1 else f'Ακύρωσα {count} τάιμερ.')
                    else:
                        remaining = self._daily_timers.remaining()
                        self._speak_response('. '.join(f'Μένουν {fmt_duration(seconds)}' for _, seconds in remaining) or 'Δεν υπάρχει ενεργό τάιμερ.')
                elif action == 'reminder':
                    self._reminders.save(value)
                    self.gui.set_status(f'Η υπενθύμιση αποθηκεύτηκε τοπικά: {value}')
                    when = when_text(datetime.fromtimestamp(value.due), datetime.now())
                    self._speak_response(f'Εντάξει, ξυπνητήρι {when}.' if value.text == 'Ξυπνητήρι' else f'Εντάξει, θα σου το θυμίσω {when}.')
                elif action == 'note':
                    NoteStore(APP_DIR).save(value)
                    self._speak_response('Η σημείωση αποθηκεύτηκε τοπικά.')
                elif action == 'note_show':
                    note = NoteStore(APP_DIR).latest()
                    if note is None:
                        self._speak_response('Δεν υπάρχουν αποθηκευμένες σημειώσεις.')
                    else:
                        self._last_text = note
                        self.gui.thread_safe_update_text(note)
                        self.gui.thread_safe_set_status('Τελευταία τοπική σημείωση — δεν στάλθηκε στο Pi ή σε AI.')
                        self._speak_response('Η τελευταία σημείωση: ' + note[:400])
                else:
                    key = {'up': 0xAF, 'down': 0xAE, 'mute': 0xAD}.get(value)
                    if key is None:
                        raise ValueError('Μη έγκυρη εντολή έντασης.')
                    user32 = ctypes.WinDLL('user32', use_last_error=True)
                    try:
                        user32.keybd_event(key, 0, 0, 0)
                    finally:
                        user32.keybd_event(key, 0, 0x0002, 0)
                    self.gui.set_status('Στάλθηκε εντολή ' + ('αύξησης' if value == 'up' else 'μείωσης') + ' έντασης.')
            except (ValueError, OSError, sqlite3.Error) as exc:
                self.gui.thread_safe_set_status(f'Δεν ολοκληρώθηκε η εντολή: {exc}')
        self.gui._post(run)

    def _run_web_action(self, page: str) -> None:
        url = WEB_PAGES.get(page)
        if url is None:
            self.gui.thread_safe_set_status('Η σελίδα δεν ανήκει στις επιτρεπόμενες ιστοσελίδες.')
            return
        generation = self._generation
        def open_allowed_page():
            if self._stop_event.is_set() or generation != self._generation or self._corpus_active:
                return
            try:
                opened = webbrowser.open(url, new=2)
                self.gui.set_status(f'Ζητήθηκε άνοιγμα {page}.' if opened else 'Ο browser δεν δέχτηκε το άνοιγμα.')
            except (OSError, webbrowser.Error) as exc:
                self.gui.set_status(f'Δεν άνοιξε η σελίδα: {exc}')
        self.gui._post(open_allowed_page)

    def _transcribe_whisper(self, audio: np.ndarray) -> tuple[str, str, float]:
        log("Transcribing utterance with Whisper...")
        model = self.load_model()
        segments, info = model.transcribe(
            audio,
            language=self.cfg.language or None,
            vad_filter=self.cfg.vad_filter,
            beam_size=self.cfg.beam_size,
            temperature=0.0,  # No repeated, increasingly random decoding on unclear audio.
            best_of=1,
            word_timestamps=self.cfg.word_timestamps,
            without_timestamps=not self.cfg.word_timestamps,
            condition_on_previous_text=False,
            initial_prompt=self.cfg.initial_prompt or None,
            hotwords=self.cfg.hotwords or None,
        )
        raw_text = "".join(segment.text for segment in segments).strip()
        detected = getattr(info, "language", "?")
        probability = float(getattr(info, "language_probability", 0.0) or 0.0)
        return raw_text, str(detected), probability

    def _transcribe_google(self, audio: np.ndarray) -> str:
        if sr is None or self._sr_recognizer is None:
            raise RuntimeError("SpeechRecognition is not installed")
        log(f"Transcribing utterance with Google STT ({self.cfg.google_language})...")
        clipped = np.clip(audio, -1.0, 1.0)
        pcm16 = (clipped * 32767.0).astype(np.int16)
        audio_data = sr.AudioData(pcm16.tobytes(), int(self.cfg.sample_rate), 2)
        try:
            return str(self._sr_recognizer.recognize_google(audio_data, language=self.cfg.google_language)).strip()
        except sr.UnknownValueError:
            return ""

    def _transcribe_audio(self, audio: np.ndarray) -> tuple[str, str, float]:
        if self._mode in {'fast', 'meta'}:
            if self._fast is None:
                raise RuntimeError("Το γρήγορο μοντέλο δεν έχει φορτωθεί.")
            return self._fast.transcribe(audio), "el", 0.0  # No calibrated confidence is claimed.
        providers = [self.cfg.stt_provider]
        if self.cfg.stt_fallback_provider and self.cfg.stt_fallback_provider not in providers:
            providers.append(self.cfg.stt_fallback_provider)
        error = None
        for provider in providers:
            try:
                if provider == "whisper":
                    result = self._transcribe_whisper(audio)
                elif provider == "google":
                    result = self._transcribe_google(audio), "google", 0.0
                else:
                    raise ValueError(f"Unknown STT provider: {provider}")
                if result[0].strip():
                    return result
            except Exception as exc:
                error = exc
                log(f"STT {provider} failed: {exc}")
        if error is not None:
            raise RuntimeError(f"Αποτυχία αναγνώρισης: {error}") from error
        return "", self.cfg.language or "el", 0.0

    def transcribe_and_send(self, audio: np.ndarray, queued_at=None, generation=None, endpoint_seconds=0.0) -> None:
        audio = np.asarray(audio, dtype=np.float32).reshape(-1)
        generation = self._generation if generation is None else generation
        with self._engine_lock:
            if self._stop_event.is_set() or generation != self._generation:
                return
            started = time.perf_counter()
            queue_seconds = max(0.0, started - queued_at) if queued_at is not None else 0.0
            routed_at = None
            try:
                raw_text, detected, probability = self._transcribe_audio(audio)
                routed_at = time.perf_counter()
                with self._route_lock:
                    if self._stop_event.is_set() or generation != self._generation:
                        return
                    if not self._voice_test:
                        self._last_raw_text = raw_text
                    self._route_transcript(raw_text, detected, probability)
            finally:
                ended = time.perf_counter()
                metrics = {"mode": self._mode, "queue_s": round(queue_seconds, 3),
                    "asr_s": round((routed_at or ended) - started, 3),
                    "routing_s": round(ended - routed_at, 3) if routed_at is not None else 0.0,
                    "endpoint_audio_s": round(endpoint_seconds, 3)}
                log("Timing " + json.dumps(metrics))  # No transcript or audio in timing records.
                if not self._stop_event.is_set() and generation == self._generation:
                    self._last_metrics = metrics
                    self.gui.thread_safe_set_metrics(metrics, queued_at if queued_at is not None else started)

    def _preview_transcript(self, raw_text: str) -> None:
        text = correct_transcription(raw_text).strip()
        reason = transcription_reject_reason(raw_text, text, self.cfg, self._voice_active)
        wake = is_wake_phrase(text, self.cfg.wake_phrases)
        request = wake_residual_text(text, self.cfg.wake_phrases) if wake else text
        if reason:
            prediction = 'Απόρριψη: ' + reason
        elif wake and not request:
            prediction = 'Αφύπνιση'
        elif self._wake_gating_enabled and not self._voice_active and not wake:
            prediction = 'Αναμονή για αφύπνιση'
        else:
            intent = self._parse_intent(request) if self.cfg.intent_parser_enabled else None
            if intent:
                labels = {'note': 'Αποθήκευση σημείωσης', 'note_show': 'Εμφάνιση σημείωσης',
                          'timer': 'Χρονόμετρο (δευτ.)', 'timer_cancel': 'Ακύρωση χρονομέτρων',
                          'timer_status': 'Έλεγχος χρονομέτρων', 'volume': 'Ένταση',
                          'reminder': 'Τοπική υπενθύμιση', 'terminal': 'Υπαγόρευση',
                          'windows': 'Άνοιγμα εφαρμογής', 'web': 'Άνοιγμα σελίδας',
                          'clarify': 'Διευκρίνιση', 'speak': 'Απάντηση'}
                prediction = f'{labels[intent[0]]}: {intent[1]}'.rstrip(': ')
            elif self.cfg.ai_enabled and self.ai_layer is not None:
                prediction = 'Δρομολόγηση σε AI (χωρίς κλήση)'
            else:
                prediction = 'Αυτόματη επικόλληση' if self.cfg.auto_paste else 'Κείμενο για αντιγραφή'
        self.gui.thread_safe_update_text(f'ΔΟΚΙΜΗ · {raw_text}\nΠρόβλεψη: {prediction}\nΔεν εκτελέστηκε ενέργεια.')

    def _route_transcript(self, raw_text: str, detected: str, probability: float) -> None:
        if self._voice_test:
            self._preview_transcript(raw_text)
            return
        # Experimental commands are matched against raw ASR, not learned rewrites.
        text = raw_text.strip() if self._mode == "fast" else correct_transcription(raw_text).strip()
        text = restore_english_terms(text)  # "τέρμαναλ" -> "terminal" (mixed Greek/English speech)
        text = normalize_iris_name(text)  # "Άιρης" -> "Ίρις"
        text = join_spoken_dashes(text)  # "5, παύλα πέντε" -> "5-5"
        if raw_text and text != raw_text:
            log("An explicit user correction was applied.")
        reject_reason = transcription_reject_reason(raw_text, text, self.cfg, self._voice_active)
        if reject_reason:
            log(f"Ignored transcript: {reject_reason}")
            self.gui.thread_safe_set_status("Δεν διέκρινα καθαρή ομιλία — δοκίμασε ξανά.")
            beep("empty", self.cfg.beep)
            return
        log(f"Detected language={detected} language_probability={probability:.2f}")
        self._last_text = text
        self.gui.thread_safe_update_text(text)

        if is_wake_phrase(text, self.cfg.wake_phrases):
            if self._wake_gating_enabled:
                self._voice_active = True
            self._last_voice_activity_at = time.monotonic()
            text = wake_residual_text(text, self.cfg.wake_phrases)
            log("Wake prefix recognized; processing the remaining request.")
            if not text:
                if self.cfg.wake_ack_enabled:
                    self._speak_response(self.cfg.wake_ack_text)
                self._listening_status()
                return
            # Wake + request continues through the SAME intent/AI/delivery path.

        if self._wake_gating_enabled and not self._voice_active:
            log("Ignored while waiting for wake phrase.")
            self._listening_status()
            return

        self._last_voice_activity_at = time.monotonic()

        # Intent Parser - Fast path for common commands (before AI layer)
        if getattr(self.cfg, "intent_parser_enabled", True):
            intent_result = self._parse_intent(text)
            if intent_result is not None:
                action, action_text = intent_result
                log(f"Intent matched: {action}")
                if action == "clarify":
                    log(f"Clarify: {action_text}")
                    self.gui.thread_safe_set_status(action_text)
                    self._speak_response(action_text)
                    return
                if action == "terminal":
                    if self._mode == "fast" and not self.cfg.fast_dictation:
                        self.gui.thread_safe_set_status("Για υπαγόρευση ή εντολές terminal επίλεξε Ακριβής υπαγόρευση.")
                    else:
                        self._deliver_text(action_text)
                    return
                elif action == "windows":
                    self._run_windows_action(action_text)
                    return
                elif action in {'reminder', 'timer', 'timer_cancel', 'timer_status', 'note', 'note_show', 'volume'}:
                    self._run_daily_action(action, action_text)
                    return
                elif action == 'web':
                    self._run_web_action(action_text)
                    return
                elif action == "speak":
                    self._speak_response(action_text)
                    beep("send", self.cfg.beep)
                    return

        if self._mode == "fast" and not self.cfg.fast_dictation:
            self.gui.thread_safe_set_status("Δεν αντιστοιχεί σε μία σαφή γρήγορη εντολή. Επίλεξε Ακριβής υπαγόρευση.")
            return

        if self.cfg.ai_enabled and self.ai_layer is not None:
            result = self.ai_layer.process(text)
            if result is None:
                log("AI failed; retaining transcript without pasting.")
                self._last_text = text
                self.gui.thread_safe_set_status("Το AI δεν απάντησε. Το κείμενο παραμένει διαθέσιμο για αντιγραφή.")
                return

            action = result.get("action", "").strip().lower()
            if action == "terminal":
                terminal_text = result.get("text", "").strip()
                if not terminal_text:
                    log("AI terminal action had empty text; falling back to paste.")
                    self._deliver_text(text)
                else:
                    log("AI terminal text ready for preview/paste.")
                    self._deliver_text(terminal_text)
                return
            if action == "windows":
                command = result.get("command", "").strip()
                if not command:
                    log("AI windows action had empty command; falling back to paste.")
                    self._deliver_text(text)
                    return
                expected = ('windows', command.strip().lower().removeprefix('start '))
                if self._parse_intent(text) != expected:
                    self.gui.thread_safe_set_status('Για άνοιγμα εφαρμογής πες ρητά: άνοιξε το σημειωματάριο, την αριθμομηχανή ή την εξερεύνηση αρχείων.')
                    return
                self._run_windows_action(command)
                return
            if action == "speak":
                speak_text = result.get("text", "").strip()
                if not speak_text:
                    log("AI speak action had empty text; falling back to paste.")
                    self._deliver_text(text)
                    return
                log("Spoken response ready.")
                self._speak_response(speak_text)
                beep("send", self.cfg.beep)
                return

            log(f"AI layer returned unsupported action {action!r}; falling back to paste.")
            self._deliver_text(text)
            return

        if self.cfg.tts_enabled and not self.cfg.ai_enabled and self.cfg.tts_echo_transcription:
            self._speak_response(text)
        self.gui.thread_safe_update_text(text)
        self._deliver_text(text)

    def _deliver_text(self, text: str) -> None:
        if self._stop_event.is_set() or self._corpus_active:
            return
        self._last_text = text
        self.gui.thread_safe_update_text(text)
        log(f"Transcript ready ({len(text)} characters).")
        if self.cfg.auto_paste:
            self.paste_to_active_window(text)
        else:
            self.gui.thread_safe_set_status("Κείμενο έτοιμο · Αντιγραφή ή Επικόλληση στο Pi")
        beep("send", self.cfg.beep)

    def paste_to_active_window(self, text: str) -> None:
        if not text or self._stop_event.is_set():
            return
        if any(c in text for c in "\r\n\x00\x1b") or self.cfg.press_enter:
            self.gui.thread_safe_set_status("Για πολυγραμμικό κείμενο χρησιμοποίησε Αντιγραφή. Αυτόματη εκτέλεση δεν επιτρέπεται.")
            return
        old_clipboard: Optional[str] = None
        if self.cfg.restore_clipboard:
            try:
                old_clipboard = pyperclip.paste()
            except Exception:
                old_clipboard = None

        if self.cfg.focus_window_title.strip():
            focused = focus_window_by_title(self.cfg.focus_window_title)
            log(f"Focus '{self.cfg.focus_window_title}': {focused}")
            if not focused:
                self.gui.thread_safe_set_status("Δεν βρέθηκε μοναδικό παράθυρο τερματικού. Κράτησε ένα Tabby παράθυρο ανοιχτό. Δεν έγινε επικόλληση.")
                return
            time.sleep(self.cfg.paste_delay_ms / 1000.0)
        else:
            self.gui.thread_safe_set_status("Όρισε πρώτα το τερματικό προορισμού στις ρυθμίσεις.")
            return

        pyperclip.copy(text)
        time.sleep(self.cfg.paste_delay_ms / 1000.0)

        # No Esc: Esc aborts Pi. Use only Ctrl+V and optionally Enter.
        if not foreground_window_matches(self.cfg.focus_window_title):
            self.gui.thread_safe_set_status("Η εστίαση άλλαξε. Δεν έγινε επικόλληση.")
            return
        if self.cfg.focus_window_title.strip().casefold() == "tabby":
            send_native_ctrl_v(shift=True)
        else:
            send_native_ctrl_v()
        time.sleep(self.cfg.paste_delay_ms / 1000.0)

        if self.cfg.press_enter:
            send_native_enter()
            log("Pasted and pressed Enter via native key events.")
        else:
            log("Pasted without Enter via native key events.")
            self.gui.thread_safe_set_status("Επικολλήθηκε στο Pi — χωρίς Enter.")

        if self.cfg.restore_clipboard and old_clipboard is not None:
            time.sleep(0.25)
            pyperclip.copy(old_clipboard)

    def run(self) -> None:
        log(f"Iris Voice started; config={CONFIG_PATH}; hotkey={self.cfg.hotkey}")
        self.gui.show()
        self.gui.set_status({'meta': 'Φορτώνω το Meta OmniASR…', 'fast': 'Φορτώνω το ελληνικό Parakeet…'}.get(self._mode, 'Φορτώνω το ελληνικό Whisper…'))
        self.gui.root.after_idle(self._poll_reminders)
        def updates():
            from iris_startup_updates import check
            result = check()
            if not self._stop_event.is_set():
                self.gui._post(self.gui.update_notice.set, result)
        threading.Thread(target=updates, daemon=True).start()
        def prepare():
            with self._switch_lock:
                try:
                    with self._engine_lock:
                        if self._mode == 'meta':
                            if self.cfg.sample_rate != 16000:
                                raise ValueError('Το Meta OmniASR απαιτεί 16 kHz.')
                            self._fast = MetaRecognizer(self.cfg.cpu_threads)
                            if self._stop_event.is_set():
                                self._fast.close()
                                return
                        elif self._mode == 'fast':
                            if self.cfg.sample_rate != 16000:
                                raise ValueError('Οι γρήγορες εντολές απαιτούν ήχο 16 kHz.')
                            self._fast = FastRecognizer(self.cfg.cpu_threads)
                            if self._stop_event.is_set():
                                self._fast.close()
                                return
                        else:
                            self.load_model()
                            if self._stop_event.is_set():
                                return
                        self._ready.set()
                        if (self.cfg.start_listening_on_launch or self._always_on) and not self._corpus_active:
                            self.segmenter.start()
                        self._listening_status()
                except Exception as exc:
                    self._load_error = f'Αποτυχία εκκίνησης αναγνώρισης: {exc}. Δοκίμασε επανεκκίνηση.'
                    log(f"Startup failed: {exc}")
                    self.gui.thread_safe_set_status(self._load_error)
        threading.Thread(target=prepare, daemon=True).start()
        listener = keyboard.GlobalHotKeys({self.cfg.hotkey: self.on_hotkey})
        listener.start()
        try:
            self.gui.root.mainloop()
        finally:
            self._stop_event.set()
            listener.stop()
            self.segmenter.stop()
            if self._fast is not None:
                self._fast.close()


def list_devices() -> None:
    print(sd.query_devices())


def main() -> int:
    global CONFIG_PATH

    parser = argparse.ArgumentParser(description="Greek streaming voice input bridge for Pi/cmuxw")
    parser.add_argument("--devices", action="store_true", help="List audio devices and exit")
    parser.add_argument("--paused", action="store_true", help="Show the app without starting the microphone")
    parser.add_argument("--windowed", action="store_true", help="Open Iris HQ in a normal window")
    parser.add_argument("--config", default=str(CONFIG_PATH), help="Config path (default: config.json beside this script)")
    args = parser.parse_args()

    CONFIG_PATH = Path(args.config).expanduser()

    if args.devices:
        list_devices()
        return 0

    if not acquire_single_instance_lock():
        return 0

    cfg = load_config()
    if args.windowed:
        cfg.gui_fullscreen = False
    if args.paused:
        cfg.start_listening_on_launch = False
        cfg.always_on_wake_word = False
    bridge = IrisVoiceBridge(cfg)
    try:
        bridge.run()
    except KeyboardInterrupt:
        log("Exiting.")
        return 0
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:
        log(f"Startup error: {exc}")
        from tkinter import messagebox
        messagebox.showerror("Ίρις — σφάλμα εκκίνησης", str(exc))
        raise SystemExit(1) from exc
