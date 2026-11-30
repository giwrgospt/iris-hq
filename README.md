[Ελληνικά](README.el.md)

# Iris HQ

A pixel-art office for AI coding agents, made in Greece. Watch agents navigate a 2D workspace, approve plans, and write code in real time. Optional experimental Greek voice assistant (source in `voice/`).

## What it is

Iris HQ is a **Windows desktop application** that runs alongside the Pi coding agent. Instead of a terminal log, you see:

- **The Office**: Pixel-art tech rooms with animated team members
- **Live agent motion**: Characters move as agents work on tasks
- **Plan approval**: Review and approve agent plans before they run
- **Embedded terminal**: Run Pi sessions without leaving the app
- **Updates**: Installed copies check GitHub Releases for updates (20 s after launch, then every 4 h), download in the background, and install when you click the update button
- **Feedback**: Bug reports and ideas collected from GitHub Issues and public posts, checked by the agent team, with a recommendation you approve or reject (approval only creates a draft)

## Features

- Pixel-art workspace with real-time agent telemetry
- Inspect and approve plans before execution
- Embedded xterm.js terminal for Pi sessions
- Project context auto-loaded from your workspace
- Crash recovery with auto-reload
- Daily config and registry backups
- Greek voice input/output (experimental, in progress)

## Try it

**Requirements:**
- Windows 10 or 11
- Node.js 20+ (download from [nodejs.org](https://nodejs.org))
- Pi coding agent: `npm install -g @earendil-works/pi-coding-agent`
- A model provider key (OpenAI, Anthropic, NVIDIA, etc.; configure Pi per [pi.dev](https://pi.dev))

**Steps:**

1. Create workspace folder: `%USERPROFILE%\ai-workspace` (or set `IRIS_HQ_WORKSPACE` to another folder)
2. Download `Iris.HQ-<version>-x64.exe` from [GitHub Releases](../../releases)
3. Run the installer; it creates a desktop shortcut
4. Click the shortcut to start the app
5. Click **Launch pi** in the terminal to begin; register projects in **Settings**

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

## Limitations

- **Windows only** (macOS and Linux not supported)
- **Voice is experimental** and not yet included in the public version (source in `voice/`)
- **Sessions from HQ terminal**: Agents appear only in sessions started via the HQ terminal's **Launch pi** button
- Installer is unsigned; SmartScreen may warn on first run

## License

MIT (see [LICENSE](LICENSE)). Third-party licenses are listed in `THIRD_PARTY_NOTICES.txt` in the install folder.
