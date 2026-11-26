#!/usr/bin/env python
"""
JSON-line IPC bridge for Iris Voice Bridge.

Communicates with Electron over stdin/stdout using newline-delimited JSON.
Each line is a complete JSON object with {type, payload}.
"""

from __future__ import annotations

import sys
import json
import threading
import queue
import time
import os
import re
from pathlib import Path
from typing import Any, Callable, Optional

# Ensure we can import from iris-voice directory
APP_DIR = Path(__file__).resolve().parent
if str(APP_DIR) not in sys.path:
    sys.path.insert(0, str(APP_DIR))

# Import after path setup
from iris_voice_toggle import IrisVoiceBridge, Config, load_config, save_config  # type: ignore
import iris_voice_toggle
import sounddevice as sd

# Redirect log output to stderr to avoid interfering with JSON IPC on stdout
original_log = iris_voice_toggle.log
def ipc_log(message: str) -> None:
    timestamp = time.strftime("%Y-%m-%d %H:%M:%S")
    message = re.sub(r"(?i)((?:api[_-]?key|token|secret|Ocp-Apim-Subscription-Key|Sec-MS-GEC)=)[^&\s]+", r"\1[redacted]", str(message))
    line = f"[{timestamp}] {message}"
    try:
        print(line, flush=True, file=sys.stderr)
    except Exception:
        pass
    try:
        iris_voice_toggle.APP_DIR.mkdir(parents=True, exist_ok=True)
        iris_voice_toggle._rotate_log_if_needed()
        with iris_voice_toggle.LOG_PATH.open("a", encoding="utf-8") as f:
            f.write(line + "\n")
    except Exception:
        pass
iris_voice_toggle.log = ipc_log  # type: ignore


_HQ_DECISIONS = {
    "approve": {"εγκρινε", "εγκρινω", "εγκριση", "εγκριθηκε"},
    "reject": {"απορριψε", "απορριπτω", "απορριψη"},
    "changes": {"αλλαγες", "ζητα αλλαγες", "θελει αλλαγες", "χρειαζονται αλλαγες"},
}
_HQ_WAKE = ("ιριδα", "ιρις", "ιρι")
_HQ_OBJECTS = ("το πλανο", "το σχεδιο", "το αιτημα", "πλανο", "σχεδιο", "αιτημα")


def hq_decision(text: str) -> Optional[str]:
    """Map a whole utterance like 'Ίριδα, έγκρινε το πλάνο' to approve/reject/changes."""
    import unicodedata
    norm = unicodedata.normalize("NFD", text.lower())
    norm = "".join(c for c in norm if unicodedata.category(c) != "Mn")
    norm = " ".join(re.sub(r"[^\w\s]", " ", norm).split())
    for wake in _HQ_WAKE:
        if norm.startswith(wake + " "):
            norm = norm[len(wake) + 1:]
            break
    for obj in _HQ_OBJECTS:
        if norm.endswith(" " + obj):
            norm = norm[: -len(obj) - 1]
            break
    for decision, phrases in _HQ_DECISIONS.items():
        if norm in phrases:
            return decision
    return None


