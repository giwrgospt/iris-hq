import { useCallback, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { parsePairInput } from './mobile-key'

type Task = { id: string; title: string; owner?: string; status: string }
type Board = {
  project: { slug: string; name: string } | null
  plan: { title: string; status: string; tasks: Task[] } | null
  tasks: Task[]
  approvals: { id: string; title: string; risk?: string; reason?: string }[]
  agents: { name: string; state: string; task?: string }[]
  question?: PiQuestion | null
}
type PiQuestion = { id: string; questions: { question: string; header: string; multiSelect: boolean; options: { label: string; description: string }[] }[] }
type Reply = { ts: number | string; text: string }
type Status = { lang?: 'el' | 'en'; pi: { attached: boolean; running: boolean }; voice: { enabled: boolean; running: boolean } }
type Tab = 'board' | 'approvals' | 'iris'
type Lang = 'el' | 'en'
const M = {
  el: { noReply: 'Το HQ δεν απαντά (είναι ανοιχτό το PC;)', reauth: 'Χρειάζεται νέα σύνδεση: άνοιξε τον σύνδεσμο σύζευξης από Ρυθμίσεις → Κινητό στο PC.', tooMany: 'Πολλές λάθος προσπάθειες, δοκίμασε σε λίγο.', errN: 'Σφάλμα ',
    failed: 'Αποτυχία: ', unknown: 'άγνωστο', status: 'Κατάσταση', piOn: 'Pi: τρέχει', piOff: 'Pi: κλειστό', opening: 'Ανοίγει…', openPi: 'Άνοιξε το Pi', noTerm: 'Δεν υπάρχει ανοιχτό τερματικό στο HQ', voiceOn: 'Φωνή: ON', voiceOff: 'Φωνή: OFF', voiceClosed: 'Η φωνή είναι κλειστή (εξοικονόμηση RAM)',
    noProject: 'Χωρίς project', plan: 'Πλάνο', state: 'Κατάσταση: ', tasks: 'Εργασίες', noTasks: 'Καμία εργασία.', agents: 'Πράκτορες', noAgents: 'Κανένας.',
    comment: 'Σχόλιο', approve: 'Έγκριση', approveAll: 'Έγκριση όλων', changes: 'Αλλαγές', reject: 'Απόρριψη', sent: 'Εστάλη: ', approvals: 'Εγκρίσεις', nothing: 'Τίποτα προς έγκριση.', planP: 'Πλάνο: ',
    question: 'Ερώτηση', sendIris: 'Να σταλεί στον Iris;', sentOk: 'Στάλθηκε', shot: '📷 Screenshot', shotPick: 'Επιλογή screenshot', shotSend: 'Στείλε', shotCancel: 'Άκυρο', shotSending: 'Στέλνεται…', shotOk: 'Στάλθηκε στο Pi ✓', shotType: 'Μόνο PNG, JPEG ή WebP.', shotBig: 'Η εικόνα είναι μεγαλύτερη από 8 MB.', shotBad: 'Μη έγκυρη εικόνα.', shotRead: 'Αποτυχία ανάγνωσης αρχείου.', shotPrev: 'Προεπισκόπηση screenshot', piNotRunning: 'Το Pi δεν τρέχει', message: 'Μήνυμα', send: 'Αποστολή', lastReplies: 'Τελευταίες απαντήσεις', noReplies: 'Καμία απάντηση.',
    badLink: 'Μη έγκυρος σύνδεσμος ή κλειδί.',
    keyRejected: 'Το κλειδί δεν δέχτηκε — πάρε νέο σύνδεσμο από το PC.',
    board: 'Πίνακας',
    pairH: 'Σύζευξη',
    pairHelp: 'Επικόλλησε τον σύνδεσμο σύζευξης ή το κλειδί (PC: Ρυθμίσεις → Κινητό → Αντιγραφή).',
    pairAria: 'Σύνδεσμος σύζευξης ή κλειδί',
    connect: 'Σύνδεση',
    retry: 'Δοκίμασε ξανά',
    loading: 'Φόρτωση…',
    sections: 'Ενότητες',
    pending: ' εκκρεμείς',
    locale: 'el-GR',
    newVer: 'Νέα έκδοση {v} διαθέσιμη',
    update: 'Ενημέρωση',
    updConfirm: 'Θα κλείσει το Pi και η φωνή. Συνέχεια;',
    updating: 'Ενημερώνεται… η σελίδα θα ξανασυνδεθεί μόνη της',
    updTimeout: 'Η ενημέρωση άργησε· δοκίμασε να ανανεώσεις τη σελίδα.' },
  en: { noReply: 'HQ is not responding (is the PC on?)', reauth: 'Needs a new connection: open the pairing link from Settings → Phone on the PC.', tooMany: 'Too many wrong attempts, try again shortly.', errN: 'Error ',
    failed: 'Failed: ', unknown: 'unknown', status: 'Status', piOn: 'Pi: running', piOff: 'Pi: stopped', opening: 'Opening…', openPi: 'Open Pi', noTerm: 'No terminal is open in HQ', voiceOn: 'Voice: ON', voiceOff: 'Voice: OFF', voiceClosed: 'Voice is off (saves RAM)',
    noProject: 'No project', plan: 'Plan', state: 'Status: ', tasks: 'Tasks', noTasks: 'No tasks.', agents: 'Agents', noAgents: 'None.',
    comment: 'Comment', approve: 'Approve', approveAll: 'Approve all', changes: 'Changes', reject: 'Reject', sent: 'Sent: ', approvals: 'Approvals', nothing: 'Nothing to approve.', planP: 'Plan: ',
    question: 'Question', sendIris: 'Send to Iris?', sentOk: 'Sent', shot: '📷 Screenshot', shotPick: 'Choose screenshot', shotSend: 'Send', shotCancel: 'Cancel', shotSending: 'Sending…', shotOk: 'Sent to Pi ✓', shotType: 'PNG, JPEG or WebP only.', shotBig: 'The image is larger than 8 MB.', shotBad: 'Invalid image.', shotRead: 'Could not read the file.', shotPrev: 'Screenshot preview', piNotRunning: 'Pi is not running', message: 'Message', send: 'Send', lastReplies: 'Latest replies', noReplies: 'No replies.',
    badLink: 'Invalid link or key.', keyRejected: 'The key was not accepted — get a new link from the PC.', board: 'Board', pairH: 'Pairing', pairHelp: 'Paste the pairing link or key (PC: Settings → Phone → Copy).', pairAria: 'Pairing link or key', connect: 'Connect', retry: 'Try again', loading: 'Loading…', sections: 'Sections', pending: ' pending', locale: 'en-GB', newVer: 'New version {v} available', update: 'Update', updConfirm: 'Pi and voice will close. Continue?', updating: 'Updating… the page will reconnect by itself', updTimeout: 'The update is taking long; try reloading the page.' },
} as const
let cur: Lang = 'el'
const T = (k: keyof typeof M.el): string => M[cur][k]

const KEY = 'iris-key'
if (location.hash.startsWith('#k=')) {
  try { localStorage.setItem(KEY, decodeURIComponent(location.hash.slice(3))) } catch { /* ignore */ }
  history.replaceState(null, '', location.pathname + location.search)
}

class AuthError extends Error { constructor(public status: 401 | 429, m: string) { super(m) } }

async function call<T>(path: string, body?: unknown): Promise<T> {
  let r: Response
  try {
    r = await fetch(path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: 'Bearer ' + (localStorage.getItem(KEY) ?? ''), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body)
    })
  } catch { throw new Error(T('noReply')) }
  if (r.status === 401) throw new AuthError(401, T('reauth'))
  if (r.status === 429) throw new AuthError(429, T('tooMany'))
  if (!r.ok) throw new Error(T('errN') + r.status)
  return r.json() as Promise<T>
}

