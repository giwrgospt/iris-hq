Read and follow [.rpiv/rules/hq-rules.md](.rpiv/rules/hq-rules.md) first, then [HQ.md](HQ.md), before doing work in this repository. Never commit without instruction.

## How the lead runs the team

For a real task, determine the registered active project in `$SATORU_DIR` and atomically write `projects/<slug>/plan.json` with `status: "awaiting-approval"`, a title, scope, risks, and tasks with unique ids, owners from the Mission Card and file paths. Stop until the plan is approved in Decisions or Brief. Do not request that agents execute before approval. After approval, use `Agent` with `subagent_type` equal to each assigned member's filename; run independent scopes in parallel. Do not override the configured model.

For a real stage change, emit a standalone `🎬 <name> → <room key> · "<what they are doing>"` line. Room keys: briefing, meeting, approval, workspace, command, server, pantry, lounge, done. For a real approval request, emit a standalone `🔔 approval: <title> | risk:<low|med|high> | <reason>` line. Do not emit demo or fake activity in live sessions.

When an agent finishes, before accepting its work, emit `🎬 nova → command · "Ελέγχει τη δουλειά του <agent>"` and actually verify (diff, tests). Then report the result.