# Iris Voice ↔ Electron HQ Integration Plan

## Architecture Overview

```
┌─────────────────────────────────────────────────────────────────┐
│                    Electron Iris HQ                             │
│  ┌──────────────────────┐  ┌────────────────────────────────┐  │
│  │   Main Process       │  │   Renderer Process             │  │
│  │  ┌────────────────┐  │  │  ┌──────────────────────────┐  │  │
│  │  │ Voice Subprocess │──│──│  │ VoicePanel (React)       │  │  │
│  │  │ (Iris Voice)     │  │  │  │ - Listening indicator    │  │  │
│  │  │                  │  │  │  │ - Transcript display     │  │  │
│  │  │ - ASR (Meta/     │  │  │  │ - Commands/shortcuts     │  │  │
│  │  │   Whisper)       │  │  │  │ - TTS status             │  │  │
│  │  │ - Intent Parser  │  │  │  │ - Settings button        │  │  │
│  │  │ - TTS (Edge/     │  │  │  └──────────────────────────┘  │  │
│  │  │   Piper/SAPI)    │  │  │                                │  │
│  │  │ - Daily Actions  │  │  │  ┌──────────────────────────┐  │  │
│  │  └────────┬─────────┘  │  │  │ Terminal (xterm.js)      │  │  │
│  │           │ JSON lines │  │  │ - Embedded Pi terminal   │  │  │
│  │  ┌────────▼─────────┐  │  │  │ - Paste goes HERE        │  │  │
│  │  │ Terminal Manager │  │  │  └──────────────────────────┘  │  │
│  │  │ (node-pty)       │  │  │                                │  │
│  │  └──────────────────┘  │  │  ┌──────────────────────────┐  │  │
│  └────────────────────────┘  │  │ Office / Boards screens  │  │  │
└──────────────────────────────┘  └────────────────────────────┘  │
```

## Communication Protocol (JSON Lines over stdin/stdout)

### Electron → Python (stdin)
```json
{"type": "start_listening", "payload": {}}
{"type": "stop_listening", "payload": {}}
{"type": "set_mode", "payload": {"mode": "accurate" | "fast"}}
{"type": "set_config", "payload": {"auto_paste": true, "focus_window_title": "Tabby"}}
{"type": "inject_text", "payload": {"text": "manual text to deliver"}}
{"type": "speak", "payload": {"text": "Ίρις να πει αυτό"}}
{"type": "get_status", "payload": {}}
{"type": "shutdown", "payload": {}}
```

### Python → Electron (stdout)
```json
{"type": "status", "payload": {"listening": true, "mode": "accurate", "voice_active": true}}
{"type": "transcript", "payload": {"text": "τι ώρα είναι", "raw": "τι ωρα ειναι", "confidence": 0.95, "is_final": true}}
{"type": "transcript_partial", "payload": {"text": "τι ωρα..."}}
{"type": "intent", "payload": {"action": "speak", "text": "Η ώρα είναι 14:30"}}
{"type": "intent", "payload": {"action": "terminal", "text": "ls -la"}}
{"type": "intent", "payload": {"action": "windows", "command": "notepad"}}
{"type": "intent", "payload": {"action": "web", "page": "google"}}
{"type": "intent", "payload": {"action": "timer", "seconds": 300}}
{"type": "intent", "payload": {"action": "reminder", "text": "συνάντηση", "when": "15:00"}}
{"type": "intent", "payload": {"action": "note", "text": "μην ξεχάσεις"}}
{"type": "intent", "payload": {"action": "volume", "direction": "up"}}
{"type": "tts_start", "payload": {"text": "Φωνητική απάντηση..."}}
{"type": "tts_end", "payload": {}}
{"type": "error", "payload": {"message": "Microphone not found"}}
{"type": "metrics", "payload": {"asr_s": 0.8, "queue_s": 0.1}}
{"type": "ready", "payload": {"version": "1.0", "capabilities": ["whisper", "meta", "tts", "intent"]}}
```

## Implementation Steps

### 1. Python Side: Add IPC Bridge (`iris_ipc_bridge.py`)
- New module that wraps `IrisVoiceBridge` 
- Reads JSON from stdin, writes JSON to stdout
- Non-blocking, line-delimited JSON
- Handles graceful shutdown

### 2. Electron Main: Voice Process Manager
- Spawn Python subprocess with `venv/Scripts/python.exe -m iris_ipc_bridge`
- Manage stdin/stdout communication
- Expose IPC handlers to renderer: `voice:start`, `voice:stop`, `voice:send`, etc.
- Forward transcript/intent events to renderer via `voice:event`

### 3. Electron Preload: Voice API
- Add `voice` namespace to `window.api`
- TypeScript types for all events

### 4. Electron Renderer: VoicePanel Component
- React component replacing Tkinter GUI
- Shows listening state, transcript history, commands
- Settings modal for config (auto-paste, focus window, TTS, etc.)