const css = `
*{box-sizing:border-box}
body{color:#e8eaf0;font:16px/1.4 -apple-system,system-ui,sans-serif;-webkit-text-size-adjust:100%}
.app{min-height:100vh;padding:env(safe-area-inset-top) env(safe-area-inset-right) calc(72px + env(safe-area-inset-bottom)) env(safe-area-inset-left)}
main{padding:16px}
h1{font-size:22px;margin:0 0 12px}h2{font-size:17px;margin:20px 0 8px;color:#9aa3b8}
.card{background:#161a24;border-radius:12px;padding:12px;margin-bottom:8px}
.err{background:#4a1d24;color:#ffd7db;border-radius:12px;padding:12px;margin-bottom:12px}
.ok{color:#8fe3a8}
button{min-height:44px;min-width:44px;border:0;border-radius:10px;background:#3b5bdb;color:#fff;font-size:16px;padding:0 16px}
button:disabled{opacity:.5}
button.warn{background:#a33}button.alt{background:#555d73}
textarea{width:100%;min-height:110px;border-radius:10px;border:1px solid #333b4f;background:#0f121a;color:#e8eaf0;font-size:16px;padding:10px}
.row{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px}
nav{position:fixed;left:0;right:0;bottom:0;display:flex;background:#10131b;border-top:1px solid #262c3b;padding-bottom:env(safe-area-inset-bottom)}
nav button{flex:1;border-radius:0;background:none;min-height:56px;color:#9aa3b8}
nav button[aria-current=page]{color:#fff;font-weight:700}
.badge{background:#e03131;color:#fff;border-radius:10px;padding:1px 7px;margin-left:6px;font-size:13px}
small{color:#9aa3b8}
input{width:100%;min-height:44px;border-radius:10px;border:1px solid #333b4f;background:#0f121a;color:#e8eaf0;font-size:16px;padding:0 10px}
`

