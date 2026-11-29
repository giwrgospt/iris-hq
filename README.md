[Ελληνικά](README.el.md)

# Iris HQ

A local Electron desktop office where AI coding agents appear as pixel-art characters moving between rooms while they work. Watch your agents (like the Pi coding agent and its subagents) navigate a hacker crew workspace, approve plans, write code, and handle builds—all in real time, with optional Greek voice control.

## What it is

Iris HQ is a **Windows desktop application** that visualizes the work of AI coding agents in a live 2D office environment. Instead of watching a terminal log, you see:

- **The Office**: A pixel-art night-time tech office with eight rooms (Briefing, Workspace, Server Room, Command Center, etc.) and nine team members
- **Live agent motion**: Characters move between rooms as agents start, work, and complete tasks
- **Plan approval panel**: Review and approve agent plans directly in the UI before execution
- **Embedded terminal**: Run the Pi coding agent and issue commands without leaving the app
- **Greek voice (optional)**: Speak Greek to issue commands, record notes, set timers, or ask questions
- **Auto-updates**: Automatic background downloads from GitHub Releases with safe restart prompts

## Key features

- **Pixel-art workspace**: Crisp chibi-style characters and room layouts (no gradients, limited palette, 1-pixel outlines)
- **Real-time telemetry**: Agents' status, location, and task description stream from Pi events
- **Voice input & output**: Greek STT (Meta OmniASR) and Piper TTS for hands-free interaction (optional)
- **Plan visibility**: Inspect and approve agent plans, decisions, and risks before they run
- **Project adapter**: Automatically load project context from your workspace
- **Crash recovery**: Error boundaries prevent black screens; auto-reload up to 3 times per minute
- **Daily backups**: `.satoru/backups/` stores config and registry snapshots (7 newest kept)
- **Terminal inside the office**: xterm.js PTY shows Pi sessions with full history

## Install

### Option 1: Download installer (fastest)

1. Go to [GitHub Releases](https://github.com) and download the latest `Iris HQ-X.X.X-x64.exe`
2. Run the installer; it creates a desktop shortcut
3. Click the shortcut to start the app
4. (Optional) In **Settings**, enable voice if you have Python 3.11+ installed

### Option 2: Build from source

**Requirements:**
- **Windows 7 or later** (Intel or ARM64)
- **Node.js 20+** and npm 10+
- **Python 3.11+** (for optional Greek voice)

**Steps:**

```bash
git clone <repository-url>
cd iris-hq

# Install dependencies
cd app
npm ci
cd ..

# Generate team and assets
node scripts/card.mjs
node scripts/build-assets.mjs

# Run in development mode
cd app
npm run dev
```

**Build the app installer:**

```bash
cd app
npm run typecheck  # Check types
npm test           # Run tests
npm run build      # Build the app
npm run build:app  # Package the installer
```

The installer appears in `app/dist/`.

## Running Iris HQ

### From the installed version
- Double-click the desktop shortcut

### From source (development)
```bash
cd app && npm run dev
```

### First run
1. The app starts with no projects loaded
2. Click **Launch pi** in the terminal dock to start a Pi session
3. Register a project in **Settings** → **Projects** (a local folder in your workspace)
4. Watch agents move as Pi executes tasks

## Voice (optional)

Greek voice input and output require a separate setup:

1. Ensure Python 3.11+ and pip are installed
2. In **Settings** → **Voice**, click the setup button
3. The app installs required Python packages and models locally (no cloud services)
4. Use **Ctrl+Alt+Space** or the Listen button to record commands

Supported voice commands:
- **Open apps**: "Open Notepad" / "Open File Explorer"
- **Ask the time**: "What time is it?"
- **Set timers**: "Set a timer for 5 minutes"
- **Take notes**: "Make a note to buy milk"
- **Quick math**: "What's 25 plus 3 times 2?"
- **Free commands**: Any text sent to the Pi for coding help

Voice is **always optional**. The terminal works without it.

## Configuration

**Config file**: `.satoru/config.json` (created on first run)
- Project paths
- Voice settings (mic, TTS provider, language)
- UI theme and accent color (violet by default)
- Auto-paste for voice commands

**Logs**: `.satoru/logs/crash.log` (rotated at 1 MB)

## Requirements

| Component | Min | Note |
|-----------|-----|------|
| **OS** | Windows 7 SP1 | Installed: per-user AppData; dev mode: `.satoru/` in workspace |
| **Display** | 1280×720 | Office layout is optimized for 1920×1080 |
| **RAM** | 2 GB | 4 GB+ recommended (Electron + Node PTY + optional voice models) |
| **Pi** | 1.6.0+ | Configured as default provider; supports any provider (OpenAI, NVIDIA, local, etc.) |
| **Python** | 3.11+ (voice only) | Installs venv and models locally; ~4 GB for ASR + TTS |
| **Node.js** (build) | 20+ | For building from source |

## Limitations and known issues

- **Windows only**: macOS and Linux are not currently supported
- **Voice is optional**: The app works without it; voice setup requires Python and ~4 GB disk space
- **No cloud backup**: Configuration and backups stay local in `.satoru/`
- **Local Pi only**: Iris HQ shows activity from one Pi session at a time
- **Electron unsigned**: The installer is unsigned; SmartScreen may warn on first run
- **Code signing**: To sign builds, set `CSC_LINK` and `CSC_KEY_PASSWORD` before `npm run build:app`
- **No model pinning**: Team members do NOT pin their AI model; use Pi's default or override at runtime with `pi --provider <name> --model <name>`
- **Demo data only**: Any "DEMO" data in the UI is fixture testing and does not persist

## Troubleshooting

### App won't start
- Check `.satoru/logs/crash.log` for errors
- Ensure Node.js is on PATH: `node --version`
- Restart the app (error boundary attempts auto-reload 3 times per minute)

### Voice not working
- Confirm Python is installed: `python --version`
- Ensure your microphone is selected in Windows Settings
- In Iris HQ **Settings** → **Voice**, run the setup wizard
- Check `.satoru/logs/` for voice.log

### Pi session won't connect
- Verify `pi --version` works in a terminal
- Check Pi is configured: `pi init`
- In **Settings**, select a valid Pi provider (NVIDIA, OpenAI, Anthropic, etc.)

### Character not moving
- Wait 1–2 seconds for the status to update
- Confirm Pi is running: check the terminal dock
- Click **Reload** in the Office to refresh agent positions

## Licence

MIT (see [LICENSE](LICENSE)). Third-party software licences are listed in `app/build/THIRD_PARTY_NOTICES.txt` (included in the installer).

## Development

See [HQ.md](HQ.md) for the architecture, telemetry contract, and design rules. The office state, room layout, and character roster come from [mission.card.md](mission.card.md).

---

Built with Electron, React 19, TypeScript, and Tailwind CSS. Voice powered by Meta ASR and Piper TTS.
