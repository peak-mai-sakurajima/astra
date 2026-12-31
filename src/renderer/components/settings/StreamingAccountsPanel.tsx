import { useEffect, useMemo, useState } from 'react'
import {
  parseTokenExpiry,
  summarizeToken,
  useStreamingAccountsStore
} from '../../stores/streamingAccountsStore'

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
    disconnectAppleMusic,
    matchLibrary,
    cancelMatch,
    connectYouTubeMusic,
    disconnectYouTubeMusic,
    syncYouTubeMusicFeed
  } = useStreamingAccountsStore()

  const [ytmInput, setYtmInput] = useState('')
  const [showYtmInput, setShowYtmInput] = useState(false)
  const devTokenExpiry = useMemo(() => parseTokenExpiry(appleMusicDevToken), [appleMusicDevToken])

  useEffect(() => {
    void init()
  }, [init])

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
                  backgroundColor: appleMusicConnected ? 'rgba(52, 199, 89, 0.15)' : 'rgba(255, 255, 255, 0.08)',
                  color: appleMusicConnected ? '#34c759' : 'rgba(255, 255, 255, 0.6)',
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
              Sign in to Apple Music to match local tracks with Lossless ALAC (24-bit/48kHz), Hi-Res Lossless (24-bit/192kHz), and Dolby Atmos (12-channel 7.1.4 spatial audio).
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
                        Lossless (24b/48k): {matchState.losslessCount}
                      </span>
                      <span className="settings-chip" style={{ fontSize: '11px', padding: '3px 8px' }}>
                        Hi-Res (24b/192k): {matchState.hiresCount}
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
                <button
                  type="button"
                  className="settings-btn settings-btn-primary"
                  disabled={appleMusicIsConnecting}
                  onClick={() => void connectAppleMusic()}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.81-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M15.97 6.37c.61-.75 1.04-1.8 1.01-2.87-.96.04-2.1.65-2.77 1.43-.59.68-1.11 1.76-.97 2.81 1.07.08 2.15-.59 2.73-1.37z" />
                  </svg>
                  {appleMusicIsConnecting ? 'Signing in...' : 'Connect Apple Music'}
                </button>
              </div>
            )}

            {appleMusicError && (
              <p className="settings-note settings-note-error" style={{ marginTop: '10px' }}>
                {appleMusicError}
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
                  backgroundColor: youtubeMusicConnected ? 'rgba(52, 199, 89, 0.15)' : 'rgba(255, 255, 255, 0.08)',
                  color: youtubeMusicConnected ? '#34c759' : 'rgba(255, 255, 255, 0.6)',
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
                {!showYtmInput ? (
                  <button
                    type="button"
                    className="settings-btn settings-btn-primary"
                    onClick={() => setShowYtmInput(true)}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                      <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 14.5v-9l6 4.5-6 4.5z" />
                    </svg>
                    Connect YouTube Music
                  </button>
                ) : (
                  <form onSubmit={handleYtmSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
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
              <p className="settings-note settings-note-error" style={{ marginTop: '10px' }}>
                {youtubeMusicError}
              </p>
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

