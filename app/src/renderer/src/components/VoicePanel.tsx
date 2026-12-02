import { useState, useEffect } from 'react'
import { useVoice } from '../hooks/useVoice'
import { t as translate, useLang, type Lang } from '../i18n'
import type { VoiceTranscript, VoiceIntent, VoiceConfig, VoiceDevice, VoiceStatus } from '../../../contracts'

export function voiceChipLabel(status: VoiceStatus, lang: Lang = 'el'): string {
  const t = (k: string) => translate(lang, k)
  if (status.model_ready === false) {
    if (status.load_error) {
      return status.load_error.includes('μνήμη') ? t('v.needsMemory') : t('v.needsMode')
    }
    return t('v.loadingModel')
  }
  if (status.listening) return t('v.listening')
  if (status.voice_active) return t('v.active')
  return t('v.standby')
}

export function VoicePanel() {
  const { t, lang } = useLang()
  const {
    ready,
    status,
    transcripts,
    intents,
    isSpeaking,
    speakingText,
    metrics,
    config,
    error,
    announce,
    setAnnounce,
    chat,
    setChat,
    toggleListening,
    updateConfig,
    injectText,
    speak,
    clearHistory,
  } = useVoice()

  const [showSettings, setShowSettings] = useState(false)
  const [draftText, setDraftText] = useState('')
  const [settings, setSettings] = useState<Partial<VoiceConfig>>({})
  const [devices, setDevices] = useState<VoiceDevice[]>([])
  const [deviceError, setDeviceError] = useState<string | null>(null)
  const [loadingDevices, setLoadingDevices] = useState(false)

  useEffect(() => {
    if (config) setSettings(config)
  }, [config])

  const loadDevices = async () => {
    setLoadingDevices(true)
    setDeviceError(null)
    try {
      const list = await window.api.voice.listDevices()
      setDevices(list)
    } catch (err) {
      setDeviceError(err instanceof Error ? err.message : t('v.devicesFail'))
    } finally {
      setLoadingDevices(false)
    }
  }

  useEffect(() => {
    if (showSettings) {
      void loadDevices()
    }
  }, [showSettings])

  const handleSettingChange = (key: keyof VoiceConfig, value: any) => {
    setSettings(prev => ({ ...prev, [key]: value }))
  }

  const applySettings = async () => {
    await updateConfig(settings)
    setShowSettings(false)
  }

  if (!ready) {
    return (
      <div className="voice-panel loading">
        {error ? <p className="voice-error" role="alert">⚠️ {error}</p> : <div className="voice-spinner" />}
        <p>{error ? t('v.notStarted') : t('v.loadingIris')}</p>
      </div>
    )
  }

  return (
    <div className="voice-panel">
      {/* Header */}
      <header className="voice-header">
        <div className="voice-title">
          <span className="voice-icon">🎙️</span>
          <h2>{t('v.title')}</h2>
        </div>
        <div className="voice-status-indicator">
          <span className={`status-dot ${status.load_error ? 'warning' : status.listening ? 'listening' : status.voice_active ? 'active' : ''}`} />
          <span className="status-text" title={status.load_error || undefined}>
            {voiceChipLabel(status, lang)}
          </span>
        </div>
      </header>
      {/* Iris' latest status line (e.g. "Το Pi δουλεύει ακόμα — η υπαγόρευση δεν στάλθηκε.") */}
      {status.message && <p className="voice-status-message">{status.message}</p>}
      <div className="voice-hints">
        <span>{t('v.shortcut', { keys: 'Ctrl+Alt+Space' })}</span>
        <span>{t('v.decisions')}</span>
        <label><input type="checkbox" checked={announce} onChange={e => void setAnnounce(e.target.checked)} /> {t('v.announce')}</label>
        <label title={t('v.chatTitle')}><input type="checkbox" checked={chat} onChange={e => void setChat(e.target.checked)} /> {t('v.chat')}</label>
      </div>

      {/* Main content tabs */}
      <div className="voice-tabs">
        <button className={`tab ${!showSettings ? 'active' : ''}`} onClick={() => setShowSettings(false)}>
          {t('v.tabFlow')}
        </button>
        <button className={`tab ${showSettings ? 'active' : ''}`} onClick={() => setShowSettings(true)}>
          {t('v.tabSettings')}
        </button>
      </div>

      {showSettings ? (
        <VoiceSettingsPanel
          config={settings}
          onChange={handleSettingChange}
          onApply={applySettings}
          onCancel={() => setShowSettings(false)}
          onPreview={async (provider, voice) => { await updateConfig({ tts_provider: provider, tts_voice: voice }); setSettings(prev => ({ ...prev, tts_provider: provider, tts_voice: voice })); await speak(translate('el', 'v.previewText')) }}
          devices={devices}
          deviceError={deviceError}
          loadingDevices={loadingDevices}
          onReloadDevices={loadDevices}
          onDeviceChange={async (deviceId) => {
            try {
              await updateConfig({ input_device: deviceId })
              setSettings(prev => ({ ...prev, input_device: deviceId }))
            } catch (err) {
              setDeviceError(err instanceof Error ? err.message : t('v.deviceUpdateFail'))
            }
          }}
        />
      ) : (
        <VoiceTranscriptView
          transcripts={transcripts}
          intents={intents}
          isSpeaking={isSpeaking}
          speakingText={speakingText}
          metrics={metrics}
          status={status}
          draftText={draftText}
          setDraftText={setDraftText}
          onInjectText={injectText}
          onSpeak={speak}
          onClearHistory={clearHistory}
          onToggleListening={toggleListening}
        />
      )}

      {error && (
        <div className="voice-error" role="alert">
          <span>⚠️</span>
          <span>{error}</span>
          <button onClick={() => window.api?.voice?.getStatus()}>OK</button>
        </div>
      )}
    </div>
  )
}