class IPCBridge:
    def __init__(self, bridge: IrisVoiceBridge):
        self.bridge = bridge
        self.stdin_queue: queue.Queue[dict] = queue.Queue()
        self.running = True
        self._out_lock = threading.Lock()
        self._original_callbacks = {}
        self._install_callbacks()

    def _list_devices(self) -> list[dict]:
        """Input microphones, one per physical device, for the HQ picker.

        Iris records through DirectSound (it resamples to 16 kHz), else MME. MME cuts names at
        31 characters, so an MME entry whose name starts a DirectSound name is the same mic.
        Virtual entries (Sound Mapper, DirectSound's primary capture driver, localized) are skipped.
        """
        try:
            default_input = sd.query_devices(kind="input")["index"]
        except Exception:  # no Windows default capture device reported: fall back to MME's default
            default_input = next((a["default_input_device"] for a in sd.query_hostapis()
                                  if a["name"] == "MME" and a.get("default_input_device", -1) >= 0), None)
        rows = []
        for idx, dev in enumerate(sd.query_devices()):
            if dev["max_input_channels"] <= 0 or dev["name"] in ("Microsoft Sound Mapper - Input", "Primary Sound Capture Driver"):
                continue
            api = sd.query_hostapis(dev["hostapi"])
            if api["name"] == "Windows DirectSound" and idx == api.get("default_input_device"):
                continue  # DirectSound's "Primary Sound Capture Driver" (its name is localized)
            rows.append((idx, dev["name"], api["name"]))
        chosen: list[dict] = []
        for host_api in ("Windows DirectSound", "MME"):
            for idx, name, host in rows:
                if host != host_api:
                    continue
                same = next((c for c in chosen if c["name"].startswith(name)), None)
                if same is not None:
                    same["default"] = same["default"] or idx == default_input
                    continue
                selector = f"{name}, {host}"
                try:  # must resolve uniquely to this device (sounddevice raises on ambiguous names)
                    resolved = sd.query_devices(selector, "input")
                    if resolved.get("name") != name or sd.query_hostapis(resolved["hostapi"])["name"] != host:
                        continue
                except Exception:
                    continue
                chosen.append({"selector": selector, "name": name, "hostapi": host, "default": idx == default_input})
        chosen.sort(key=lambda c: (not c["default"], c["name"].lower()))
        return chosen

    def _set_input_device(self, value: str | None) -> None:
        """Validate and set input_device config."""
        cfg = self.bridge.cfg
        
        # Empty string or None -> Windows default
        if value == '' or value is None:
            cfg.input_device = None
            save_config(cfg, ['input_device'])
            return
        
        # Validate that the device resolves
        try:
            sd.query_devices(value, 'input')
        except Exception as e:
            raise ValueError(f"Η συσκευή '{value}' δεν βρέθηκε ή δεν είναι έγκυρο μικρόφωνο: {e}")
        
        # Update config and persist
        cfg.input_device = value
        save_config(cfg, ['input_device'])
        
        # If currently listening, restart the audio stream
        if hasattr(self.bridge, 'segmenter') and self.bridge.segmenter.is_listening:
            try:
                # Stop and restart to apply the new device
                self.bridge.on_hotkey()  # stop
                time.sleep(0.3)
                self.bridge.on_hotkey()  # start
                self._send("status", {"message": f"Αλλαγή μικροφώνου σε {value}"})
            except Exception as e:
                # If restart fails, stay stopped and report
                self._send("status", {"message": f"Αποτυχία εναλλαγής μικροφώνου: {e}", "listening": False})
                self._send("error", {"message": f"Σφάλμα μικροφώνου: {e}"})

    def _install_callbacks(self) -> None:
        """Wrap bridge callbacks to emit IPC events."""
        # Timers -> Iris HQ floating timer bar and alarm sound
        def timer_event(event, key, seconds=None):
            payload = {"event": event, "id": key}
            if event == "started" and seconds:
                payload.update(seconds=seconds, endsAt=int((time.time() + seconds) * 1000))
            self._send("timer", payload)
        self.bridge._timer_event = timer_event  # type: ignore
        # Transcript callback
        original_update_text = self.bridge.gui.thread_safe_update_text
        def update_text_wrapper(text: str) -> None:
            original_update_text(text)
            # We don't emit here because _route_transcript already handles it
        self.bridge.gui.thread_safe_update_text = update_text_wrapper  # type: ignore

        # Monkey-patch _route_transcript to emit transcript events
        original_route = self.bridge._route_transcript
        def route_wrapper(raw_text: str, detected: str, probability: float) -> None:
            # Get the corrected text before it's processed
            from iris_voice_toggle import correct_transcription, is_wake_phrase, wake_residual_text
            text = raw_text.strip() if self.bridge._mode == "fast" else correct_transcription(raw_text).strip()
            from iris_terms import restore_english_terms
            text = iris_voice_toggle.join_spoken_dashes(iris_voice_toggle.normalize_iris_name(restore_english_terms(text)))
            is_final = not self.bridge._voice_test
            self._send("transcript", {
                "text": text,
                "raw": raw_text.strip(),
                "confidence": probability,
                "is_final": is_final,
                "detected_language": detected,
            })
            decision = None if self.bridge._voice_test else hq_decision(text)
            if decision:
                self._send("intent", {"action": "hq_decision", "decision": decision, "text": text})
                return
            original_route(raw_text, detected, probability)
        self.bridge._route_transcript = route_wrapper  # type: ignore

        # Monkey-patch _preview_transcript for voice test mode
        original_preview = self.bridge._preview_transcript
        def preview_wrapper(raw_text: str) -> None:
            from iris_voice_toggle import correct_transcription
            text = correct_transcription(raw_text).strip()
            self._send("transcript", {
                "text": text,
                "raw": raw_text.strip(),
                "confidence": 0.0,
                "is_final": True,
                "detected_language": "el",
                "test_mode": True,
            })
            original_preview(raw_text)
        self.bridge._preview_transcript = preview_wrapper  # type: ignore

        # Monkey-patch _speak_response to emit TTS events
        original_speak = self.bridge._speak_response
        def speak_wrapper(text: str) -> None:
            self._send("tts_start", {"text": text})
            original_speak(text)
        self.bridge._speak_response = speak_wrapper  # type: ignore

        # We need to detect TTS end - hook into the _finished callback
        # This is tricky because it's created inside _speak_response
        # We'll use a different approach: poll for TTS status
        self._tts_was_speaking = False
        self._start_tts_monitor()

        # Monkey-patch GUI status updates to emit status events
        original_status = self.bridge.gui.thread_safe_set_status
        def status_wrapper(msg: str) -> None:
            original_status(msg)
            self._send("status", {"message": msg, "listening": self.bridge.segmenter.is_listening})
        self.bridge.gui.thread_safe_set_status = status_wrapper  # type: ignore

        # Monkey-patch listening status changes
        original_listening_status = self.bridge._listening_status
        def listening_status_wrapper() -> None:
            original_listening_status()
            self._send("status", {
                "listening": self.bridge.segmenter.is_listening,
                "mode": self.bridge._mode,
                "voice_active": self.bridge._voice_active,
            })
        self.bridge._listening_status = listening_status_wrapper  # type: ignore

    def _start_tts_monitor(self) -> None:
        """Monitor TTS state and emit tts_end when done."""
        def monitor():
            while self.running:
                time.sleep(0.2)
                if not self.running:
                    break
                is_speaking = self.bridge._tts_speaking.is_set()
                if self._tts_was_speaking and not is_speaking:
                    self._send("tts_end", {})
                self._tts_was_speaking = is_speaking
        threading.Thread(target=monitor, daemon=True).start()

    def start(self) -> None:
        # Send ready event
        self._send("ready", {
            "version": "1.0.0",
            "capabilities": ["whisper", "meta", "tts", "intent", "daily"],
            "config": self._serialize_config(self.bridge.cfg),
        })
        
        # Reader and dispatcher run in background; Tk mainloop must own the main thread.
        threading.Thread(target=self._read_loop, daemon=True).start()
        threading.Thread(target=self._write_loop, daemon=True).start()

    def _read_loop(self) -> None:
        """Read JSON lines from stdin."""
        for line in sys.stdin:
            if not self.running:
                break
            line = line.strip()
            if not line:
                continue
            try:
                msg = json.loads(line)
                self.stdin_queue.put(msg)
            except json.JSONDecodeError as e:
                self._send("error", {"message": f"Invalid JSON: {e}"})
        # stdin closed: Iris HQ is gone (crash or kill). Exit too, so no orphan keeps the mic
        # and a restarted HQ does not end up with two voice processes.
        if self.running:
            self.running = False
            self.bridge.gui._post(self.bridge.close)

    def _write_loop(self) -> None:
        """Process messages from queue."""
        while self.running:
            try:
                msg = self.stdin_queue.get(timeout=0.1)
                self._handle(msg)
            except queue.Empty:
                continue
            except Exception as e:
                self._send("error", {"message": f"Handler error: {e}"})

    def _status(self) -> dict:
        return {
            "listening": self.bridge.segmenter.is_listening,
            "mode": self.bridge._mode,
            "voice_active": self.bridge._voice_active,
            "model_ready": self.bridge._ready.is_set(),
            "load_error": getattr(self.bridge, "_load_error", "") or "",
        }

    def _handle(self, msg: dict) -> None:
        """Handle a request and always answer it when Electron sent a requestId."""
        request_id = msg.get("requestId")
        error: Optional[str] = None
        data: Any = None
        try:
            data = self._dispatch(msg)
        except Exception as e:
            error = f"Error handling {msg.get('type')}: {e}"
        if request_id is not None:
            self._send("response", {"requestId": request_id, "data": data, "error": error})
        elif error:
            self._send("error", {"message": error})


    def _dispatch(self, msg: dict) -> Any:
        msg_type = msg.get("type")
        payload = msg.get("payload", {})

        if msg_type == "list_devices":
            return {"devices": self._list_devices()}
        if msg_type == "start_listening":
            if not self.bridge.segmenter.is_listening:
                self.bridge.on_hotkey()
            status = self._status()
            self._send("status", status)
            return status
        if msg_type == "stop_listening":
            if self.bridge.segmenter.is_listening:
                self.bridge.on_hotkey()
            status = self._status()
            self._send("status", status)
            return status
        if msg_type == "set_mode":
            mode = payload.get("mode", "accurate")
            if mode not in ("accurate", "fast"):
                raise ValueError(f"invalid mode {mode!r}")
            self.bridge.request_mode(mode)
            return self._status()
        if msg_type == "set_config":
            self._apply_config(payload)
            return self._serialize_config(self.bridge.cfg)
        if msg_type == "inject_text":
            text = str(payload.get("text", "")).strip()
            if text:
                self.bridge._deliver_text(text)
            return {"ok": True}
        if msg_type == "speak":
            text = str(payload.get("text", "")).strip()
            if text:
                threading.Thread(target=self.bridge._speak_response, args=(text,), daemon=True).start()
            return {"ok": True}
        if msg_type == "stop_speaking":
            self.bridge.stop_speaking()
            return {"ok": True}
        if msg_type == "get_status":
            return self._status()
        if msg_type == "timer_list":
            return {"timers": self.bridge.list_timers()}
        if msg_type == "timer_cancel":
            key = payload.get("id")
            if type(key) is not int:
                raise ValueError("timer id must be an integer")
            done = threading.Event(); result = {}
            def cancel():
                result["ok"] = self.bridge.cancel_timer(key); done.set()
            self.bridge.gui._post(cancel)  # timers live on the Tk thread
            done.wait(3)
            return {"ok": bool(result.get("ok"))}
        if msg_type == "get_config":
            return self._serialize_config(self.bridge.cfg)
        if msg_type == "shutdown":
            self.running = False
            self.bridge.gui._post(self.bridge.close)
            return {"ok": True}
        raise ValueError(f"Unknown message type: {msg_type}")

    def _apply_config(self, payload: dict) -> None:
        """Apply configuration changes from Electron."""
        cfg = self.bridge.cfg
        changed = False
        
        # Map payload keys to config attributes
        config_map = {
            "auto_paste": "auto_paste",
            "focus_window_title": "focus_window_title",
            "press_enter": "press_enter",
            "restore_clipboard": "restore_clipboard",
            "paste_delay_ms": "paste_delay_ms",
            "tts_enabled": "tts_enabled",
            "tts_provider": "tts_provider",
            "tts_voice": "tts_voice",
            "tts_echo_transcription": "tts_echo_transcription",
            "ai_enabled": "ai_enabled",
            "intent_parser_enabled": "intent_parser_enabled",
            "wake_toggle_enabled": "wake_toggle_enabled",
            "always_on_wake_word": "always_on_wake_word",
            "wake_ack_enabled": "wake_ack_enabled",
            "auto_stop_after_silence": "auto_stop_after_silence",
            "auto_stop_silence_seconds": "auto_stop_silence_seconds",
            "language": "language",
            "stt_provider": "stt_provider",
            "model": "model",
            "device": "device",
            "compute_type": "compute_type",
            "input_device": "input_device",
        }
        
        updates = {}
        for key, attr in config_map.items():
            if key not in payload:
                continue
            value, current = payload[key], getattr(cfg, attr)
            # Special handling for input_device (can be None, empty string, or string)
            if key == "input_device":
                if value is not None and value != '' and not isinstance(value, str):
                    raise ValueError(f"Invalid value for {key}")
                # Delegate validation and stream restart to _set_input_device
                self._set_input_device(value)
                continue
            # Keep the configured type: a wrong UI value must not corrupt the running config.
            if isinstance(current, bool):
                ok = isinstance(value, bool)
            elif isinstance(current, (int, float)):
                ok = isinstance(value, (int, float)) and not isinstance(value, bool)
            else:
                ok = isinstance(value, str)
            if not ok:
                raise ValueError(f"Invalid value for {key}")
            updates[attr] = value
        for attr, value in updates.items():
            setattr(cfg, attr, value)
            changed = True

        if changed:
            # Save to config.json (only the changed keys)
            save_config(cfg, list(updates))
            self._send("config", self._serialize_config(cfg))

    def _serialize_config(self, cfg: Config) -> dict:
        """Serialize config for Electron."""
        return {
            "auto_paste": cfg.auto_paste,
            "focus_window_title": cfg.focus_window_title,
            "press_enter": cfg.press_enter,
            "restore_clipboard": cfg.restore_clipboard,
            "paste_delay_ms": cfg.paste_delay_ms,
            "tts_enabled": cfg.tts_enabled,
            "tts_provider": cfg.tts_provider,
            "tts_voice": cfg.tts_voice,
            "tts_echo_transcription": cfg.tts_echo_transcription,
            "ai_enabled": cfg.ai_enabled,
            "intent_parser_enabled": getattr(cfg, "intent_parser_enabled", True),
            "wake_toggle_enabled": cfg.wake_toggle_enabled,
            "always_on_wake_word": cfg.always_on_wake_word,
            "wake_ack_enabled": cfg.wake_ack_enabled,
            "auto_stop_after_silence": cfg.auto_stop_after_silence,
            "auto_stop_silence_seconds": cfg.auto_stop_silence_seconds,
            "language": cfg.language,
            "stt_provider": cfg.stt_provider,
            "model": cfg.model,
            "device": cfg.device,
            "compute_type": cfg.compute_type,
            "input_device": cfg.input_device,
        }

    def _send(self, type_: str, payload: dict) -> None:
        """Send JSON line to stdout."""
        try:
            line = json.dumps({"type": type_, "payload": payload}, ensure_ascii=False) + "\n"
            with self._out_lock:
                sys.stdout.write(line)
                sys.stdout.flush()
        except Exception:
            pass  # Best effort

    def emit_intent(self, action: str, data: Any) -> None:
        """Emit intent event - called from bridge."""
        self._send("intent", {"action": action, **data})

    def emit_metrics(self, metrics: dict) -> None:
        """Emit metrics event."""
        self._send("metrics", metrics)


