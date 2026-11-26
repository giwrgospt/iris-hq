import { useVoice } from '../hooks/useVoice'

// Live Iris presence in the Office header: reacts while she listens or speaks.
export function IrisBadge() {
  const { ready, status, isSpeaking, speakingText, lastTranscript, toggleListening, stopSpeaking } = useVoice()
  const state = !ready ? 'off' : isSpeaking ? 'speaking' : status.listening ? 'listening' : 'idle'
  const label = { off: 'εκτός', speaking: 'μιλάει', listening: 'ακούει', idle: 'σε αναμονή' }[state]
  const line = isSpeaking ? speakingText : status.listening ? lastTranscript?.text : ''
  const title = isSpeaking ? 'Κλικ: σταμάτα την Ίρις' : 'Ctrl+Alt+Space'
  const handleClick = () => {
    if (isSpeaking) stopSpeaking()
    else toggleListening()
  }
  return (
    <button className={`iris-badge ${state}`} onClick={handleClick} disabled={!ready} title={title} aria-label={title}>
      <span className="iris-orb" aria-hidden />
      <span><strong>Ίρις</strong><small>φωνή · {label}</small>{line && <small className="iris-line">{line}</small>}</span>
    </button>
  )
}
