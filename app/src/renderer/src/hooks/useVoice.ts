import { useState, useEffect, useCallback } from 'react'
import type { VoiceEvent, VoiceStatus, VoiceTranscript, VoiceIntent, VoiceMetrics, VoiceConfig, VoiceMode } from '../../../contracts'

// Voice state for any component. The main process owns the Python process and routes
// intents (terminal typing, voice decisions), so this hook only mirrors and controls it.
export function useVoice() {
  const [ready, setReady] = useState(false)
  const [status, setStatus] = useState<VoiceStatus>({ listening: false, mode: 'accurate', voice_active: false })
  const [transcripts, setTranscripts] = useState<VoiceTranscript[]>([])
  const [lastTranscript, setLastTranscript] = useState<VoiceTranscript | null>(null)
  const [intents, setIntents] = useState<VoiceIntent[]>([])
  const [lastIntent, setLastIntent] = useState<VoiceIntent | null>(null)
  const [isSpeaking, setIsSpeaking] = useState(false)
  const [speakingText, setSpeakingText] = useState('')
  const [metrics, setMetrics] = useState<VoiceMetrics | null>(null)
  const [config, setConfig] = useState<VoiceConfig | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [announce, setAnnounceState] = useState(true)
  const [chat, setChatState] = useState(true)

  useEffect(() => {
    const voice = window.api?.voice
    if (!voice) return
    const unsub = voice.onEvent((event: VoiceEvent) => {
      switch (event.type) {
        case 'ready': setReady(true); setConfig(event.payload.config); setError(null); break
        case 'status':
          setStatus(prev => ({ ...prev, ...event.payload }))
          if (event.payload.exited) setReady(false)
          break
        case 'transcript':
          setLastTranscript(event.payload)
          if (event.payload.is_final) setTranscripts(prev => [...prev.slice(-49), event.payload])
          break
        case 'intent': setLastIntent(event.payload); setIntents(prev => [...prev.slice(-49), event.payload]); break
        case 'tts_start': setIsSpeaking(true); setSpeakingText(event.payload.text); break
        case 'tts_end': setIsSpeaking(false); setSpeakingText(''); break
        case 'metrics': setMetrics(event.payload); break
        case 'config': setConfig(event.payload); break
        case 'error': setError(event.payload.message); break
      }
    })
    // The one-shot `ready` event usually fires before this window exists: read the snapshot.
    voice.getState().then(s => { setReady(s.ready); setStatus(s.status); setConfig(s.config); setError(s.error) }).catch(() => {})
    voice.getAnnounce().then(setAnnounceState).catch(() => {})
    voice.getChat().then(setChatState).catch(() => {})
    return () => { unsub() }
  }, [])

  const guard = useCallback(async <T,>(fn: () => Promise<T> | undefined): Promise<T | undefined> => {
    try { setError(null); return await fn() } catch (e: any) { setError(e?.message ?? String(e)); return undefined }
  }, [])

  const startListening = useCallback(() => guard(() => window.api?.voice?.startListening()), [guard])
  const stopListening = useCallback(() => guard(() => window.api?.voice?.stopListening()), [guard])
  const toggleListening = useCallback(() => (status.listening ? stopListening() : startListening()), [status.listening, startListening, stopListening])
  const setMode = useCallback((mode: VoiceMode) => guard(() => window.api?.voice?.setMode(mode)), [guard])
  const updateConfig = useCallback(async (next: Partial<VoiceConfig>) => {
    const updated = await guard(() => window.api?.voice?.setConfig(next))
    if (updated) setConfig(updated)
    return updated
  }, [guard])
  const injectText = useCallback((text: string) => guard(() => window.api?.voice?.injectText(text)), [guard])
  const speak = useCallback((text: string) => guard(() => window.api?.voice?.speak(text)), [guard])
  const stopSpeaking = useCallback(() => guard(() => window.api?.voice?.stopSpeaking()), [guard])
  const setAnnounce = useCallback(async (on: boolean) => {
    const v = await guard(() => window.api?.voice?.setAnnounce(on))
    if (typeof v === 'boolean') setAnnounceState(v)
  }, [guard])
  const setChat = useCallback(async (on: boolean) => {
    const v = await guard(() => window.api?.voice?.setChat(on))
    if (typeof v === 'boolean') setChatState(v)
  }, [guard])
  const clearHistory = useCallback(() => { setTranscripts([]); setIntents([]) }, [])

  return {
    ready, status, transcripts, lastTranscript, intents, lastIntent, isSpeaking, speakingText, metrics, config, error, announce, chat,
    startListening, stopListening, toggleListening, setMode, updateConfig, injectText, speak, stopSpeaking, setAnnounce, setChat, clearHistory,
  }
}