def run_bridge() -> int:
    """Main entry point for the IPC bridge."""
    # Load config
    cfg = load_config()
    
    # Create bridge (this initializes GUI, model loading happens in background)
    bridge = IrisVoiceBridge(cfg)
    
    # Create and start IPC bridge
    ipc = IPCBridge(bridge)
    
    # Patch bridge to emit intent events
    original_route = bridge._route_transcript
    def route_with_intent(raw_text: str, detected: str, probability: float) -> None:
        # The intent parsing happens inside _route_transcript
        # We'll capture intents by wrapping _parse_intent
        original_route(raw_text, detected, probability)
    
    # Iris HQ owns the UI: keep the Tk root alive for its event loop but never show it.
    bridge.gui.show = lambda *a, **k: None  # type: ignore
    bridge.gui.thread_safe_show = lambda *a, **k: None  # type: ignore
    bridge.gui.root.withdraw()

    # Text goes to the embedded Pi terminal in Iris HQ (typed, never auto-executed),
    # not to the OS clipboard/focused window.
    def deliver_to_hq(text: str) -> None:
        if bridge._stop_event.is_set() or bridge._corpus_active:
            return
        bridge._last_text = text
        bridge.gui.thread_safe_update_text(text)
        ipc.emit_intent("terminal", {"text": text})
    bridge._deliver_text = deliver_to_hq  # type: ignore
    
    # Wrap intent handlers to emit events
    original_run_windows = bridge._run_windows_action
    def windows_wrapper(command: str) -> None:
        ipc.emit_intent("windows", {"command": command})
        original_run_windows(command)
    bridge._run_windows_action = windows_wrapper  # type: ignore

    original_run_web = bridge._run_web_action
    def web_wrapper(page: str) -> None:
        ipc.emit_intent("web", {"page": page})
        original_run_web(page)
    bridge._run_web_action = web_wrapper  # type: ignore

    original_run_daily = bridge._run_daily_action
    def daily_wrapper(action: str, value: Any) -> None:
        ipc.emit_intent(action, {"value": str(value)})
        original_run_daily(action, value)
    bridge._run_daily_action = daily_wrapper  # type: ignore

    original_speak = bridge._speak_response
    def speak_wrapper(text: str) -> None:
        ipc.emit_intent("speak", {"text": text})
        original_speak(text)
    bridge._speak_response = speak_wrapper  # type: ignore

    # For terminal intent - we need to catch it in _route_transcript
    # The terminal action is handled by _deliver_text which we already wrapped
    # But we need to know when it's a terminal intent vs plain paste
    # Let's wrap _parse_intent to detect terminal intents
    original_parse = bridge._parse_intent
    def parse_wrapper(text: str) -> Any:
        result = original_parse(text)
        if result is not None:
            action, action_text = result
            if action == "terminal":
                pass  # emitted by deliver_to_hq
            elif action == "speak":
                # Already handled by _speak_response wrapper
                pass
            elif action in ("windows", "web", "reminder", "timer", "timer_cancel", "timer_status", "note", "note_show", "volume", "clarify"):
                # Already handled by specific wrappers
                pass
        return result
    bridge._parse_intent = parse_wrapper  # type: ignore

    # Start the bridge (this runs the GUI mainloop)
    try:
        ipc.start()
        bridge.run()
    except KeyboardInterrupt:
        pass
    finally:
        try:
            bridge.close()
        except Exception:
            pass  # already closed by the shutdown request

    return 0


if __name__ == "__main__":
    sys.exit(run_bridge())