function StatusBar({ s, refresh }: { s: Status; refresh: () => Promise<unknown> }) {
  const [busy, setBusy] = useState<'' | 'pi' | 'voice'>('')
  const [msg, setMsg] = useState('')
  const act = async (kind: 'pi' | 'voice') => {
    setBusy(kind); setMsg('')
    try {
      const r = kind === 'pi'
        ? await call<{ ok: boolean; error?: string }>('/api/pi/start', {})
        : await call<{ ok: boolean; error?: string }>('/api/voice', { enabled: !s.voice.enabled })
      if (!r.ok) setMsg(T('failed') + (r.error ?? T('unknown')))
    } catch (e) { setMsg((e as Error).message) }
    try { await refresh() } finally { setBusy('') }
  }
  return <section className="card" aria-label={T('status')}>
    <div className="row" style={{ alignItems: 'center', marginTop: 0 }}>
      <strong>{s.pi.running ? T('piOn') : T('piOff')}</strong>
      {!s.pi.running && s.pi.attached && <button disabled={busy !== ''} onClick={() => void act('pi')}>{busy === 'pi' ? T('opening') : T('openPi')}</button>}
      {!s.pi.running && !s.pi.attached && <small>{T('noTerm')}</small>}
    </div>
    <div className="row" style={{ alignItems: 'center' }}>
      <button className={s.voice.enabled ? undefined : 'alt'} aria-pressed={s.voice.enabled} disabled={busy !== ''} onClick={() => void act('voice')}>{s.voice.enabled ? T('voiceOn') : T('voiceOff')}</button>
    </div>
    {!s.voice.enabled && <small>{T('voiceClosed')}</small>}
    <p role="status" className="ok" style={{ margin: msg ? '8px 0 0' : 0 }}>{msg}</p>
  </section>
}

function BoardView({ b }: { b: Board }) {
  const groups = new Map<string, Task[]>()
  for (const t of b.tasks) groups.set(t.status, [...(groups.get(t.status) ?? []), t])
  return <>
    <h1>{b.project?.name ?? T('noProject')}</h1>
    {b.plan && <section className="card" aria-label={T('plan')}><strong>{b.plan.title}</strong><br /><small>{T('state')}{b.plan.status}</small></section>}
    <h2>{T('tasks')}</h2>
    {b.tasks.length === 0 && <p><small>{T('noTasks')}</small></p>}
    {[...groups].map(([s, ts]) => <section key={s} aria-label={s}>
      <h2>{s} ({ts.length})</h2>
      {ts.map(t => <div className="card" key={t.id}>{t.title}{t.owner && <><br /><small>{t.owner}</small></>}</div>)}
    </section>)}
    <h2>{T('agents')}</h2>
    {b.agents.length === 0 && <p><small>{T('noAgents')}</small></p>}
    {b.agents.map(a => <div className="card" key={a.name}><strong>{a.name}</strong> — {a.state}{a.task && <><br /><small>{a.task}</small></>}</div>)}
  </>
}

