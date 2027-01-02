import { useEffect, useMemo, useState } from 'react'
import {
  parseTokenExpiry,
  summarizeToken,
  useStreamingAccountsStore
} from '../../stores/streamingAccountsStore'
import type { SidraRuntimeState, SidraServiceId } from '../../../types/sidra'

export default function StreamingAccountsPanel({ hideHeader = false }: { hideHeader?: boolean } = {}) {
  const {
    appleMusicConnected,
    appleMusicMut,
    appleMusicDevToken,
    appleMusicIsConnecting,
    appleMusicError,
    matchState,
    youtubeMusicConnected,
    youtubeMusicSapisid,
    youtubeMusicIsConnecting,
    youtubeMusicError,
    youtubeMusicAccount,
    youtubeMusicSyncState,
    init,
    connectAppleMusic,
    connectAppleMusicWithToken,
    disconnectAppleMusic,
    matchLibrary,
    cancelMatch,
    connectYouTubeMusic,
    connectYouTubeMusicInteractive,
    disconnectYouTubeMusic,
    syncYouTubeMusicFeed
  } = useStreamingAccountsStore()

  const [appleTokenInput, setAppleTokenInput] = useState('')
  const [appleDevTokenInput, setAppleDevTokenInput] = useState('')
  const [showAppleTokenInput, setShowAppleTokenInput] = useState(false)
  const [ytmInput, setYtmInput] = useState('')
  const [showYtmInput, setShowYtmInput] = useState(false)
  const [sidraState, setSidraState] = useState<SidraRuntimeState | null>(null)
  const [sidraBusy, setSidraBusy] = useState(false)
  const [sidraError, setSidraError] = useState('')
  const devTokenExpiry = useMemo(() => parseTokenExpiry(appleMusicDevToken), [appleMusicDevToken])

  useEffect(() => {
    void init()
  }, [init])

  useEffect(() => {
    if (!youtubeMusicError) return
    if (/use cookie|sapisid|embedded|blocked/i.test(youtubeMusicError)) {
      setShowYtmInput(true)
    }
  }, [youtubeMusicError])

  useEffect(() => {
    if (!window.electronAPI?.sidra) return
    let active = true
    void window.electronAPI.sidra.getState()
      .then((next) => { if (active) setSidraState(next) })
      .catch(() => { if (active) setSidraError('Could not load Apple Music Web Player state.') })
    const unsubscribe = window.electronAPI.sidra.onState(setSidraState)
    return () => {
      active = false
      unsubscribe()
    }
  }, [])

  const runSidraAction = async (action: () => Promise<SidraRuntimeState>): Promise<void> => {
    setSidraBusy(true)
    setSidraError('')
    try {
      const next = await action()
      setSidraState(next)
    } catch (err) {
      setSidraError(err instanceof Error ? err.message : 'Apple Music Web Player action failed.')
    } finally {
      setSidraBusy(false)
    }
  }

  const handleSidraServiceChange = (service: SidraServiceId): void => {
    if (!window.electronAPI?.sidra) return
    void runSidraAction(() => window.electronAPI.sidra.switchService(service))
  }

  const handleAppleTokenSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!appleTokenInput.trim()) return
    const success = await connectAppleMusicWithToken(appleTokenInput.trim(), appleDevTokenInput.trim() || undefined)
    if (success) {
      setAppleTokenInput('')
      setAppleDevTokenInput('')
      setShowAppleTokenInput(false)
    }
  }

  const handleYtmSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!ytmInput.trim()) return
    const success = await connectYouTubeMusic(ytmInput.trim())
    if (success) {
      setYtmInput('')
      setShowYtmInput(false)
    }
  }

  const cardsContent = (
    <>
        {/* Apple Music Connection Card */}
        <div className="settings-integration-card">
          <div className="settings-integration-card-head">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" style={{ color: '#fa2d48' }}>
                  <path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.81-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M15.97 6.37c.61-.75 1.04-1.8 1.01-2.87-.96.04-2.1.65-2.77 1.43-.59.68-1.11 1.76-.97 2.81 1.07.08 2.15-.59 2.73-1.37z" />
                </svg>
                <h4>Apple Music</h4>
              </div>
              <span
                className={`settings-chip ${appleMusicConnected ? 'settings-chip-success' : ''}`}
                style={{
                  backgroundColor: appleMusicConnected ? 'rgba(52, 199, 89, 0.15)' : 'rgba(var(--tint), 0.08)',
                  color: appleMusicConnected ? '#34c759' : 'var(--text-secondary)',
                  fontWeight: 600,
                  fontSize: '11px',
                  padding: '3px 8px',
                  borderRadius: '12px'
                }}
              >
                {appleMusicConnected ? 'Connected' : 'Not Connected'}
              </span>
            </div>
          </div>

          <div className="settings-grid" style={{ padding: '16px' }}>
            <p className="settings-note" style={{ margin: '0 0 12px 0' }}>
              Sign in to Apple Music for catalog matching and metadata traits (Lossless, Dolby Atmos).
              Astra&apos;s internal catalog player falls back to matched YouTube Music lossy audio or 30-second
              iTunes previews. Real Lossless (ALAC 16-bit/44.1-48 kHz) requires Sidra Web Player on a CastLabs
              Electron (+wvcus) + EVS VMP signed build; Dolby Atmos requires the native Apple Music app.
            </p>

            {appleMusicConnected ? (
              <>
                <div className="settings-field" style={{ marginBottom: '12px' }}>
                  <span className="settings-field-label">Media User Token</span>
                  <div className="settings-inline-row" style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                    <span className="settings-chip settings-chip-mono" style={{ flexGrow: 1, padding: '6px 10px', fontSize: '11px' }}>
                      {summarizeToken(appleMusicMut)}
                    </span>
                  </div>
                </div>

                {appleMusicDevToken && (
                  <div className="settings-field" style={{ marginBottom: '12px' }}>
                    <span className="settings-field-label">Developer Token</span>
                    <div className="settings-inline-row" style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                      <span className="settings-chip settings-chip-mono" style={{ padding: '6px 10px', fontSize: '11px', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {summarizeToken(appleMusicDevToken)}
                      </span>
                      {devTokenExpiry && (
                        <span className="settings-chip" style={{ fontSize: '11px', padding: '6px 10px', opacity: 0.85 }}>
                          Expires: {devTokenExpiry}
                        </span>
                      )}
                    </div>
                  </div>
                )}

                <div className="settings-inline-row" style={{ display: 'flex', gap: '8px', marginTop: '16px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="settings-btn settings-btn-primary"
                    disabled={matchState.status === 'matching'}
                    onClick={() => void matchLibrary()}
                  >
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                      <polyline points="7 10 12 15 17 10" />
                      <line x1="12" y1="15" x2="12" y2="3" />
                    </svg>
                    {matchState.status === 'matching' ? 'Matching Library...' : 'Import / Match Library'}
                  </button>

                  <button
                    type="button"
                    className="settings-btn"
                    style={{ borderColor: 'rgba(255, 69, 58, 0.4)', color: '#ff453a' }}
                    onClick={() => void disconnectAppleMusic()}
                  >
                    Disconnect
                  </button>
                </div>

                {/* Library Matching Progress / Results Card */}
                {matchState.status !== 'idle' && (
                  <div
                    style={{
                      marginTop: '16px',
                      padding: '12px',
                      background: 'rgba(var(--tint), 0.04)',
                      borderRadius: '8px',
                      border: '1px solid rgba(var(--tint), 0.08)'
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                      <span style={{ fontSize: '12px', fontWeight: 600 }}>
                        {matchState.status === 'matching' && 'Matching tracks with Apple Music catalog...'}
                        {matchState.status === 'complete' && 'Catalog match complete!'}
                        {matchState.status === 'cancelled' && 'Catalog match cancelled.'}
                        {matchState.status === 'error' && 'Match error encountered.'}
                      </span>
                      {matchState.status === 'matching' && (
                        <button
                          type="button"
                          className="settings-btn"
                          style={{ minHeight: '26px', padding: '2px 8px', fontSize: '11px' }}
                          onClick={cancelMatch}
                        >
                          Cancel
                        </button>
                      )}
                    </div>

                    {matchState.status === 'matching' && matchState.total > 0 && (
                      <div style={{ marginBottom: '8px' }}>
                        <div
                          style={{
                            height: '6px',
                            background: 'rgba(var(--tint), 0.1)',
                            borderRadius: '3px',
                            overflow: 'hidden'
                          }}
                        >
                          <div
                            style={{
                              height: '100%',
                              width: `${Math.round((matchState.processed / matchState.total) * 100)}%`,
                              background: 'var(--accent-rgb, #fa2d48)',
                              transition: 'width 0.2s ease'
                            }}
                          />
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px', marginTop: '4px', opacity: 0.7 }}>
                          <span>{matchState.processed} / {matchState.total} tracks</span>
                          <span>{Math.round((matchState.processed / matchState.total) * 100)}%</span>
                        </div>
                        {matchState.currentTrackTitle && (
                          <div style={{ fontSize: '11px', opacity: 0.6, marginTop: '2px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            Current: {matchState.currentTrackTitle}
                          </div>
                        )}
                      </div>
                    )}

                    <div style={{ display: 'flex', gap: '12px', fontSize: '11px', marginTop: '8px', flexWrap: 'wrap' }}>
                      <span className="settings-chip" style={{ fontSize: '11px', padding: '3px 8px' }}>
                        Matched: {matchState.matched}
                      </span>
                      <span className="settings-chip" style={{ fontSize: '11px', padding: '3px 8px' }}>
                        Lossless (ALAC 16b/44.1-48k): {matchState.losslessCount}
                      </span>
                      <span className="settings-chip" style={{ fontSize: '11px', padding: '3px 8px' }}>
                        Dolby Atmos (12-ch): {matchState.atmosCount}
                      </span>
                    </div>

                    {matchState.error && (
                      <p className="settings-note settings-note-error" style={{ marginTop: '8px' }}>
                        {matchState.error}
                      </p>
                    )}
                  </div>
                )}
              </>
            ) : (
              <div style={{ marginTop: '12px' }}>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="settings-btn settings-btn-primary"
                    disabled={appleMusicIsConnecting}
                    onClick={() => void connectAppleMusic()}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                      <path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.81-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M15.97 6.37c.61-.75 1.04-1.8 1.01-2.87-.96.04-2.1.65-2.77 1.43-.59.68-1.11 1.76-.97 2.81 1.07.08 2.15-.59 2.73-1.37z" />
                    </svg>
                    {appleMusicIsConnecting ? 'Signing in...' : 'Sign in with Apple Music'}
                  </button>
                  <button
                    type="button"
                    className="settings-btn"
                    onClick={() => setShowAppleTokenInput((prev) => !prev)}
                  >
                    {showAppleTokenInput ? 'Hide Token Option' : 'Use Token / Cookie'}
                  </button>
                </div>

                {showAppleTokenInput && (
                  <form onSubmit={handleAppleTokenSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '12px' }}>
                    <label className="settings-field-label" htmlFor="apple-mut-input">
                      Paste Apple Music cookie header or media-user-token:
                    </label>
                    <input
                      id="apple-mut-input"
                      className="settings-select"
                      type="password"
                      value={appleTokenInput}
                      onChange={(e) => setAppleTokenInput(e.target.value)}
                      placeholder="media-user-token=... or raw token"
                      spellCheck={false}
                      autoFocus
                    />
                    <label className="settings-field-label" htmlFor="apple-dev-token-input">
                      Optional Developer Token (JWT, auto-fetched if left blank):
                    </label>
                    <input
                      id="apple-dev-token-input"
                      className="settings-select"
                      type="password"
                      value={appleDevTokenInput}
                      onChange={(e) => setAppleDevTokenInput(e.target.value)}
                      placeholder="eyJ..."
                      spellCheck={false}
                    />
                    <div style={{ display: 'flex', gap: '8px', marginTop: '6px' }}>
                      <button
                        type="submit"
                        className="settings-btn settings-btn-primary"
                        disabled={appleMusicIsConnecting || !appleTokenInput.trim()}
                      >
                        {appleMusicIsConnecting ? 'Connecting...' : 'Save & Connect'}
                      </button>
                      <button
                        type="button"
                        className="settings-btn"
                        onClick={() => {
                          setShowAppleTokenInput(false)
                          setAppleTokenInput('')
                          setAppleDevTokenInput('')
                        }}
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                )}
              </div>
            )}

            {appleMusicError && (
              <p className="settings-note settings-note-error" style={{ marginTop: '10px' }}>
                {appleMusicError}
              </p>
            )}
          </div>
        </div>

        {/* Apple Music Web Player (Sidra 1.3.5 Bridge) */}
        <div className="settings-integration-card">
          <div className="settings-integration-card-head">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true" style={{ color: '#fa2d48' }}>
                  <rect x="3" y="4" width="18" height="16" rx="3" />
                  <polygon points="10 9 16 12 10 15 10 9" fill="currentColor" stroke="none" />
                </svg>
                <h4>Apple Music Web Player (Sidra)</h4>
              </div>
              <span
                className={`settings-chip ${sidraState?.capabilities.webPlayerLosslessEligible ? 'settings-chip-success' : ''}`}
                style={{
                  backgroundColor: sidraState?.capabilities.webPlayerLosslessEligible
                    ? 'rgba(52, 199, 89, 0.15)'
                    : 'rgba(255, 159, 10, 0.16)',
                  color: sidraState?.capabilities.webPlayerLosslessEligible ? '#34c759' : '#ff9f0a',
                  fontWeight: 600,
                  fontSize: '11px',
                  padding: '3px 8px',
                  borderRadius: '12px'
                }}
              >
                {sidraState?.capabilities.webPlayerLosslessEligible
                  ? 'Lossless Ready (No Atmos)'
                  : 'Needs CastLabs + EVS'}
              </span>
            </div>
          </div>

          <div className="settings-grid" style={{ padding: '16px' }}>
            <p className="settings-note" style={{ margin: '0 0 12px 0' }}>
              Direct wrapper for music.apple.com and classical.music.apple.com ported from Sidra 1.3.5.
              Requires your own Apple Music subscription. Includes MusicKit event bridging, scroll-to-volume,
              fast library playlist queuing, and Apple sign-in iframe fixes, with zero AudioContext resampling.
            </p>

            {sidraState && (
              <>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '12px', fontSize: '11px' }}>
                  <span className="settings-chip" style={{ fontSize: '11px', padding: '3px 8px' }}>
                    Electron: {sidraState.capabilities.electronVersion}
                  </span>
                  <span className="settings-chip" style={{ fontSize: '11px', padding: '3px 8px' }}>
                    Widevine CDM: {sidraState.capabilities.widevineAvailable
                      ? `Ready ${sidraState.capabilities.widevineVersion ?? ''}`.trim()
                      : 'Unavailable'}
                  </span>
                  <span className="settings-chip" style={{ fontSize: '11px', padding: '3px 8px' }}>
                    VMP: {sidraState.capabilities.vmpStatusLabel}
                  </span>
                  <span className="settings-chip" style={{ fontSize: '11px', padding: '3px 8px' }}>
                    Lossless ({sidraState.capabilities.losslessFormatLabel}): {sidraState.capabilities.webPlayerLosslessEligible ? 'Eligible' : 'Needs CastLabs + EVS'}
                  </span>
                  <span className="settings-chip" style={{ fontSize: '11px', padding: '3px 8px' }}>
                    Dolby Atmos: {sidraState.capabilities.dolbyAtmosSupported ? 'Supported' : 'Not supported in Web Player (use native Apple Music app)'}
                  </span>
                </div>

                <p className="settings-note" style={{ margin: '0 0 12px 0', opacity: 0.85 }}>
                  {sidraState.capabilities.audioQualitySummary}
                </p>

                <div className="settings-field settings-field-inline" style={{ marginBottom: '10px' }}>
                  <span className="settings-field-label">Service</span>
                  <div className="glide-feel-row" role="radiogroup" aria-label="Sidra Apple Music service">
                    <button
                      type="button"
                      role="radio"
                      aria-checked={sidraState.prefs.service === 'music'}
                      className={`glide-feel-btn ${sidraState.prefs.service === 'music' ? 'active' : ''}`}
                      disabled={sidraBusy}
                      onClick={() => handleSidraServiceChange('music')}
                    >
                      Apple Music
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={sidraState.prefs.service === 'classical'}
                      className={`glide-feel-btn ${sidraState.prefs.service === 'classical' ? 'active' : ''}`}
                      disabled={sidraBusy}
                      onClick={() => handleSidraServiceChange('classical')}
                    >
                      Classical
                    </button>
                  </div>
                </div>

                <div className="settings-field settings-field-inline" style={{ marginBottom: '10px' }}>
                  <span className="settings-field-label">Fast playlist queue</span>
                  <button
                    type="button"
                    className={`settings-toggle ${sidraState.prefs.fastPlaylistQueue ? 'active' : ''}`}
                    role="switch"
                    aria-checked={sidraState.prefs.fastPlaylistQueue}
                    disabled={sidraBusy}
                    onClick={() => void runSidraAction(() =>
                      window.electronAPI.sidra.setPrefs({ fastPlaylistQueue: !sidraState.prefs.fastPlaylistQueue })
                    )}
                  >
                    {sidraState.prefs.fastPlaylistQueue ? 'Enabled' : 'Disabled'}
                  </button>
                </div>

                <div className="settings-field settings-field-inline" style={{ marginBottom: '12px' }}>
                  <span className="settings-field-label">
                    Web Player zoom ({Math.round(sidraState.prefs.zoomFactor * 100)}%)
                  </span>
                  <input
                    type="range"
                    min="0.75"
                    max="1.5"
                    step="0.05"
                    value={sidraState.prefs.zoomFactor}
                    disabled={sidraBusy}
                    aria-label="Apple Music Web Player zoom"
                    onChange={(e) => void runSidraAction(() =>
                      window.electronAPI.sidra.setPrefs({ zoomFactor: Number(e.target.value) })
                    )}
                  />
                </div>

                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                  <button
                    type="button"
                    className="settings-btn settings-btn-primary"
                    disabled={sidraBusy}
                    onClick={() => void runSidraAction(() => window.electronAPI.sidra.open())}
                  >
                    {sidraState.isOpen ? 'Focus Web Player' : 'Launch Web Player'}
                  </button>
                  {sidraState.isOpen && (
                    <button
                      type="button"
                      className="settings-btn"
                      disabled={sidraBusy}
                      onClick={() => void runSidraAction(() => window.electronAPI.sidra.close())}
                    >
                      Close Window
                    </button>
                  )}
                  {sidraState.isOpen && (
                    <>
                      <button
                        type="button"
                        className="settings-btn"
                        aria-label="Sidra previous track"
                        onClick={() => {
                          void window.electronAPI.sidra.sendCommand('player:previous').catch((err) => {
                            setSidraError(err instanceof Error ? err.message : 'Previous track command failed.')
                          })
                        }}
                      >
                        Prev
                      </button>
                      <button
                        type="button"
                        className="settings-btn"
                        aria-label="Sidra play or pause"
                        onClick={() => {
                          void window.electronAPI.sidra.sendCommand('player:playPause').catch((err) => {
                            setSidraError(err instanceof Error ? err.message : 'Play/pause command failed.')
                          })
                        }}
                      >
                        {sidraState.player.isPlaying ? 'Pause' : 'Play'}
                      </button>
                      <button
                        type="button"
                        className="settings-btn"
                        aria-label="Sidra next track"
                        onClick={() => {
                          void window.electronAPI.sidra.sendCommand('player:next').catch((err) => {
                            setSidraError(err instanceof Error ? err.message : 'Next track command failed.')
                          })
                        }}
                      >
                        Next
                      </button>
                    </>
                  )}
                </div>

                {sidraState.player.nowPlaying?.name && (
                  <div style={{ marginTop: '12px', fontSize: '12px', opacity: 0.9 }}>
                    <strong>Now Playing:</strong> {sidraState.player.nowPlaying.name}
                    {sidraState.player.nowPlaying.artistName ? ` - ${sidraState.player.nowPlaying.artistName}` : ''}
                    {sidraState.player.timedMetadata?.name
                      ? ` (${sidraState.player.timedMetadata.name} - ${sidraState.player.timedMetadata.artistName})`
                      : ''}
                  </div>
                )}
              </>
            )}

            {(sidraError || sidraState?.error) && (
              <p className="settings-note settings-note-error" style={{ marginTop: '10px' }}>
                {sidraError || sidraState?.error}
              </p>
            )}
          </div>
        </div>

        {/* YouTube Music Connection Card */}
        <div className="settings-integration-card">
          <div className="settings-integration-card-head">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" style={{ color: '#ff0000' }}>
                  <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 14.5c-2.49 0-4.5-2.01-4.5-4.5S9.51 7.5 12 7.5s4.5 2.01 4.5 4.5-2.01 4.5-4.5 4.5zm0-5.5c-.55 0-1 .45-1 1s.45 1 1 1 1-.45 1-1-.45-1-1-1z" />
                </svg>
                <h4>YouTube Music</h4>
              </div>
              <span
                className={`settings-chip ${youtubeMusicConnected ? 'settings-chip-success' : ''}`}
                style={{
                  backgroundColor: youtubeMusicConnected ? 'rgba(52, 199, 89, 0.15)' : 'rgba(var(--tint), 0.08)',
                  color: youtubeMusicConnected ? '#34c759' : 'var(--text-secondary)',
                  fontWeight: 600,
                  fontSize: '11px',
                  padding: '3px 8px',
                  borderRadius: '12px'
                }}
              >
                {youtubeMusicConnected ? 'Connected' : 'Not Connected'}
              </span>
            </div>
          </div>

          <div className="settings-grid" style={{ padding: '16px' }}>
            <p className="settings-note" style={{ margin: '0 0 12px 0' }}>
              Connect your YouTube Music account for closed-loop recommendations via InnerTube browse ingestion and 30-second playback stats beacons.
            </p>

            {youtubeMusicConnected ? (
              <>
                {youtubeMusicAccount && (
                  <div className="settings-field" style={{ marginBottom: '12px' }}>
                    <span className="settings-field-label">Account</span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      {youtubeMusicAccount.thumbnailUrl && (
                        <img
                          src={youtubeMusicAccount.thumbnailUrl}
                          alt=""
                          style={{ width: 28, height: 28, borderRadius: '50%', objectFit: 'cover' }}
                        />
                      )}
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                        <span style={{ fontSize: '12px', fontWeight: 600 }}>{youtubeMusicAccount.name}</span>
                        {youtubeMusicAccount.channelHandle && (
                          <span style={{ fontSize: '11px', opacity: 0.65 }}>{youtubeMusicAccount.channelHandle}</span>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                <div className="settings-field" style={{ marginBottom: '12px' }}>
                  <span className="settings-field-label">Active Session</span>
                  <span className="settings-chip settings-chip-mono" style={{ padding: '6px 10px', fontSize: '11px' }}>
                    {youtubeMusicSapisid ? `SAPISID: ${summarizeToken(youtubeMusicSapisid)}` : 'Authenticated via session cookie'}
                  </span>
                </div>

                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '8px', fontSize: '11px' }}>
                  <span className="settings-chip" style={{ fontSize: '11px', padding: '3px 8px' }}>
                    Shelves: {youtubeMusicSyncState.shelvesCount}
                  </span>
                  <span className="settings-chip" style={{ fontSize: '11px', padding: '3px 8px' }}>
                    History: {youtubeMusicSyncState.historyCount}
                  </span>
                  <span className="settings-chip" style={{ fontSize: '11px', padding: '3px 8px' }}>
                    Playlists: {youtubeMusicSyncState.playlistsCount}
                  </span>
                  <span className="settings-chip" style={{ fontSize: '11px', padding: '3px 8px' }}>
                    Liked: {youtubeMusicSyncState.likedSongsCount}
                  </span>
                  {youtubeMusicSyncState.lastSyncedAt && (
                    <span className="settings-chip" style={{ fontSize: '11px', padding: '3px 8px', opacity: 0.75 }}>
                      Synced {new Date(youtubeMusicSyncState.lastSyncedAt).toLocaleTimeString()}
                    </span>
                  )}
                </div>

                <div className="settings-inline-row" style={{ display: 'flex', gap: '8px', marginTop: '16px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="settings-btn settings-btn-primary"
                    disabled={youtubeMusicSyncState.overallStatus === 'syncing'}
                    onClick={() => void syncYouTubeMusicFeed(true)}
                  >
                    {youtubeMusicSyncState.overallStatus === 'syncing' ? 'Syncing Feed...' : 'Sync Feed & Library'}
                  </button>
                  <button
                    type="button"
                    className="settings-btn"
                    style={{ borderColor: 'rgba(255, 69, 58, 0.4)', color: '#ff453a' }}
                    onClick={() => void disconnectYouTubeMusic()}
                  >
                    Disconnect
                  </button>
                </div>
              </>
            ) : (
              <div>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="settings-btn settings-btn-primary"
                    disabled={youtubeMusicIsConnecting}
                    onClick={() => void connectYouTubeMusicInteractive()}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                      <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 14.5v-9l6 4.5-6 4.5z" />
                    </svg>
                    {youtubeMusicIsConnecting ? 'Signing in...' : 'Sign in with YouTube Music'}
                  </button>
                  <button
                    type="button"
                    className="settings-btn"
                    onClick={() => setShowYtmInput((prev) => !prev)}
                  >
                    {showYtmInput ? 'Hide Token Option' : 'Use Cookie / SAPISID'}
                  </button>
                </div>

                {showYtmInput && (
                  <form onSubmit={handleYtmSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '12px' }}>
                    <label className="settings-field-label" htmlFor="ytm-cookie-input">
                      Paste YouTube Music Cookie Header or SAPISID:
                    </label>
                    <input
                      id="ytm-cookie-input"
                      className="settings-select"
                      type="password"
                      value={ytmInput}
                      onChange={(e) => setYtmInput(e.target.value)}
                      placeholder="SAPISID=... or full cookie string"
                      spellCheck={false}
                      autoFocus
                    />
                    <div style={{ display: 'flex', gap: '8px', marginTop: '6px' }}>
                      <button
                        type="submit"
                        className="settings-btn settings-btn-primary"
                        disabled={youtubeMusicIsConnecting || !ytmInput.trim()}
                      >
                        {youtubeMusicIsConnecting ? 'Connecting...' : 'Save & Connect'}
                      </button>
                      <button
                        type="button"
                        className="settings-btn"
                        onClick={() => {
                          setShowYtmInput(false)
                          setYtmInput('')
                        }}
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                )}
              </div>
            )}

            {youtubeMusicError && (
              <div className="settings-note settings-note-error" style={{ marginTop: '10px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <p style={{ margin: 0 }}>{youtubeMusicError}</p>
                {!youtubeMusicConnected && !showYtmInput && (
                  <div>
                    <button
                      type="button"
                      className="settings-btn"
                      onClick={() => setShowYtmInput(true)}
                    >
                      Use Cookie / SAPISID
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
    </>
  )

  if (hideHeader) {
    return cardsContent
  }

  return (
    <section className="settings-section settings-section-panel" aria-label="Streaming Accounts">
      <div className="settings-section-head">
        <h3>Cloud Services / Streaming Accounts</h3>
        <p className="settings-section-description">
          Connect your music streaming subscriptions for catalog matching, high-resolution playback, and recommendations.
        </p>
      </div>
      <div className="settings-integration-cards">
        {cardsContent}
      </div>
    </section>
  )
}

