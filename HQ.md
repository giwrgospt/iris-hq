# HQ

## THE CARD
`mission.card.md` is the source for the app name, team, characters, work rooms, room labels and UI accent. Do not duplicate them. `node scripts/card.mjs` validates and atomically generates the shared renderer/main JSON before build and dev.

## WHAT IT IS
A local Electron dashboard and embedded Pi terminal. The Office reflects real events and measured state. Explicit, labelled demo data is for testing only.

## ARCHITECTURE
Electron + React 19 + TypeScript + Tailwind 4 through electron-vite. `app/src/main` owns the PTY, watchers, state and IPC handlers. `app/src/preload` exposes the typed bridge. `app/src/renderer` owns presentation. No separate backend, listener, CORS or SSE. `.satoru/` contains runtime app state, `hooks/telemetry.mjs` consumes normalized Pi telemetry, and `.pi/extensions/iris-hq.ts` is the project adapter. `SATORU_DIR` is injected into the PTY by Electron.

## PI FACTS
Pi 1.6.0 on Windows, Node 24.16.0 and npm 11.13.0. Start `pi`; quit with `/quit`. The project entry point is `AGENTS.md`, which points here. Trusted `.pi/extensions/` and `~/.pi/agent/extensions/` are auto-discovered and support `/reload`. Types import from `@earendil-works/pi-coding-agent`; `pi.events.on(channel, handler)` returns an unsubscribe function. Built-in tools are `read`, `bash`, `powershell`, `edit`, `write`, `grep`, `find`, `ls`. Team files live at `.pi/agents/<name>.md`, use the filename as identity, and omit model pins. Keep only `@tintinweb/pi-subagents` declared. Its enforcement of the separate `modelScope` config is unverified; never assume enforcement. `agent_end` is not the final idle signal; use `agent_settled`.

## PI PAYLOADS (verified)

`proof/part-09-observed-fields.json` records the keys and counts observed in a live embedded session with two actual child runs. The normalized line is `{event, ts, sessionId, cwd, agent?, description?, filePath?, command?, finalMessage?, lastAssistantText?, runId?, pid?, status?}`.

| Producer | Normalized data |
|---|---|
| `session_start`, `session_shutdown`, `before_agent_start` | `event` = `session_start`, `session_end`, or `prompt`; `ctx.sessionManager.getSessionId()` and `ctx.cwd`; local ISO timestamp and process ID. Session events carry `reason`; prompt content is not saved. |
| `subagents:created`, `subagents:started` | One `spawn` per `id`; `type` is the agent name and `description` is the task summary. Created/started order is not assumed. |
| `subagents:completed`, `subagents:failed` | `done`; `type`, `id`, `description`, `status`, and the child’s `result` string, when present. No transcript is read. No empty names were seen in the successful live run; empty-name handling was tested separately with a fixture. Failed and steered bus payloads were not observed in the successful run. |
| `tool_result` | `toolName` plus `input.path` for `write`/`edit`, `input.command` for `bash`. Actual `write` was captured; `edit` and `bash` have the same documented input contract, but were not observed in the two-child run. |
| `agent_end`, `agent_settled` | `agent_end.messages` yields the latest assistant text blocks; `agent_settled` only carries `aborted`. The adapter caches the text and emits `idle` at final settlement. |
| Usage (from source, not yet observed live) | `done` carries `usage` from the `subagents:completed`/`failed` payload (`input`, `output`, `cacheRead`, `cacheWrite`, `totalTokens`, `cost` = `cost.total`, USD). `idle` carries the sum of the turn's assistant-message `usage` for the lead. Only finite, non-negative numbers; `hooks/telemetry.mjs` sums them per member into `projects/<slug>/usage.json` (deduped by `runId` in `usage-seen.json`). |

The spike collects only whitelisted fields and shapes, capped at 2,000 characters per field. It does not record model settings, raw prompts, images or credentials. The adapter waits at most 1.8 seconds during `session_shutdown` only so the final event is not lost to Pi’s exit. Runtime board and log writes share the same atomic locking helper.

## FIXED CONTRACT
Top-down 4:3 office with room keys briefing, meeting, approval, workspace, command, server, pantry, lounge. Each member has front, left-facing side and back poses. Room and seat positions are percentages of the image; corridors use a graph, not straight paths through walls.

## RULES
Write JSON atomically (temporary file, then rename); parse ISO-8601 timestamps as dates before comparing. Redact secrets before recording text. Use enabled context isolation, disabled Node integration and validated typed IPC; never expose raw IPC. Verify changes against tests, typecheck and/or build. Never commit unless instructed.

## Τοπικά και δημόσια

`master` = published to GitHub. `local` = `master` + local-only commits (e.g. team member who works offline). Daily work and built app come from `local`.

Local-only paths and members live in `.git/info/local-only` (not tracked, never pushed). Format: `member: <name>` and `path: <repo-relative path>` (trailing `/` = folder); `#` comments. Tests read `IRIS_LOCAL_ONLY`.

Guard `scripts/git-guard.mjs` enforces the barrier. `node scripts/git-guard.mjs tree <ref>` checks a commit tree; pre-push mode runs automatically. It rejects: local paths, local member names in the Mission Card / `card.generated.json` / `officeAssets.ts`, pushes from non-`master`, and any push except `github-export` → `main` (and `v*` tags). Called by `publish-github.mjs` and `release-github.mjs`; the pre-push hook is sourced from `scripts/git-hooks/pre-push` and installed to `.git/hooks/pre-push` (local machine only).

Builds from `local` have no GitHub auto-update (empty update repo); a public release never replaces the app. They update only from local `release/` folder.

**Flow:** public change → commit on `local` → cherry-pick to `master` → guard → publish → `git rebase master` on `local` → local build. Local-only change → only on `local`, never pushed.

**If the guard refuses:** do not `--no-verify`. Split the commit or move the file to the local list.
