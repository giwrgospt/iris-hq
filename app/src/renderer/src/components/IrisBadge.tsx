import { useVoice } from '../hooks/useVoice'

// Live Iris presence in the Office roster: reacts while she listens or speaks.
export function IrisBadge() {
  const { ready, status, isSpeaking, speakingText, lastTranscript, toggleListening } = useVoice()
  const state = !ready ? 'off' : isSpeaking ? 'speaking' : status.listening ? 'listening' : 'idle'
  const label = { off: 'εκτός', speaking: 'μιλάει', listening: 'ακούει', idle: 'σε αναμονή' }[state]
  const line = isSpeaking ? speakingText : status.listening ? lastTranscript?.text : ''
  return (
    <button className={`iris-badge ${state}`} onClick={() => void toggleListening()} disabled={!ready} title="Ctrl+Alt+Space">
      <span className="iris-orb" aria-hidden />
      <span><strong>Ίρις</strong><small>φωνή · {label}</small>{line && <small className="iris-line">{line}</small>}</span>
    </button>
  )
}