function Question({ q }: { q: PiQuestion }) {
  const [sel, setSel] = useState<number[][]>([])
  const [busy, setBusy] = useState(false)
  const [res, setRes] = useState('')
  const [done, setDone] = useState(false)
  useEffect(() => { setSel([]); setBusy(false); setRes(''); setDone(false) }, [q.id])
  const instant = q.questions.length === 1 && !q.questions[0].multiSelect
  const submit = async (picked: number[][]) => {
    setBusy(true); setRes('')
    try {
      const r = await call<{ ok: boolean; error?: string }>('/api/answer', { id: q.id, answers: picked.map((optionIndexes, questionIndex) => ({ questionIndex, optionIndexes })) })
      if (r.ok) setDone(true); else setRes(T('failed') + (r.error ?? T('unknown')))
    } catch (e) { setRes((e as Error).message) } finally { setBusy(false) }
  }
  const tap = (qi: number, oi: number) => {
    if (instant) { void submit([[oi]]); return }
    const multi = q.questions[qi].multiSelect
    const next = q.questions.map((_, i) => sel[i] ?? [])
    const cur = next[qi]
    next[qi] = multi ? (cur.includes(oi) ? cur.filter(x => x !== oi) : [...cur, oi]) : [oi]
    setSel(next)
  }
  const ready = q.questions.every((_, i) => (sel[i] ?? []).length > 0)
  return <section className="card" aria-label={T('question')}>
    <h1>{T('question')}</h1>
    {q.questions.map((it, qi) => <div key={qi} style={{ marginBottom: 10 }}>
      {it.header && <small style={{ opacity: 0.8 }}>{it.header}</small>}
      <div><strong>{it.question}</strong></div>
      {it.options.map((o, oi) => {
        const on = (sel[qi] ?? []).includes(oi)
        return <button key={oi} type="button" aria-pressed={instant ? undefined : on} className={on ? undefined : 'alt'} disabled={busy || done}
          style={{ display: 'block', width: '100%', minHeight: 48, marginTop: 6, textAlign: 'left' }} onClick={() => tap(qi, oi)}>
          <strong>{o.label}</strong>{o.description && <><br /><small>{o.description}</small></>}
        </button>
      })}
    </div>)}
    {!instant && <button type="button" style={{ minHeight: 48 }} disabled={busy || done || !ready} onClick={() => void submit(q.questions.map((_, i) => sel[i] ?? []))}>{T('send')}</button>}
    <p role="status" aria-live="polite" className="ok">{done ? T('sentOk') : res}</p>
  </section>
}

function Decide({ kind, id, title, extra }: { kind: 'plan' | 'approval'; id?: string; title: string; extra?: string }) {
  const [note, setNote] = useState('')
  const [res, setRes] = useState('')
  const [busy, setBusy] = useState(false)
  const send = async (decision: 'approve' | 'changes' | 'reject', label: string) => {
    if (!confirm(label + (cur === 'el' ? ';' : '?'))) return
    setBusy(true)
    try {
      const r = await call<{ ok: boolean; error?: string }>('/api/decide', { kind, id, decision, note })
      setRes(r.ok ? T('sent') + label : T('failed') + (r.error ?? T('unknown')))
    } catch (e) { setRes((e as Error).message) } finally { setBusy(false) }
  }
  return <section className="card" aria-label={title}>
    <strong>{title}</strong>{extra && <><br /><small>{extra}</small></>}
    <label style={{ display: 'block', marginTop: 8 }}>{T('comment')}
      <textarea maxLength={500} value={note} onChange={e => setNote(e.target.value)} style={{ minHeight: 70 }} />
    </label>
    <div className="row">
      <button disabled={busy} onClick={() => void send('approve', T('approve'))}>{T('approve')}</button>
      <button className="alt" disabled={busy} onClick={() => void send('changes', T('changes'))}>{T('changes')}</button>
      <button className="warn" disabled={busy} onClick={() => void send('reject', T('reject'))}>{T('reject')}</button>
    </div>
    <p role="status" className="ok">{res}</p>
  </section>
}

