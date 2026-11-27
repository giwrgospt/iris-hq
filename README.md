# Iris HQ

Local Electron desktop office for a Pi agent team. The furnished map and pixel characters come from your supplied originals. The cards, roster, terminal and project views share one violet-accented UI. The desktop does not run a production web server or open listening ports.

## Open on Windows

- Double-click `Start Iris HQ.cmd` to run the unpacked build with state contained in this workspace.
- Or install `release/Iris HQ-0.1.0-x64.exe` (unsigned). The installer includes a desktop shortcut; standard installed state uses Electron's per-user data directory.
- Click **Launch pi** in the terminal dock. The floor stays dim until it receives a real session signal. Click a character to open its inspector. **Launch pi** uses the configured Pi default; if that provider is unavailable, the NVIDIA configuration that passed the live test was `pi --provider nvidia --model nvidia/nemotron-3.5-lightning-30b-a3b --thinking off`.
- To use your own project, register a directory inside the workspace under **Projects**. Project creation and loading require a live Pi session. Decisions stay on disk even when there is no live terminal to notify.
- The bundled project adapter works when Pi starts in the HQ root. For Pi started in another directory, install the optional adapter from **Settings** or use a project-local adapter there. The Settings action requires local confirmation and preserves any existing adapter it did not create. The workspace CLI alternative is `node scripts/setup-global.mjs` (or `--remove`). Use `/reload` or restart Pi after installing.

## Φωνή (voice/)

- **Πού:** η ελληνική φωνή (Python) βρίσκεται στο `voice/` (πρώην `ai-workspace/iris-voice`). Οδηγίες στο [`voice/README.md`](voice/README.md).
- **Εκκίνηση:** μόνο από το Iris HQ. Το main process τρέχει `voice/iris_ipc_bridge.py` με `voice/venv/Scripts/python.exe`· ο γρήγορος ASR worker τρέχει `iris_fast_asr.py` με `voice/iris-asr-lab/.venv`. Οι παλιοί launchers (`start_iris_voice*.vbs/.bat`, `stop_iris_voice.ps1`) αφαιρέθηκαν.
- **Πώς τη βρίσκει το HQ:** `<iris-hq>/voice` αν υπάρχει το `voice/iris_ipc_bridge.py`, αλλιώς `<workspace>/iris-voice` (`resolveVoiceDir` στο `app/src/main/setup.ts`). Το junction `ai-workspace/iris-voice → iris-hq/voice` είναι προσωρινό για το ήδη εγκατεστημένο HQ και θα αφαιρεθεί μετά την εγκατάσταση του HQ 0.2.13.
- **Μένουν μόνο τοπικά (εκτός git, βλ. `voice/.gitignore`):** `venv/`, `iris-asr-lab/.venv/`, `models/` (~4 GB), models/cache/results/tmp/finetune του `iris-asr-lab`, προσωπικές ηχογραφήσεις/απομαγνητοφωνήσεις (`*.wav`, `*.npy`, `docs/evidence/`), `archive/`, `tts-cache/`, logs, `greek_corrections.json` και το προσωπικό `config.json`. Το `config.example.json` είναι το κοινόχρηστο πρότυπο με ουδέτερες προεπιλογές· αν λείπει το `config.json`, το `load_config` χρησιμοποιεί αυτό.
- **Έλεγχος (12 checks, χωρίς μικρόφωνο/μοντέλο):**

  ```powershell
  cd voice; $env:PYTHONIOENCODING='utf-8'; .\venv\Scripts\python.exe -B tests\run_offline_checks.py
  ```

- **Περιορισμός:** δεν υπάρχει ακόμη installer που στήνει Python, venvs και μοντέλα σε άλλο PC. Η οθόνη ρύθμισης του HQ σημειώνει τη φωνή ως προαιρετική.

## Licence, logging, and reliability

**Licence:** MIT (see [`LICENSE`](LICENSE)). Third-party software licences ship as `THIRD_PARTY_NOTICES.txt` in the install resources folder.

**Crash logs** are written to `<userData>/logs/crash.log`. On Windows (installed version) this is normally `%APPDATA%\Iris HQ\logs`; in dev mode it is `.satoru/chromium/logs`. At 1 MB the log is rotated to `crash.log.1` (only one old file is kept). Open the logs folder from **About** (ⓘ icon) → "Άνοιγμα φακέλου logs".

**Error recovery** shows an error card instead of a black screen when a window fails. The card displays "Δοκίμασε ξανά" (retry) and "Κλείσιμο" (close). After a renderer crash, the main window reloads itself automatically, up to 3 times per minute.

**Backups** of `config.json` and `registry.json` in the `.satoru` configuration folder are made once per day (local date) when Iris HQ starts. Backups are stored in `.satoru/backups/YYYY-MM-DD/` and the 7 newest are retained; older ones are removed automatically.

**Code signing** (Windows): builds are unsigned by default; SmartScreen may show a warning. To sign the installer, set `CSC_LINK` (path or URL to a `.pfx` certificate) and `CSC_KEY_PASSWORD` (certificate password) before running `npm run build:app` or `npm run build:patch`.

## Development and verification

From the repository:

```text
cd app
npm ci
cd ..
node scripts/card.mjs
node scripts/build-assets.mjs
node scripts/team.mjs
cd app
npm run dev
npm run typecheck
npm test
npm run build
node verify.mjs picker
node verify.mjs all
node verify.mjs live
npm run build:app -- --shortcut
node verify-package.mjs
```

`build-assets.mjs` reads the `characters/` folder without changing it. It generates the contact sheet and the complete image inventory in `proof/`. Use `Ctrl+Shift+P` in the dev window for coordinates. Live verification uses real Pi and configured provider capacity, with fixture data isolated from normal app state.

`HQ.md` documents the contract and observed Pi payloads. `proof/REPORT.md` is the per-part verification ledger. Fixture screenshots and live logs are distinguished in `proof/`.
