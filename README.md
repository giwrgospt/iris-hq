[Ελληνικά](README.el.md)

# Iris HQ

A pixel-art office for AI coding agents, made in Greece. Watch agents navigate a 2D workspace, approve plans, and write code in real time. Optional experimental Greek voice assistant (source in `voice/`).

## What it is

Iris HQ runs on **Windows, macOS (experimental), and Linux (experimental)** alongside the Pi coding agent. Instead of a terminal log, you see:

- **The Office**: Pixel-art tech rooms with animated team members
- **Live agent motion**: Characters move as agents work on tasks
- **Plan approval**: Review and approve agent plans before they run
- **Embedded terminal**: Run Pi sessions without leaving the app
- **Updates**: Installed copies check GitHub Releases for updates (20 s after launch, then every 4 h), download in the background, and install when you click the update button

## Language / Γλώσσα

On first run, Iris HQ suggests your Windows display language (Greek or English). You can change it anytime in **About** or the tray menu. The Iris voice (speech recognition and spoken replies) stays Greek-only.

## Features

- Pixel-art workspace with real-time agent telemetry
- Inspect and approve plans before execution
- Embedded xterm.js terminal for Pi sessions
- Project context auto-loaded from your workspace
- Crash recovery with auto-reload
- Daily config and registry backups
- Brief board with per-agent run counts, tokens, and cost as reported by Pi (appears after the next Pi session via Launch pi; free models show "—"; only numbers stored in project usage.json, never message content)
- Greek voice input/output (Windows only, experimental)
- Cross-platform support (macOS and Linux experimental)

## Try it

**Requirements:**
- **Windows 10/11**, **macOS** (experimental), or **Linux** (experimental)
- Node.js 20+ (download from [nodejs.org](https://nodejs.org))
- **[Pi coding agent](https://pi.dev)** (required): `npm install -g @earendil-works/pi-coding-agent`
  - If you use Claude Code or Hermes, Pi can run with Claude. See https://pi.dev for setup.
- A model provider key (OpenAI, Anthropic, NVIDIA, etc.; configure per [pi.dev](https://pi.dev))

**Install:**

- **Windows:** Download `Iris.HQ-<version>-x64.exe` and run the installer
- **macOS:** Download the `.dmg` from [GitHub Releases](../../releases). The app is unsigned: right-click → Open, or run `xattr -dr com.apple.quarantine "/Applications/Iris HQ.app"`
- **Linux:** Download the `.AppImage` from [GitHub Releases](../../releases), run `chmod +x` on it, then execute it

**Setup:**

1. Create workspace folder: `%USERPROFILE%\ai-workspace` (Windows) or `~/ai-workspace` (macOS/Linux), or set `IRIS_HQ_WORKSPACE`
2. Start the app
3. Click **Launch pi** to begin; register projects in **Settings**

## Found a bug? Have an idea?

- [Report a bug](../../issues/new?template=bug_report.yml)
- [Request a feature](../../issues/new?template=feature_request.yml)

Your feedback helps shape the next release. Thank you!

## Build from source

```bash
git clone <repository-url> && cd iris-hq
cd app && npm ci && cd ..
node scripts/card.mjs && node scripts/build-assets.mjs
cd app && npm run typecheck && npm test && npm run build && npm run build:app
```

The installer is saved in `release/`.

## Phone and notifications

Optional, off by default. Two separate features, both set up from **Settings → Phone**:

- **Notifications (ntfy):** plan approvals arrive on your phone. Needs the free ntfy app. See [docs/mobile.md](docs/mobile.md) for details.
- **Phone page (Tailscale):** a small HQ page on your phone with the board, approvals and messages to Pi. Needs your own Tailscale account on the PC and the phone.

Keys are created randomly on your PC the first time and stored only there (never in the repo). Treat the pairing link as a password: it lets the phone type into the Pi terminal. Notifications go through the public ntfy.sh by default, so anyone who learns your topic can read their titles. The notification itself cannot approve anything, so a leaked topic only exposes approval titles. Setup and security details: [docs/mobile.md](docs/mobile.md).

## Limitations

- **macOS and Linux support is experimental**: Builds are unsigned and not tested by the maintainer on real hardware. Updates are manual (open GitHub Releases to update).
- **Voice remains Windows-only** (experimental, not yet included in the public version; source in `voice/`)
- **Sessions from HQ terminal**: Agents appear only in sessions started via the HQ terminal's **Launch pi** button
- Windows installer is unsigned; SmartScreen may warn on first run

## License

MIT (see [LICENSE](LICENSE)). Third-party licenses are listed in `THIRD_PARTY_NOTICES.txt` in the install folder.