function VoiceTranscriptView({
  transcripts,
  intents,
  isSpeaking,
  speakingText,
  metrics,
  status,
  draftText,
  setDraftText,
  onInjectText,
  onSpeak,
  onClearHistory,
  onToggleListening,
}: {
  transcripts: VoiceTranscript[]
  intents: VoiceIntent[]
  isSpeaking: boolean
  speakingText: string
  metrics: any
  status: any
  draftText: string
  setDraftText: (v: string) => void
  onInjectText: (text: string) => void
  onSpeak: (text: string) => void
  onClearHistory: () => void
  onToggleListening: () => void
}) {
  const { t } = useLang()
  const tr = t
  return (
    <div className="voice-content">
      {/* Listening toggle button */}
      <button
        className={`voice-toggle ${status.listening ? 'listening' : ''} ${!status.voice_active ? 'inactive' : ''}`}
        onClick={onToggleListening}
        aria-label={status.listening ? t('v.pause') : t('v.start')}
        aria-pressed={!!status.listening}
      >
        <span className="mic-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <rect x="9" y="3" width="6" height="11" rx="3" />
            <path d="M5 11a7 7 0 0 0 14 0M12 18v3M8.5 21h7" />
          </svg>
        </span>
        <span className="toggle-label">
          {status.listening ? t('v.toggleListening') : status.voice_active ? t('v.toggleActive') : t('v.toggleWake')}
        </span>
      </button>

      {/* TTS Speaking indicator */}
      {isSpeaking && (
        <div className="voice-tts-indicator">
          <span className="tts-wave" aria-hidden="true"><i /><i /><i /><i /><i /></span>
          <span>{t('v.irisSpeaking', { text: speakingText })}</span>
        </div>
      )}

      {/* Transcript history */}
      <div className="voice-transcripts">
        {transcripts.length === 0 && (
          <p className="voice-empty">{t('v.noTranscripts')}</p>
        )}
        {transcripts.map((t, i) => (
          <div key={i} className={`transcript-item ${t.is_final ? 'final' : 'partial'} ${t.test_mode ? 'test' : ''}`}>
            <div className="transcript-header">
              <span className="transcript-time">
                {new Date().toLocaleTimeString()}
              </span>
              <span className={`transcript-badge ${t.is_final ? 'final' : 'partial'}`}>
                {t.test_mode ? tr('v.test') : t.is_final ? tr('v.final') : tr('v.partial')}
              </span>
              {t.confidence > 0 && (
                <span className="transcript-conf">{Math.round(t.confidence * 100)}%</span>
              )}
            </div>
            <div className="transcript-text">{t.text || t.raw}</div>
            {t.raw !== t.text && <div className="transcript-raw">{tr('v.raw', { raw: t.raw })}</div>}
          </div>
        ))}
      </div>

      {/* Intent history */}
      {intents.length > 0 && (
        <div className="voice-intents">
          <h4>{t('v.intents')}</h4>
          {intents.slice(-10).reverse().map((intent, i) => (
            <div key={i} className="intent-item">
              <span className="intent-action">{intent.action}</span>
              <span className="intent-detail">
                {intent.action === 'terminal' && `→ ${intent.text}`}
                {intent.action === 'speak' && `→ "${intent.text}"`}
                {intent.action === 'windows' && `→ ${intent.command}`}
                {intent.action === 'web' && `→ ${intent.page}`}
                {intent.action === 'timer' && `→ ${intent.seconds}s`}
                {intent.action === 'reminder' && `→ ${intent.text} @ ${intent.when}`}
                {intent.action === 'note' && `→ ${intent.text}`}
                {intent.action === 'volume' && `→ ${intent.direction}`}
                {intent.action === 'clarify' && `→ ${intent.text}`}
                {intent.action === 'hq_decision' && `→ ${intent.decision}`}
                {intent.action === 'hq_result' && `→ ${intent.text}`}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Manual text input */}
      <div className="voice-draft">
        <input
          type="text"
          value={draftText}
          onChange={e => setDraftText(e.target.value)}
          placeholder={t('v.draftPh')}
          onKeyDown={e => e.key === 'Enter' && draftText.trim() && (onInjectText(draftText.trim()), setDraftText(''))}
        />
        <div className="draft-actions">
          <button onClick={() => draftText.trim() && (onInjectText(draftText.trim()), setDraftText(''))}>
            {t('v.sendTerminal')}
          </button>
          <button onClick={() => draftText.trim() && (onSpeak(draftText.trim()), setDraftText(''))}>
            {t('v.speakIris')}
          </button>
        </div>
      </div>

      {/* Metrics */}
      {metrics && (
        <details className="voice-metrics">
          <summary>{t('v.metrics')}</summary>
          <pre>{JSON.stringify(metrics, null, 2)}</pre>
        </details>
      )}
    </div>
  )
}

const VOICES = [
  { id: 'edge:el-GR-AthinaNeural', provider: 'edge', voice: 'el-GR-AthinaNeural', label: 'Αθηνά · Microsoft (επαγγελματική)' },
  { id: 'edge:el-GR-NestorasNeural', provider: 'edge', voice: 'el-GR-NestorasNeural', label: 'Νέστορας · Microsoft (επαγγελματική)' },
  { id: 'edge:en-US-AvaMultilingualNeural', provider: 'edge', voice: 'en-US-AvaMultilingualNeural', label: 'Ava · Microsoft πολύγλωσση' },
  { id: 'edge:en-US-EmmaMultilingualNeural', provider: 'edge', voice: 'en-US-EmmaMultilingualNeural', label: 'Emma · Microsoft πολύγλωσση' },
  { id: 'piper', provider: 'piper', voice: '', label: 'Rapunzelina · Piper (τοπική, χωρίς internet)' },
]
const voiceId = (c: Partial<VoiceConfig>) => c.tts_provider === 'edge' && VOICES.some(v => v.voice === c.tts_voice) ? `edge:${c.tts_voice}` : c.tts_provider === 'edge' ? VOICES[0].id : 'piper'

function VoiceSettingsPanel({
  config,
  onChange,
  onApply,
  onCancel,
  onPreview,
  devices,
  deviceError,
  loadingDevices,
  onReloadDevices,
  onDeviceChange,
}: {
  config: Partial<VoiceConfig>
  onChange: (key: keyof VoiceConfig, value: any) => void
  onApply: () => void
  onCancel: () => void
  onPreview: (provider: string, voice: string) => Promise<void>
  devices: VoiceDevice[]
  deviceError: string | null
  loadingDevices: boolean
  onReloadDevices: () => Promise<void>
  onDeviceChange: (deviceId: string | null) => Promise<void>
}) {
  const { t } = useLang()
  const toggle = (key: keyof VoiceConfig) => {
    const val = !config[key]
    onChange(key, val)
  }

  const numberInput = (key: keyof VoiceConfig, label: string, min?: number, max?: number) => (
    <label className="setting-row">
      <span>{label}</span>
      <input
        type="number"
        value={(config[key] as string | number | undefined) ?? ''}
        onChange={e => onChange(key, parseFloat(e.target.value) || 0)}
        min={min}
        max={max}
      />
    </label>
  )

  const textInput = (key: keyof VoiceConfig, label: string) => (
    <label className="setting-row">
      <span>{label}</span>
      <input
        type="text"
        value={(config[key] as string | number | undefined) ?? ''}
        onChange={e => onChange(key, e.target.value)}
      />
    </label>
  )

  const selectInput = (key: keyof VoiceConfig, label: string, options: string[]) => (
    <label className="setting-row">
      <span>{label}</span>
      <select value={String(config[key] ?? '')} onChange={e => onChange(key, e.target.value)}>
        {options.map(o => <option key={o} value={o}>{o}</option>)}
      </select>
    </label>
  )

  // Get the current input device value - could be a string ID, empty string, or null
  const currentDeviceId = config.input_device ?? ''
  // Check if the saved device is in the list
  const selectedDeviceExists = currentDeviceId === '' || devices.some(d => d.selector === currentDeviceId)

  return (
    <div className="voice-settings">

      <section className="settings-section">
        <h3>TTS (Text-to-Speech)</h3>
        <label className="setting-row checkbox">
          <input type="checkbox" checked={config.tts_enabled ?? false} onChange={e => onChange('tts_enabled', e.target.checked)} />
          <span>{t('v.ttsEnable')}</span>
        </label>
        {/* Only voices that work here: Windows has no Greek SAPI voice, so SAPI is not offered. */}
        <label className="setting-row">
          <span>{t('v.voice')}</span>
          <select value={voiceId(config)} onChange={e => { const v = VOICES.find(x => x.id === e.target.value)!; onChange('tts_provider', v.provider); if (v.voice) onChange('tts_voice', v.voice) }}>
            {VOICES.map(v => <option key={v.id} value={v.id}>{v.label}</option>)}
          </select>
          <button type="button" className="secondary" title={t('v.previewTitle')} onClick={() => { const v = VOICES.find(x => x.id === voiceId(config))!; void onPreview(v.provider, v.voice || String(config.tts_voice ?? '')) }}>{t('v.preview')}</button>
        </label>
        <small className="setting-hint">{t('v.ttsHint')}</small>
        <label className="setting-row checkbox">
          <input type="checkbox" checked={config.tts_echo_transcription ?? false} onChange={e => onChange('tts_echo_transcription', e.target.checked)} />
          <span>{t('v.echo')}</span>
        </label>
      </section>

      <section className="settings-section">
        <h3>AI & Intent Parser</h3>
        <label className="setting-row checkbox">
          <input type="checkbox" checked={config.intent_parser_enabled ?? false} onChange={e => onChange('intent_parser_enabled', e.target.checked)} />
          <span>{t('v.parser')}</span>
        </label>
      </section>

      <section className="settings-section">
        <h3>Wake Word / Auto-stop</h3>
        <label className="setting-row checkbox">
          <input type="checkbox" checked={config.wake_toggle_enabled ?? false} onChange={e => onChange('wake_toggle_enabled', e.target.checked)} />
          <span>{t('v.wakeToggle')}</span>
        </label>
        <label className="setting-row checkbox">
          <input type="checkbox" checked={config.always_on_wake_word ?? false} onChange={e => onChange('always_on_wake_word', e.target.checked)} />
          <span>{t('v.alwaysWake')}</span>
        </label>
        <label className="setting-row checkbox">
          <input type="checkbox" checked={config.wake_ack_enabled ?? false} onChange={e => onChange('wake_ack_enabled', e.target.checked)} />
          <span>{t('v.wakeAck')}</span>
        </label>
        <label className="setting-row checkbox">
          <input type="checkbox" checked={config.auto_stop_after_silence ?? false} onChange={e => onChange('auto_stop_after_silence', e.target.checked)} />
          <span>{t('v.autoStop')}</span>
        </label>
        {numberInput('auto_stop_silence_seconds', t('v.silenceSecs'), 1, 60)}
      </section>

      <section className="settings-section">
        <h3>{t('v.mic')}</h3>
        <label className="setting-row" htmlFor="input-device-select">
          <span>{t('v.inputDevice')}</span>
          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flex: 1 }}>
            <select
              id="input-device-select"
              value={currentDeviceId}
              onChange={e => void onDeviceChange(e.target.value || null)}
              disabled={loadingDevices}
              style={{ flex: 1 }}
            >
              <option value="">{t('v.winDefault')}</option>
              {!selectedDeviceExists && currentDeviceId && (
                <option value={currentDeviceId}>{t('v.notFound', { id: currentDeviceId })}</option>
              )}
              {devices.map(d => (
                <option key={d.selector} value={d.selector}>
                  {d.name}{d.default ? t('v.default') : ''}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="secondary"
              title={t('v.refresh')}
              onClick={() => void onReloadDevices()}
              disabled={loadingDevices}
              aria-label={t('v.refreshDevices')}
            >
              ↻
            </button>
          </div>
        </label>
        {deviceError && (
          <div className="setting-error" role="alert">
            ⚠️ {deviceError}
          </div>
        )}
      </section>

      <section className="settings-section">
        <h3>ASR (Speech Recognition)</h3>
        {/* Model path/device are fixed by the installed models; the old presets pointed to models that are not installed. */}
        <div className="setting-row">
          <span>{t('v.dictation')}</span>
          <span>{t('v.dictationVal')}</span>
        </div>
        <small className="setting-hint">{t('v.asrHint')}</small>
      </section>

      <div className="settings-actions">
        <button className="secondary" onClick={onCancel}>{t('v.cancel')}</button>
        <button className="primary" onClick={onApply}>{t('v.apply')}</button>
      </div>
    </div>
  )
}