### 5. Integration: Route Terminal Intents
- When `intent: {action: "terminal", text: "..."}` received
- Call existing `terminal:inject` IPC to paste into embedded Pi terminal

### 6. Integration: TTS via Python
- Python handles TTS (Edge/Piper/SAPI) — no Electron audio needed
- Electron only shows TTS status animation

## File Changes

### New Files
```
iris-hq/
├── app/src/main/voice.ts           # Voice subprocess manager
├── app/src/preload/index.ts        # + voice API types
├── app/src/renderer/src/components/VoicePanel.tsx
├── app/src/renderer/src/components/VoiceSettings.tsx
├── app/src/renderer/src/hooks/useVoice.ts
├── iris-voice/iris_ipc_bridge.py   # Python IPC wrapper
```

### Modified Files
```
iris-hq/
├── app/src/main/index.ts           # + voice manager initialization
├── app/src/contracts.ts            # + VoiceEvent, VoiceAction types
├── app/src/renderer/src/index.tsx  # + VoicePanel in layout
├── app/src/renderer/src/style.css  # + voice panel styles
```

## Python IPC Bridge Design (`iris_ipc_bridge.py`)

```python
#!/usr/bin/env python
"""JSON-line IPC bridge for Iris Voice Bridge."""
import sys
import json
import threading
import queue
from iris_voice_toggle import IrisVoiceBridge, Config

class IPCBridge:
    def __init__(self, bridge: IrisVoiceBridge):
        self.bridge = bridge
        self.stdin_queue = queue.Queue()
        self.running = True
        
    def start(self):
        # Reader thread
        threading.Thread(target=self._read_loop, daemon=True).start()
        # Writer loop (main thread)
        self._write_loop()
        
    def _read_loop(self):
        for line in sys.stdin:
            if not line.strip():
                continue
            try:
                msg = json.loads(line)
                self.stdin_queue.put(msg)
            except json.JSONDecodeError:
                pass
                
    def _write_loop(self):
        while self.running:
            try:
                msg = self.stdin_queue.get(timeout=0.1)
                self._handle(msg)
            except queue.Empty:
                continue
                
    def _handle(self, msg):
        t = msg.get("type")
        p = msg.get("payload", {})
        
        if t == "start_listening":
            self.bridge.on_hotkey()  # toggles on
        elif t == "stop_listening":
            if self.bridge.segmenter.is_listening:
                self.bridge.on_hotkey()
        elif t == "set_mode":
            self.bridge.request_mode(p.get("mode", "accurate"))
        elif t == "inject_text":
            self.bridge._deliver_text(p.get("text", ""))
        elif t == "speak":
            self.bridge._speak_response(p.get("text", ""))
        elif t == "get_status":
            self._send("status", {
                "listening": self.bridge.segmenter.is_listening,
                "mode": self.bridge._mode,
                "voice_active": self.bridge._voice_active,
            })
        elif t == "shutdown":
            self.bridge.close()
            self.running = False
            
    def _send(self, type_: str, payload: dict):
        sys.stdout.write(json.dumps({"type": type_, "payload": payload}) + "\n")
        sys.stdout.flush()

# In IrisVoiceBridge, add callbacks to emit events:
# - on_transcript(text, raw, confidence, is_final)
# - on_intent(action, data)
# - on_tts_start(text)
# - on_tts_end()
# - on_error(message)
# - on_metrics(metrics)
```

## Configuration

Python config stays in `iris-voice/config.json`. Electron reads/writes it via IPC (`voice:get_config`, `voice:set_config`).

## Testing Checklist

**Reviewed against code: ticked items are implemented in the referenced files. This is a code review, not a live end-to-end test.**

- [x] Python bridge starts and emits `ready` event — iris_ipc_bridge.py, voice.ts:35,88
- [x] Electron spawns subprocess, communicates via JSON lines — voice.ts:1,50,60
- [x] VoicePanel shows listening indicator (mic on/off) — VoicePanel.tsx:14,99
- [x] Transcript appears in VoicePanel as partial → final — iris_ipc_bridge.py:175+
- [x] Intent routing works: speak, terminal, windows, web, timer, reminder, note, volume — iris_ipc_bridge.py:488+
- [x] Terminal intent pastes into embedded Pi terminal — iris_ipc_bridge.py:357,528
- [x] TTS status shows in VoicePanel — voice.ts:88, VoicePanel.tsx:26,148
- [x] Settings modal updates config.json — VoicePanel.tsx:42,44
- [x] Graceful shutdown on Electron quit — voice.ts:110
- [x] Single instance lock respected (already in Python) — iris_voice_toggle.py:106,581

## Rollout

1. ✓ Python IPC bridge implemented
2. ✓ Electron voice manager implemented
3. ✓ VoicePanel added to renderer (Voice tab)
4. Live end-to-end test: not recorded
5. Enable by default once stable