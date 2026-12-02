import { useVoice } from '../hooks/useVoice'
import { useLang } from '../i18n'

// Live Iris presence in the Office header: reacts while she listens or speaks.
export function IrisBadge() {
  const { t } = useLang()
  const { ready, status, isSpeaking, speakingText, lastTranscript, toggleListening, stopSpeaking } = useVoice()
  const state = !ready ? 'off' : isSpeaking ? 'speaking' : status.listening ? 'listening' : 'idle'
  const label = t('iris.' + state)
  const line = isSpeaking ? speakingText : status.listening ? lastTranscript?.text : ''
  const title = isSpeaking ? t('iris.stop') : 'Ctrl+Alt+Space'
  const handleClick = () => {
    if (isSpeaking) stopSpeaking()
    else toggleListening()
  }
  return (
    <button className={`iris-badge ${state}`} onClick={handleClick} disabled={!ready} title={title} aria-label={title}>
      <span className="iris-orb" aria-hidden />
      <span><strong>{t('iris.name')}</strong><small>{t('iris.voice', { state: label })}</small>{line && <small className="iris-line">{line}</small>}</span>
    </button>
  )
}
