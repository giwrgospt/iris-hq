# Security

## Processes

Iris HQ starts the following child processes:

- **PTY terminal sessions** (`node-pty`): Spawns PowerShell (Windows) or the shell from `$SHELL` environment variable, falling back to bash (non-Windows), to run Pi agent CLI sessions. Each terminal tab has its own process tree managed by node-pty.

- **PowerShell probes** (Windows only): Runs `powershell.exe -NoProfile -NonInteractive -Command "Get-CimInstance Win32_Process | ConvertTo-Json"` to detect active Pi agent sessions in the workspace for real-time agent activity display. Timeout: 15 seconds.

- **Process list scanner** (all platforms): Calls `ps -eo pid=,ppid=,comm=,args=` (non-Windows) with 10-second timeout to list processes.

- **Git repository probe**: Calls `git -C <cwd> rev-parse --abbrev-ref HEAD` and `git status --porcelain` to check the project branch and dirty status. All read-only. Timeout: 7 seconds.

- **Tool availability check**: Runs `where.exe` (Windows) or `which` (non-Windows) to verify required tools are installed (node, npm, python, etc.). Timeout: 5 seconds.

- **Tailscale** (optional): Calls `tailscale.exe status --json` and `tailscale serve --bg <port>` to enable optional phone access over Tailscale. Only when you enable **Settings → Phone**. First looks on `PATH`, then searches `Program Files` and `Program Files(x86)` for `Tailscale/tailscale.exe`.

- **Update installer/patch**: Spawns `cmd.exe /d /s /c start "IrisHQUpdate" /min ...` with `detached: true` to run the installer (.exe) or PowerShell patch script outside the app process, allowing the app to quit without blocking the update. Used when you click the update button.

- **Python IPC bridge**: Spawns `iris_ipc_bridge.py` from the voice module to enable speech recognition and text-to-speech. Only started if the Python voice environment is installed (`voice/venv/Scripts/python.exe`). Communicates via JSON over stdin/stdout.

- **Social platform login helpers**: Spawns `scripts/reddit.mjs`, `scripts/x.mjs`, `scripts/linkedin.mjs`, or `scripts/devto.mjs` with `login` argument during feedback submission, only when you click **Connect** next to the account name. Opens a browser for authentication. Timeout: 10 minutes.

## Network

Iris HQ contacts the following hosts:

- **https://api.github.com** – GitHub REST API to fetch release metadata and check for updates. Requests include repository name, release tags, asset list, and SHA256 checksums. No authentication required. Asset downloads also use API endpoints with `Accept: application/octet-stream` header.

- **https://ntfy.sh** – Optional push notification service for plan approvals on mobile devices. Only contacted if you enable **Settings → Phone → Notifications** (off by default). Notifications contain approval title and your randomly-generated subscription topic (treated as a secret). Approvals and rejections happen on the phone page or desktop only; the notification itself cannot approve anything.

- **https://www.reddit.com, https://x.com, https://www.linkedin.com, https://dev.to** – Contacted only when you connect that account (**Accounts → Connect**) or use the optional social/feedback scripts for that platform (e.g. `oauth.reddit.com`, the dev.to API). Login happens in a browser you control.

- **https://huggingface.co/api/models** – Called by the voice module only during first setup or model updates, to query available speech recognition models. No authentication required.

Note: `https://pi.dev` appears only in setup instructions as documentation, not as a network call.

## Telemetry & Privacy

Iris HQ collects **no telemetry**. No usage data, crash reports, or analytics are sent anywhere.

Environment variables are **never sent over the network**. The app reads `process.env` only for local configuration and passes it to child processes, but never posts environment data.

## Security scanning

A [weekly Trivy scan](.github/workflows/security-scan.yml) runs every Monday at 06:00 UTC (manual trigger available) to detect known vulnerabilities, hardcoded secrets, and misconfigurations. Trivy v0.77.0 is downloaded with SHA256 verification.

## Report a vulnerability

Report security issues privately through this repository's **Security** tab → **Report a vulnerability** (GitHub private vulnerability reporting). Do not open a public issue.
