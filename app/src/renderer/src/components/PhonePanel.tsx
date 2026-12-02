import { useCallback, useEffect, useState } from 'react'
import type { MobileStatus, RemoteStatus } from '../../../contracts'
import {useLang} from '../i18n'

const D={
 el:{copied:'Αντιγράφηκε',copyFail:'Η αντιγραφή απέτυχε',rotateQ:'Νέο κλειδί; Το τρέχον κινητό θα χρειαστεί νέα σύζευξη.',rotated:'Δημιουργήθηκε νέο κλειδί',
  tsMissing:'Εγκατέστησε το Tailscale σε PC και iPhone με τον ίδιο λογαριασμό',tsStopped:'Το Tailscale είναι σταματημένο',tsServing:'Το Tailscale σερβίρει τη σελίδα',
  mobileH:'Σελίδα κινητού',mobileToggle:'Σελίδα κινητού (Tailscale)',error:'Σφάλμα:',pairUrl:'Σύνδεσμος σύζευξης',pairWarn:"Ο σύνδεσμος περιέχει το μυστικό κλειδί — στείλ' τον μόνο στο δικό σου κινητό",copy:'Αντιγραφή',newKey:'Νέο κλειδί',safari:'Άνοιξε τον σύνδεσμο στο Safari του iPhone → Κοινοποίηση → Προσθήκη στην αρχική οθόνη',
  testSent:'Η δοκιμαστική ειδοποίηση στάλθηκε',failed:'Αποτυχία: ',unknownErr:'άγνωστο σφάλμα',phoneH:'Κινητό',notif:'Ειδοποιήσεις στο κινητό',connected:'Συνδεδεμένο',offline:'Χωρίς σύνδεση',subUrl:'Σύνδεσμος εγγραφής',testBtn:'Δοκιμαστική ειδοποίηση',
  s1:'Κατέβασε το ntfy από το App Store.',s2:'Πάτα + και γράψε τον σύνδεσμο (ή μόνο το topic).',s3:'Πάτα “Δοκιμαστική ειδοποίηση”.',privacy:'Οι τίτλοι των εγκρίσεων περνούν από τον δημόσιο ntfy.sh. Κράτα τον σύνδεσμο μυστικό.'},
 en:{copied:'Copied',copyFail:'Copy failed',rotateQ:'New key? The current phone will need to pair again.',rotated:'New key created',
  tsMissing:'Install Tailscale on your PC and iPhone with the same account',tsStopped:'Tailscale is stopped',tsServing:'Tailscale is serving the page',
  mobileH:'Phone page',mobileToggle:'Phone page (Tailscale)',error:'Error:',pairUrl:'Pairing link',pairWarn:'The link contains the secret key — send it only to your own phone',copy:'Copy',newKey:'New key',safari:'Open the link in Safari on your iPhone → Share → Add to Home Screen',
  testSent:'Test notification sent',failed:'Failed: ',unknownErr:'unknown error',phoneH:'Phone',notif:'Phone notifications',connected:'Connected',offline:'Offline',subUrl:'Subscription link',testBtn:'Test notification',
  s1:'Download ntfy from the App Store.',s2:'Tap + and enter the link (or just the topic).',s3:'Tap “Test notification”.',privacy:'Approval titles pass through the public ntfy.sh. Keep the link secret.'},
}

const focus = { outlineOffset: 2 }

function MobilePage() {
  const d = D[useLang().lang]
  const api = window.api.mobile
  const [st, setSt] = useState<MobileStatus | null>(null)
  const [msg, setMsg] = useState('')
  const refresh = useCallback(() => { api.get().then(setSt, () => {}) }, [])
  useEffect(() => { refresh(); const t = setInterval(refresh, 10000); return () => clearInterval(t) }, [refresh])
  const toggle = async (v: boolean) => { try { setSt(await api.set(v)) } catch (e) { setMsg(String(e)) } }
  const copy = async () => { try { await navigator.clipboard.writeText(st!.pairUrl!); setMsg(d.copied) } catch { setMsg(d.copyFail) } }
  const rotate = async () => {
    if (!confirm(d.rotateQ)) return
    try { setSt(await api.rotateKey()); setMsg(d.rotated) } catch (e) { setMsg(String(e)) }
  }
  const ts = !st ? '' : st.tailscale === 'missing' ? d.tsMissing
    : st.tailscale === 'stopped' ? d.tsStopped : d.tsServing
  return <div style={{ marginTop: 16 }} role="group" aria-labelledby="mobile-h">
    <h3 id="mobile-h">{d.mobileH}</h3>
    <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
      <input type="checkbox" checked={!!st?.enabled} disabled={!st} onChange={e => void toggle(e.target.checked)} style={focus} />
      {d.mobileToggle}
    </label>
    {st?.enabled && <>
      <p>{ts}</p>
      {st.lastError && <p role="alert">{d.error} {st.lastError}</p>}
      {st.pairUrl && <>
        <p><label>{d.pairUrl} <input readOnly value={st.pairUrl} style={{ width: '100%' }} onFocus={e => e.currentTarget.select()} /></label></p>
        <p><small>{d.pairWarn}</small></p>
        <button type="button" onClick={() => void copy()}>{d.copy}</button>{' '}
      </>}
      <button type="button" onClick={() => void rotate()}>{d.newKey}</button>
      <ol><li>{d.safari}</li></ol>
      <p role="status">{msg}</p>
    </>}
  </div>
}

export function PhonePanel() {
  const d = D[useLang().lang]
  const [st, setSt] = useState<RemoteStatus | null>(null)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const api = window.api.remote
  const refresh = useCallback(() => { api.get().then(setSt, () => {}) }, [])
  useEffect(() => { refresh(); const t = setInterval(refresh, 10000); return () => clearInterval(t) }, [refresh])

  const toggle = async (v: boolean) => { try { setSt(await api.set(v)) } catch (e) { setMsg(String(e)) } }
  const copy = async () => { try { await navigator.clipboard.writeText(st!.subscribeUrl); setMsg(d.copied) } catch { setMsg(d.copyFail) } }
  const test = async () => {
    setBusy(true)
    try { const r = await api.test(); setMsg(r.ok ? d.testSent : d.failed + (r.error ?? d.unknownErr)) }
    catch (e) { setMsg(d.failed + String(e)) } finally { setBusy(false) }
  }

  return <section className="panel rich" aria-labelledby="phone-h">
    <h2 id="phone-h">{d.phoneH}</h2>
    <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
      <input type="checkbox" checked={!!st?.enabled} disabled={!st} onChange={e => void toggle(e.target.checked)} style={focus} />
      {d.notif}
    </label>
    {st?.enabled && <>
      <p>{st.connected ? d.connected : d.offline}{!st.connected && st.lastError ? ': ' + st.lastError : ''}</p>
      <p><label>{d.subUrl} <input readOnly value={st.subscribeUrl} style={{ width: '100%' }} onFocus={e => e.currentTarget.select()} /></label></p>
      <button type="button" onClick={() => void copy()}>{d.copy}</button>{' '}
      <button type="button" disabled={busy} onClick={() => void test()}>{d.testBtn}</button>
      <ol><li>{d.s1}</li><li>{d.s2}</li><li>{d.s3}</li></ol>
      <p role="status">{msg}</p>
    </>}
    <MobilePage />
    <p><small>{d.privacy}</small></p>
  </section>
}
