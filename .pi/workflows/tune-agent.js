export const meta = { name: 'tune-agent', description: 'Propose-Probe-Compose: try instruction variants for a team member on one task, compare, and return a report. Writes nothing.', phases: [{ title: 'Propose' }, { title: 'Probe' }, { title: 'Compose' }] }

// ---- args validation ----
const AGENTS = ['grim', 'lumi', 'rook', 'bug', 'quill', 'pip', 'ship']
let a = args || {}
if (typeof args === 'string') {
  try { a = JSON.parse(args) } catch (e) { return { error: 'args must be a JSON object' } }
}
if (!a || typeof a !== 'object') return { error: 'args must be a JSON object' }
// Public members are listed; local-only members (not named here) are accepted if the name is a plain .pi/agents/<name>.md id.
if (typeof a.agent !== 'string' || !(AGENTS.includes(a.agent) || /^[a-z][a-z0-9-]{1,30}$/.test(a.agent))) return { error: 'args.agent required, e.g. one of: ' + AGENTS.join(', ') }
if (typeof a.task !== 'string' || !a.task.trim()) return { error: 'args.task required (non-empty string)' }
const k = Math.min(3, Math.max(1, Math.floor(Number(a.k)) || 1))
const gate = typeof a.gate === 'string' && a.gate.trim() ? a.gate : 'cd app && npm ci --no-audit --no-fund --prefer-offline && npm test && npm run typecheck'
const NOEDIT = 'Do not edit any file. In particular never touch .pi/agents/* or .pi/harness-lessons.md.'

// ---- 1. Propose ----
phase('Propose')
const proposal = await agent(
  'Read-only task. Read .pi/agents/' + a.agent + '.md and .pi/harness-lessons.md (if present). ' +
  (a.instructions ? 'Current instructions (supplied):\n' + a.instructions + '\n' : '') +
  (a.lessons ? 'Current lessons (supplied):\n' + a.lessons + '\n' : '') +
  'Then propose ' + k + ' distinct variants of extra/changed instructions that might help the agent do this task better:\n' + a.task + '\n' +
  'Each variant: id (short, e.g. v1), rationale, addendum (text only, max ~150 words). ' + NOEDIT,
  {
    label: 'propose', phase: 'Propose', agentType: 'general-purpose', effort: 'low',
    schema: {
      type: 'object',
      properties: {
        variants: {
          type: 'array',
          items: { type: 'object', properties: { id: { type: 'string' }, rationale: { type: 'string' }, addendum: { type: 'string' } }, required: ['id', 'rationale', 'addendum'] },
        },
      },
      required: ['variants'],
    },
  }
)
const variants = ((proposal && proposal.variants) || []).slice(0, k)
log('proposed ' + variants.length + ' variant(s)')

// ---- 2. Probe (baseline + variants, concurrently) ----
phase('Probe')
const base = a.task + '\n\nRules: do not commit, do not push, do not build the app, do not edit .pi/agents/* or .pi/harness-lessons.md. End with a short report: files changed, what was verified.'
const runs = [{ id: 'baseline', prompt: base }].concat(
  variants.map((v) => ({
    id: v.id,
    prompt: base + '\n\n--- Extra instructions for this run (experiment ' + v.id + ') ---\n' + v.addendum + '\n--- end extra instructions ---',
  }))
)
const probes = await parallel(runs.map((r) => async () => {
  const label = 'probe-' + r.id
  const res = await agent(r.prompt, { label, phase: 'Probe', agentType: a.agent, isolation: 'worktree', gate })
  const passed = res !== null && res !== undefined
  log(r.id + ': ' + (passed ? 'gate passed' : 'failed'))
  const rec = { id: r.id, passed, report: passed ? String(res).slice(0, 2000) : '' }
  if (!passed) rec.error = typeof agentError === 'function' ? agentError(label) : 'unknown'
  return rec
}))
const records = probes.filter(Boolean)

// ---- 3. Compose ----
phase('Compose')
let verdict
if (!records.some((p) => p.passed)) {
  verdict = { winner: 'baseline', reasoning: 'All runs failed the gate; nothing to compare.', proposedChange: '', lessons: [], confidence: 'low' }
} else {
  verdict = await agent(
    'You are the judge. Agent: ' + a.agent + '. Task:\n' + a.task + '\n\nVariants:\n' + JSON.stringify(variants) + '\n\nProbe records:\n' + JSON.stringify(records) + '\n\n' +
    'Rules: gate pass/fail outweighs everything; then fewer out-of-scope files / smaller diff; then report quality. ' +
    'Return winner ("baseline" or a variant id), reasoning, proposedChange (text to add/replace in .pi/agents/' + a.agent + '.md, or "" if baseline wins), lessons (short, evidence-backed strings), confidence. ' + NOEDIT,
    {
      label: 'compose', phase: 'Compose', agentType: 'general-purpose', effort: 'medium',
      schema: {
        type: 'object',
        properties: {
          winner: { type: 'string' }, reasoning: { type: 'string' }, proposedChange: { type: 'string' },
          lessons: { type: 'array', items: { type: 'string' } }, confidence: { type: 'string', enum: ['low', 'medium', 'high'] },
        },
        required: ['winner', 'reasoning', 'proposedChange', 'lessons', 'confidence'],
      },
    }
  )
}

return {
  agent: a.agent, task: a.task, k, gate, variants, probes: records, verdict,
  note: 'Nothing was applied. The lead writes this report to proof/harness/ and changes .pi/agents/' + a.agent + '.md only after the owner approves.',
}
