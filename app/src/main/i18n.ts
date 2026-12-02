// Main-process strings (tray, dialogs, toasts, setup). Iris's spoken voice stays Greek and is not here.
import type { Lang } from '../contracts'

export const el = {
  trayOpen: 'Άνοιγμα Iris HQ', trayVoice: 'Φωνή', trayUpdate: '⬆ Ενημέρωση σε {version}', trayQuit: 'Έξοδος από το Iris HQ', trayLanguage: 'Γλώσσα',
  taskQuitTitle: 'Έξοδος από το Iris HQ', taskQuitDesc: 'Κλείνει πλήρως το Iris HQ',
  bgHint: 'Συνεχίζει στο παρασκήνιο. Για πλήρες κλείσιμο: δεξί κλικ στο εικονίδιο κάτω δεξιά → Έξοδος από το Iris HQ.',
  updateTitle: 'Ενημέρωση σε {version};', updateBody: 'Η εφαρμογή θα κλείσει, θα εγκατασταθεί η νέα έκδοση και θα ανοίξει ξανά. Οι ρυθμίσεις και τα projects σου μένουν.', updateOk: 'Ενημέρωση', updateCancel: 'Άκυρο',
  downloading: 'Κατεβάζω την ενημέρωση {version}…', installing: 'Εγκατάσταση…', updateDone: 'Η ενημέρωση {version} ολοκληρώθηκε',
  updateFailed: 'Η ενημέρωση δεν κατέβηκε.',
  renderGone: 'Το παράθυρο σταμάτησε να ανταποκρίνεται επανειλημμένα.', renderGoneDetail: 'Κλείσε και ξανάνοιξε το Iris HQ.',
  piNotStarted: 'Το Pi δεν ξεκίνησε', noTerminal: 'Δεν υπάρχει ανοιχτό τερματικό στο HQ',
  agentNoInstall: 'Δεν υπάρχει γνωστή εντολή εγκατάστασης για αυτόν τον agent.', agentInstallPiRunning: 'Το Pi τρέχει στο τερματικό. Κλείσε το πρώτα με /quit και ξαναπάτα.',
  needsTitle: '🔔 Χρειάζεται την έγκρισή σου', needsOne: 'Ένα θέμα περιμένει', needsMany: '{n} θέματα περιμένουν',
  piDone: '✓ Το Pi τελείωσε',
  mobileUpdatePiBusy: 'Το Pi δουλεύει τώρα. Δοκίμασε την ενημέρωση όταν τελειώσει.',
  piBusyCmd: 'Το Pi δουλεύει ακόμα — το {cmd} δεν στάλθηκε.', piBusyModel: 'Το Pi δουλεύει ακόμα — η αλλαγή μοντέλου δεν στάλθηκε.', piBusyThink: 'Το Pi δουλεύει ακόμα — η αλλαγή σκέψης δεν στάλθηκε.', piQueued: 'Το Pi δουλεύει — το μήνυμα μπήκε στην ουρά.',
  extInstall: 'Εγκατάσταση', extRemove: 'Αφαίρεση', extCancel: 'Άκυρο', extInstallQ: 'Εγκατάσταση του καθολικού Pi adapter;', extRemoveQ: 'Αφαίρεση του καθολικού Pi adapter;',
  setupWorkspace: 'Φάκελος εργασίας', setupWorkspaceFix: 'Φτιάξε τον φάκελο {location} ή όρισε τη μεταβλητή IRIS_HQ_WORKSPACE σε άλλον φάκελο.',
  setupPi: 'Pi (ο βοηθός στο terminal)', setupPiFix: 'Εγκατέστησε το Node.js και μετά: npm install -g @earendil-works/pi-coding-agent (οδηγίες: https://pi.dev). Το Pi μπορεί να δουλέψει με το Claude ή με άλλα μοντέλα.',
  setupVoice: 'Φωνή Ίρις (προαιρετική)', setupVoiceFix: 'Χρειάζεται τη φωνή Ίρις με το Python περιβάλλον της (venv) στο {voice}. Χωρίς αυτό το HQ δουλεύει κανονικά, χωρίς φωνή.',
  setupModel: 'Γρήγορο ελληνικό μοντέλο φωνής (προαιρετικό)', setupModelFix: 'Χρειάζεται το μοντέλο Parakeet στο {fp32} ή {ft} και το περιβάλλον {venv}.',
}
export const en: typeof el = {
  trayOpen: 'Open Iris HQ', trayVoice: 'Voice', trayUpdate: '⬆ Update to {version}', trayQuit: 'Quit Iris HQ', trayLanguage: 'Language',
  taskQuitTitle: 'Quit Iris HQ', taskQuitDesc: 'Fully closes Iris HQ',
  bgHint: 'Still running in the background. To quit completely: right-click the icon at the bottom right → Quit Iris HQ.',
  updateTitle: 'Update to {version}?', updateBody: 'The app will close, install the new version and open again. Your settings and projects are kept.', updateOk: 'Update', updateCancel: 'Cancel',
  downloading: 'Downloading update {version}…', installing: 'Installing…', updateDone: 'Update {version} finished',
  updateFailed: 'The update could not be downloaded.',
  renderGone: 'The window stopped responding repeatedly.', renderGoneDetail: 'Close and reopen Iris HQ.',
  piNotStarted: 'Pi did not start', noTerminal: 'There is no open terminal in HQ',
  agentNoInstall: 'No known install command for this agent.', agentInstallPiRunning: 'Pi is running in the terminal. Quit it with /quit first, then try again.',
  needsTitle: '🔔 Your approval is needed', needsOne: 'One item is waiting', needsMany: '{n} items are waiting',
  piDone: '✓ Pi finished',
  mobileUpdatePiBusy: 'Pi is working right now. Try the update when it finishes.',
  piBusyCmd: 'Pi is still working — {cmd} was not sent.', piBusyModel: 'Pi is still working — the model change was not sent.', piBusyThink: 'Pi is still working — the thinking change was not sent.', piQueued: 'Pi is working — the message was queued.',
  extInstall: 'Install', extRemove: 'Remove', extCancel: 'Cancel', extInstallQ: 'Install the global Pi adapter?', extRemoveQ: 'Remove the global Pi adapter?',
  setupWorkspace: 'Workspace folder', setupWorkspaceFix: 'Create the folder {location} or set the IRIS_HQ_WORKSPACE variable to another folder.',
  setupPi: 'Pi (the terminal assistant)', setupPiFix: 'Install Node.js, then: npm install -g @earendil-works/pi-coding-agent (details: https://pi.dev). Pi can use Claude or other models.',
  setupVoice: 'Iris voice (optional)', setupVoiceFix: 'Needs the Iris voice with its Python environment (venv) in {voice}. Without it HQ works normally, just without voice.',
  setupModel: 'Fast Greek voice model (optional)', setupModelFix: 'Needs the Parakeet model in {fp32} or {ft} and the environment {venv}.',
}
export type Key = keyof typeof el
export const dictionaries: Record<Lang, Record<Key, string>> = { el, en }

export function t(lang: Lang, key: Key, vars: Record<string, string | number> = {}): string {
  const s = (dictionaries[lang] ?? el)[key] ?? el[key]
  return s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m))
}
