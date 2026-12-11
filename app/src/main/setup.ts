// Startup check: what this computer needs for Iris HQ, with a plain fix for each missing piece.
// Required: the workspace folder and Pi. Optional: the Greek voice (HQ works without it).
import { existsSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { t } from './i18n'
import type { Lang, SetupItem } from '../contracts'

// The voice app moves into the HQ repo (<hq>/voice); until then it lives in <workspace>/iris-voice.
export function resolveVoiceDir(location: string, hqRoot: string, exists: (path: string) => boolean = existsSync): string {
  const inHq = join(hqRoot, 'voice')
  return exists(join(inHq, 'iris_ipc_bridge.py')) ? inHq : join(location, 'iris-voice')
}

const venvPython = (dir: string, win = process.platform === 'win32') => win ? join(dir, 'Scripts', 'python.exe') : join(dir, 'bin', 'python3')
export function setupItems(location: string, piOnPath: boolean, exists: (path: string) => boolean = existsSync, hqRoot = join(location, 'iris-hq'), lang: Lang = 'el'): SetupItem[] {
  const voice = resolveVoiceDir(location, hqRoot, exists), lab = join(voice, 'iris-asr-lab')
  const hasVenv = exists(venvPython(join(lab, '.venv')))
  const hasFp32Model = exists(join(lab, 'models', 'parakeet-greek-fp32', 'encoder-model.onnx.data'))
  const hasFtModel = exists(join(lab, 'models', 'parakeet-greek-ft', 'encoder-model.onnx.data'))
  return [
    { id: 'workspace', required: true, ok: exists(location), label: t(lang, 'setupWorkspace'),
      fix: t(lang, 'setupWorkspaceFix', { location }) },
    { id: 'pi', required: true, ok: piOnPath, label: t(lang, 'setupPi'),
      fix: t(lang, 'setupPiFix') },
    { id: 'voice', required: false, ok: exists(venvPython(join(voice, 'venv'))) && exists(join(voice, 'iris_ipc_bridge.py')),
      label: t(lang, 'setupVoice'), fix: t(lang, 'setupVoiceFix', { voice }) },
    { id: 'voice-model', required: false, ok: hasVenv && (hasFp32Model || hasFtModel),
      label: t(lang, 'setupModel'), fix: t(lang, 'setupModelFix', { fp32: join(lab, 'models', 'parakeet-greek-fp32'), ft: join(lab, 'models', 'parakeet-greek-ft'), venv: join(lab, '.venv') }) },
  ]
}

export function onPath(command: string): Promise<boolean> {
  return new Promise(done => execFile(process.platform === 'win32' ? 'where.exe' : 'which', [command], { windowsHide: true, timeout: 5000 }, err => done(!err)))
}

export async function checkSetup(location: string, hqRoot: string, lang: Lang = 'el'): Promise<SetupItem[]> {
  return setupItems(location, await onPath('pi'), existsSync, hqRoot, lang)
}