function ApproveAll({ n }: { n: number }) {
  const [res, setRes] = useState('')
  const [busy, setBusy] = useState(false)
  const label = T('approveAll') + ' (' + n + ')'
  const send = async () => {
    if (!confirm(label + (cur === 'el' ? ';' : '?'))) return
    setBusy(true)
    try {
      const r = await call<{ ok: boolean; count?: number; error?: string }>('/api/decide', { kind: 'all-approvals', decision: 'approve', note: '' })
      setRes(r.ok ? T('sent') + T('approveAll') + (r.count != null ? ' (' + r.count + ')' : '') : T('failed') + (r.error ?? T('unknown')))
    } catch (e) { setRes((e as Error).message) } finally { setBusy(false) }
  }
  return <section className="card" aria-label={label}>
    <button disabled={busy} onClick={() => void send()}>{label}</button>
    <p role="status" className="ok">{res}</p>
  </section>
}

function Approvals({ b }: { b: Board }) {
  const plan = b.plan?.status === 'awaiting-approval'
  return <>
    <h1>{T('approvals')}</h1>
    {b.approvals.length >= 2 && <ApproveAll n={b.approvals.length} />}
    {!plan && b.approvals.length === 0 && <p><small>{T('nothing')}</small></p>}
    {plan && <Decide kind="plan" title={T('planP') + b.plan!.title} />}
    {b.approvals.map(a => <Decide key={a.id} kind="approval" id={a.id} title={a.title} extra={[a.risk, a.reason].filter(Boolean).join(' · ')} />)}
  </>
}

const SHOT_TYPES = ['image/png', 'image/jpeg', 'image/webp']
function Shot({ text, onSent }: { text: string; onSent: () => void }) {
  const [file, setFile] = useState<File | null>(null)
  const [url, setUrl] = useState('')
  const [res, setRes] = useState('')
  const [busy, setBusy] = useState(false)
  const clear = () => { setFile(null); setUrl('') }
  const pick = (f: File | undefined) => {
    setRes('')
    if (!f) return
    if (!SHOT_TYPES.includes(f.type)) { clear(); setRes(T('shotType')); return }
    if (f.size > 8 * 1024 * 1024) { clear(); setRes(T('shotBig')); return }
    const fr = new FileReader()
    fr.onload = () => { setFile(f); setUrl(String(fr.result)) }
    fr.onerror = () => { clear(); setRes(T('shotRead')) }
    fr.readAsDataURL(f)
  }
  const send = async () => {
    if (!file || !url) return
    setBusy(true); setRes(T('shotSending'))
    try {
      const data = url
      const caption = text.trim().slice(0, 500)
      const r = await call<{ ok: boolean; injected: boolean; reason?: string }>('/api/image', caption ? { data, caption } : { data })
      if (r.ok && r.injected) { setRes(T('shotOk')); clear(); if (caption) onSent() } else setRes(T('piNotRunning') + (r.reason ? ' (' + r.reason + ')' : ''))
    } catch (e) {
      const m = (e as Error).message
      setRes(m === T('errN') + 413 ? T('shotBig') : m === T('errN') + 400 ? T('shotBad') : m)
    } finally { setBusy(false) }
  }
  return <div style={{ marginTop: 8 }}>
    <input id="shot-file" type="file" accept="image/png,image/jpeg,image/webp" aria-label={T('shotPick')} hidden onChange={e => { pick(e.target.files?.[0]); e.target.value = '' }} />
    <div className="row" style={{ alignItems: 'center' }}>
      <button className="alt" style={{ minHeight: 44 }} disabled={busy} onClick={() => document.getElementById('shot-file')?.click()}>{T('shot')}</button>
    </div>
    {file && <div className="row" style={{ alignItems: 'center' }}>
      <img src={url} alt={T('shotPrev')} style={{ height: 56, maxWidth: 96, objectFit: 'cover', borderRadius: 6 }} />
      <small>{(file.size / 1024).toFixed(0)} KB</small>
      <button style={{ minHeight: 44 }} disabled={busy} onClick={() => void send()}>{T('shotSend')}</button>
      <button className="alt" style={{ minHeight: 44 }} disabled={busy} onClick={() => { clear(); setRes('') }}>{T('shotCancel')}</button>
    </div>}
    <p role="status" aria-live="polite" className="ok">{res}</p>
  </div>
}

