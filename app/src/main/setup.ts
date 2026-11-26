// Startup check: what this computer needs for Iris HQ, with a plain fix for each missing piece.
// Required: the workspace folder and Pi. Optional: the Greek voice (HQ works without it).
import { existsSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import type { SetupItem } from '../contracts'

// The voice app moves into the HQ repo (<hq>/voice); until then it lives in <workspace>/iris-voice.
export function resolveVoiceDir(location: string, hqRoot: string, exists: (path: string) => boolean = existsSync): string {
  const inHq = join(hqRoot, 'voice')
  return exists(join(inHq, 'iris_ipc_bridge.py')) ? inHq : join(location, 'iris-voice')
}

export function setupItems(location: string, piOnPath: boolean, exists: (path: string) => boolean = existsSync, hqRoot = join(location, 'iris-hq')): SetupItem[] {
  const voice = resolveVoiceDir(location, hqRoot, exists), lab = join(voice, 'iris-asr-lab')
  const hasVenv = exists(join(lab, '.venv', 'Scripts', 'python.exe'))
  const hasFp32Model = exists(join(lab, 'models', 'parakeet-greek-fp32', 'encoder-model.onnx.data'))
  const hasFtModel = exists(join(lab, 'models', 'parakeet-greek-ft', 'encoder-model.onnx.data'))
  return [
    { id: 'workspace', required: true, ok: exists(location), label: 'Φάκελος εργασίας',
      fix: `Φτιάξε τον φάκελο ${location} ή όρισε τη μεταβλητή IRIS_HQ_WORKSPACE σε άλλον φάκελο.` },
    { id: 'pi', required: true, ok: piOnPath, label: 'Pi (ο βοηθός στο terminal)',
      fix: 'Εγκατέστησε το Node.js και μετά: npm install -g @earendil-works/pi-coding-agent' },
    { id: 'voice', required: false, ok: exists(join(voice, 'venv', 'Scripts', 'python.exe')) && exists(join(voice, 'iris_ipc_bridge.py')),
      label: 'Φωνή Ίρις (προαιρετική)', fix: `Χρειάζεται τη φωνή Ίρις με το Python περιβάλλον της (venv) στο ${voice}. Χωρίς αυτό το HQ δουλεύει κανονικά, χωρίς φωνή.` },
    { id: 'voice-model', required: false, ok: hasVenv && (hasFp32Model || hasFtModel),
      label: 'Γρήγορο ελληνικό μοντέλο φωνής (προαιρετικό)', fix: `Χρειάζεται το μοντέλο Parakeet στο ${join(lab, 'models', 'parakeet-greek-fp32')} ή ${join(lab, 'models', 'parakeet-greek-ft')} και το περιβάλλον ${join(lab, '.venv')}.` },
  ]
}

export function onPath(command: string): Promise<boolean> {
  return new Promise(done => execFile(process.platform === 'win32' ? 'where.exe' : 'which', [command], { windowsHide: true, timeout: 5000 }, err => done(!err)))
}

export async function checkSetup(location: string, hqRoot: string): Promise<SetupItem[]> {
  return setupItems(location, await onPath('pi'), existsSync, hqRoot)
}