function Iris({ replies }: { replies: Reply[] }) {
  const [text, setText] = useState('')
  const [res, setRes] = useState('')
  const [busy, setBusy] = useState(false)
  const send = async () => {
    if (!text.trim() || !confirm(T('sendIris'))) return
    setBusy(true)
    try {
      const r = await call<{ ok: boolean; injected: boolean; reason?: string }>('/api/message', { text })
      if (r.ok && r.injected) { setRes(T('sentOk')); setText('') } else setRes(T('piNotRunning') + (r.reason ? ' (' + r.reason + ')' : ''))
    } catch (e) { setRes((e as Error).message) } finally { setBusy(false) }
  }
  return <>
    <h1>Iris</h1>
    <label>{T('message')}
      <textarea maxLength={2000} value={text} onChange={e => setText(e.target.value)} />
    </label>
    <div className="row" style={{ alignItems: 'center' }}>
      <button disabled={busy || !text.trim()} onClick={() => void send()}>{T('send')}</button>
      <small>{text.length}/2000</small>
    </div>
    <p role="status" className="ok">{res}</p>
    <Shot text={text} onSent={() => setText('')} />
    <h2>{T('lastReplies')}</h2>
    {replies.length === 0 && <p><small>{T('noReplies')}</small></p>}
    {replies.map((r, i) => <div className="card" key={i}><small>{new Date(r.ts).toLocaleString(T('locale'))}</small><div style={{ whiteSpace: 'pre-wrap' }}>{r.text}</div></div>)}
  </>
}

function Updater({ mode }: { mode: string }) {
  const [info, setInfo] = useState<{ current: string; available: string | null } | null>(null)
  const [state, setState] = useState<'' | 'sending' | 'updating'>('')
  const [msg, setMsg] = useState('')
  useEffect(() => {
    if (mode !== 'ok' || state === 'updating') return
    const f = () => { call<{ current: string; available: string | null }>('/api/update').then(setInfo, () => { /* keep last */ }) }
    f()
    const t = setInterval(f, 120000)
    return () => clearInterval(t)
  }, [mode, state])
  useEffect(() => {
    if (state !== 'updating') return
    const before = info?.current
    let failed = false
    const end = Date.now() + 180000
    const t = setInterval(() => {
      if (Date.now() > end) { clearInterval(t); setState(''); setMsg(T('updTimeout')); return }
      call<{ current: string }>('/api/update').then(r => {
        if (failed || r.current !== before) { clearInterval(t); location.reload() }
      }, () => { failed = true })
    }, 3000)
    return () => clearInterval(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state])
  const go = async () => {
    if (!window.confirm(T('updConfirm'))) return
    setState('sending'); setMsg('')
    try {
      const r = await call<{ ok: boolean; error?: string }>('/api/update', {})
      if (r.ok) setState('updating')
      else { setState(''); setMsg(T('failed') + (r.error ?? T('unknown'))) }
    } catch (e) { setState(''); setMsg((e as Error).message) }
  }
  if (state === 'updating') return <section className="card" role="status" aria-live="polite">{T('updating')}</section>
  if (!info?.available && !msg) return null
  return <section className="card" aria-label={T('update')}>
    {info?.available && <div className="row" style={{ alignItems: 'center', marginTop: 0 }}>
      <strong>{T('newVer').replace('{v}', info.available)}</strong>
      <button disabled={state === 'sending'} onClick={() => void go()}>{T('update')}</button>
    </div>}
    <div role="status" aria-live="polite">{msg && <small>{msg}</small>}</div>
  </section>
}

function App() {
  const [tab, setTab] = useState<Tab>('board')
  const [board, setBoard] = useState<Board | null>(null)
  const [replies, setReplies] = useState<Reply[]>([])
  const [err, setErr] = useState('')
  const [status, setStatus] = useState<Status | null>(null)
  const [mode, setMode] = useState<'ok' | 'pair' | 'blocked'>(() => localStorage.getItem(KEY) ? 'ok' : 'pair')
  const [, setLangState] = useState<Lang>('el')
  const [pairText, setPairText] = useState('')
  const [pairErr, setPairErr] = useState('')
  const load = useCallback(async (): Promise<boolean> => {
    try {
      const [b, r] = await Promise.all([call<Board>('/api/board'), call<{ replies: Reply[] }>('/api/replies')])
      setBoard(b); setReplies(r.replies); setErr(''); setMode('ok')
      call<Status>('/api/status').then(st => {
        setStatus(st)
        const l: Lang = st.lang === 'en' ? 'en' : 'el'
        cur = l; document.documentElement.lang = l; setLangState(l)
      }, () => setStatus(null))
      return true
    } catch (e) {
      if (e instanceof AuthError && e.status === 401) { setMode('pair'); setErr('') }
      else if (e instanceof AuthError) { setMode('blocked'); setErr(e.message) }
      else setErr((e as Error).message)
      return false
    }
  }, [])
  const pair = async (ev: { preventDefault(): void }) => {
    ev.preventDefault()
    const key = parsePairInput(pairText)
    if (!key) { setPairErr(T('badLink')); return }
    localStorage.setItem(KEY, key)
    setPairText(''); setPairErr('')
    try {
      await Promise.all([call<Board>('/api/board').then(setBoard), call<{ replies: Reply[] }>('/api/replies').then(r => setReplies(r.replies))])
      setErr(''); setMode('ok')
    } catch (e) {
      if (e instanceof AuthError && e.status === 429) { setMode('blocked'); setErr(e.message) }
      else if (e instanceof AuthError) setPairErr(T('keyRejected'))
      else setPairErr((e as Error).message)
    }
  }
  useEffect(() => {
    if (mode !== 'ok') return
    void load()
    const v = () => { if (document.visibilityState === 'visible') void load() }
    const t = setInterval(v, 5000)
    document.addEventListener('visibilitychange', v)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', v) }
  }, [load, mode])
  const count = board ? board.approvals.length + (board.plan?.status === 'awaiting-approval' ? 1 : 0) : 0
  const tabs: [Tab, string][] = [['board', T('board')], ['approvals', T('approvals')], ['iris', 'Iris']]
  if (mode === 'pair') return <div className="app">
    <style>{css}</style>
    <main>
      <h1>{T('pairH')}</h1>
      <p>{T('pairHelp')}</p>
      <form onSubmit={e => void pair(e)}>
        <input type="text" aria-label={T('pairAria')} autoComplete="off" autoCapitalize="off" spellCheck={false} value={pairText} onChange={e => setPairText(e.target.value)} />
        {pairErr && <div className="err" role="alert" style={{ marginTop: 8 }}>{pairErr}</div>}
        <div className="row"><button type="submit">{T('connect')}</button></div>
      </form>
    </main>
  </div>
  if (mode === 'blocked') return <div className="app">
    <style>{css}</style>
    <main>
      <div className="err" role="alert">{err}</div>
      <button onClick={() => void load()}>{T('retry')}</button>
    </main>
  </div>
  return <div className="app">
    <style>{css}</style>
    <main>
      {err && <div className="err" role="alert">{err}</div>}
      <Updater mode={mode} />
      {status && <StatusBar s={status} refresh={load} />}
      {board?.question && <Question q={board.question} />}
      {tab === 'board' && board && <BoardView b={board} />}
      {tab === 'approvals' && board && <Approvals b={board} />}
      {tab === 'iris' && <Iris replies={replies} />}
      {!board && !err && tab !== 'iris' && <p>{T('loading')}</p>}
    </main>
    <nav aria-label={T('sections')}>
      {tabs.map(([k, l]) => <button key={k} aria-current={tab === k ? 'page' : undefined} onClick={() => setTab(k)}>
        {l}{k === 'approvals' && count > 0 && <span className="badge" aria-label={count + T('pending')}>{count}</span>}
      </button>)}
    </nav>
  </div>
}

createRoot(document.getElementById('root')!).render(<App />)
