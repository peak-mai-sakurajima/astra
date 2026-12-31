import { useMemo, useState } from 'react'
import { usePlayerStore } from '../../stores/playerStore'
import { useLyricsStore } from '../../stores/lyricsStore'
import AlbumArtwork from '../library/AlbumArtwork'
import { usePlaybackClock } from '../../hooks/usePlaybackClock'
import { buildLyricsQuery } from '../../utils/lyricsPresentation'
import BraccatoLyrics from './BraccatoLyrics'
import LyricsDock from './LyricsDock'
import { useLyricsDisplaySettingsStore } from '../../stores/lyricsDisplaySettingsStore'

interface SoronaLyricsPaneProps {
  onExpand: () => void
}

interface SoronaLyricsFullscreenProps {
  onCollapse: () => void
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00'
  const mins = Math.floor(seconds / 60)
  const secs = Math.floor(seconds % 60)
  return `${mins}:${secs.toString().padStart(2, '0')}`
}

export function SoronaLyricsPane({ onExpand }: SoronaLyricsPaneProps) {
  const [queueOpen, setQueueOpen] = useState(false)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const syncOffsetSec = useLyricsDisplaySettingsStore((state) => state.settings.syncOffsetSec)
  const setSyncOffsetSec = useLyricsDisplaySettingsStore((state) => state.setSyncOffsetSec)
  const currentTrack = usePlayerStore((state) => state.currentTrack)
  const queueItems = usePlayerStore((state) => state.queueItems)
  const upcomingQueueIds = usePlayerStore((state) => state.upcomingQueueIds)
  const getResolvedUpcomingEntries = usePlayerStore((state) => state.getResolvedUpcomingEntries)
  const playQueuedItem = usePlayerStore((state) => state.playQueuedItem)
  const refreshForTrack = useLyricsStore((state) => state.refreshForTrack)

  const handleRefreshLyrics = async () => {
    if (!currentTrack || isRefreshing) return
    setIsRefreshing(true)
    try {
      const query = buildLyricsQuery(currentTrack)
      await refreshForTrack(query)
    } finally {
      setIsRefreshing(false)
    }
  }

  const upcomingEntries = useMemo(() => {
    try {
      return getResolvedUpcomingEntries(40) ?? []
    } catch {
      return []
    }
  }, [getResolvedUpcomingEntries, queueItems, upcomingQueueIds])

  return (
    <section className="sorona-lyrics-pane" aria-label="Lyrics">
      <header className="sorona-pane-toolbar">
        <span className="sorona-pane-title">Lyrics</span>
        <div className="sorona-pane-actions">
          <button
            type="button"
            className="sorona-pane-icon"
            onClick={handleRefreshLyrics}
            disabled={isRefreshing}
            aria-label="Refresh lyrics"
            title="Refresh lyrics"
          >
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              style={{
                animation: isRefreshing ? 'spin 1s linear infinite' : 'none'
              }}
            >
              <path d="M21.5 2v6h-6M2.5 22v-6h6M2 11.5a10 10 0 0 1 18.8-4.3M22 12.5a10 10 0 0 1-18.8 4.2" />
            </svg>
          </button>
          <button
            type="button"
            className={`sorona-pane-pill ${queueOpen ? 'is-active' : ''}`}
            onClick={() => setQueueOpen((open) => !open)}
            aria-pressed={queueOpen}
          >
            Queue
          </button>
          <button
            type="button"
            className="sorona-pane-icon"
            onClick={onExpand}
            aria-label="Expand lyrics"
            title="Expand lyrics"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M8 3H5a2 2 0 0 0-2 2v3" />
              <path d="M16 3h3a2 2 0 0 1 2 2v3" />
              <path d="M8 21H5a2 2 0 0 1-2-2v-3" />
              <path d="M16 21h3a2 2 0 0 0 2-2v-3" />
            </svg>
          </button>
        </div>
      </header>

      <div className="sorona-pane-body">
        <BraccatoLyrics variant="pane" syncOffsetSec={syncOffsetSec} />
        <LyricsDock
          syncOffsetSec={syncOffsetSec}
          onSyncOffsetSecChange={setSyncOffsetSec}
          compact
          bottom={12}
          right={12}
        />
      </div>

      {queueOpen && (
        <aside className="sorona-pane-queue" aria-label="Queue">
          <header className="sorona-pane-queue-head">
            <span>Up next</span>
            <button
              type="button"
              className="sorona-pane-icon"
              onClick={() => setQueueOpen(false)}
              aria-label="Close queue"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M18 6 6 18" />
                <path d="m6 6 12 12" />
              </svg>
            </button>
          </header>
          <div className="sorona-pane-queue-list">
            {upcomingEntries.length > 0 ? upcomingEntries.map((entry, index) => (
              <button
                key={entry.queueId}
                type="button"
                className="sorona-queue-row"
                onClick={() => void playQueuedItem(entry.queueId)}
              >
                <span className="sorona-queue-index">{index + 1}</span>
                <span className="sorona-queue-meta">
                  <span className="sorona-queue-title">{entry.track.title}</span>
                  <span className="sorona-queue-artist">{entry.track.artist}</span>
                </span>
                <span className="sorona-queue-time">{formatTime(entry.track.duration)}</span>
              </button>
            )) : (
              <p className="sorona-queue-empty">Queue is empty</p>
            )}
          </div>
        </aside>
      )}
    </section>
  )
}

function FullscreenProgress({ duration }: { duration: number }) {
  const currentTime = usePlaybackClock(0.25)
  const progress = duration > 0 ? Math.max(0, Math.min(1, currentTime / duration)) : 0
  return (
    <div className="sorona-fullscreen-progress">
      <span>{formatTime(currentTime)}</span>
      <div className="sorona-fullscreen-progress-track">
        <div
          className="sorona-fullscreen-progress-fill"
          style={{ transform: `scaleX(${progress})` }}
        />
      </div>
      <span>{formatTime(duration)}</span>
    </div>
  )
}

export function SoronaLyricsFullscreen({ onCollapse }: SoronaLyricsFullscreenProps) {
  const [isRefreshing, setIsRefreshing] = useState(false)
  const syncOffsetSec = useLyricsDisplaySettingsStore((state) => state.settings.syncOffsetSec)
  const setSyncOffsetSec = useLyricsDisplaySettingsStore((state) => state.setSyncOffsetSec)
  const currentTrack = usePlayerStore((state) => state.currentTrack)
  const duration = usePlayerStore((state) => state.duration)
  const playbackState = usePlayerStore((state) => state.playbackState)
  const shuffle = usePlayerStore((state) => state.shuffle)
  const repeat = usePlayerStore((state) => state.repeat)
  const togglePlay = usePlayerStore((state) => state.togglePlay)
  const playNext = usePlayerStore((state) => state.playNext)
  const playPrevious = usePlayerStore((state) => state.playPrevious)
  const toggleShuffle = usePlayerStore((state) => state.toggleShuffle)
  const toggleRepeat = usePlayerStore((state) => state.toggleRepeat)
  const resolvedQueueLength = usePlayerStore((state) => state.getResolvedQueueLength())
  const refreshForTrack = useLyricsStore((state) => state.refreshForTrack)
  const isPlaying = playbackState === 'playing'
  const isLoadingTrack = playbackState === 'loading'
  const backdropImage = currentTrack?.artworkData
    ? `url("${currentTrack.artworkData}")`
    : undefined

  const handleRefreshLyrics = async () => {
    if (!currentTrack || isRefreshing) return
    setIsRefreshing(true)
    try {
      const query = buildLyricsQuery(currentTrack)
      await refreshForTrack(query)
    } finally {
      setIsRefreshing(false)
    }
  }

  return (
    <div className="sorona-lyrics-fullscreen">
      <div
        className="sorona-fullscreen-backdrop"
        style={backdropImage ? { backgroundImage: backdropImage } : undefined}
        aria-hidden="true"
      />
      <div className="sorona-fullscreen-scrim" aria-hidden="true" />

      <header className="sorona-fullscreen-topbar">
        <span className="sorona-fullscreen-eyebrow">Now playing</span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button
            type="button"
            className="sorona-fullscreen-collapse"
            onClick={handleRefreshLyrics}
            disabled={isRefreshing}
            aria-label="Refresh lyrics"
            title="Refresh lyrics"
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              style={{
                animation: isRefreshing ? 'spin 1s linear infinite' : 'none'
              }}
            >
              <path d="M21.5 2v6h-6M2.5 22v-6h6M2 11.5a10 10 0 0 1 18.8-4.3M22 12.5a10 10 0 0 1-18.8 4.2" />
            </svg>
          </button>
          <button
            type="button"
            className="sorona-fullscreen-collapse"
            onClick={onCollapse}
            aria-label="Collapse lyrics fullscreen"
            title="Collapse lyrics (Esc)"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M8 3v3a2 2 0 0 1-2 2H3" />
              <path d="M16 3v3a2 2 0 0 0 2 2h3" />
              <path d="M8 21v-3a2 2 0 0 0-2-2H3" />
              <path d="M16 21v-3a2 2 0 0 1 2-2h3" />
            </svg>
          </button>
        </div>
      </header>

      <div className="sorona-fullscreen-body">
        <aside className="sorona-fullscreen-primary">
          <div className="sorona-fullscreen-artwork">
            {currentTrack?.artworkHash ? (
              <AlbumArtwork hash={currentTrack.artworkHash} alt="Album art" variant="card" />
            ) : currentTrack?.artworkData ? (
              <img src={currentTrack.artworkData} alt="Album art" />
            ) : (
              <div className="sorona-fullscreen-artwork-placeholder">&#9835;</div>
            )}
          </div>

          <div className="sorona-fullscreen-track">
            <h1 className="sorona-fullscreen-title">{currentTrack?.title ?? 'No track playing'}</h1>
            <p className="sorona-fullscreen-artist">{currentTrack?.artist ?? '-'}</p>
            <p className="sorona-fullscreen-album">{currentTrack?.album ?? '-'}</p>
          </div>

          <FullscreenProgress duration={duration} />

          <div className="sorona-fullscreen-controls">
            <button
              type="button"
              className={`sorona-fullscreen-control ${shuffle ? 'is-active' : ''}`}
              onClick={toggleShuffle}
              aria-label="Shuffle"
              disabled={resolvedQueueLength === 0}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <path d="M16 3h5v5" />
                <path d="M4 20 21 3" />
                <path d="M21 16v5h-5" />
                <path d="M15 15 21 21" />
                <path d="M4 4 9 9" />
              </svg>
            </button>
            <button
              type="button"
              className="sorona-fullscreen-control"
              onClick={() => void playPrevious()}
              aria-label="Previous"
              disabled={resolvedQueueLength === 0}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <line x1="6" y1="5" x2="6" y2="19" />
                <polygon points="18,5 8,12 18,19" />
              </svg>
            </button>
            <button
              type="button"
              className="sorona-fullscreen-control sorona-fullscreen-control-play"
              onClick={() => void togglePlay()}
              aria-label={isPlaying ? 'Pause' : 'Play'}
              disabled={!currentTrack || isLoadingTrack}
            >
              {isLoadingTrack ? (
                <span className="loading-spinner" />
              ) : isPlaying ? (
                <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M6 4h4v16H6V4zm8 0h4v16h-4V4z" />
                </svg>
              ) : (
                <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M8 5v14l11-7z" />
                </svg>
              )}
            </button>
            <button
              type="button"
              className="sorona-fullscreen-control"
              onClick={() => void playNext()}
              aria-label="Next"
              disabled={resolvedQueueLength === 0}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <line x1="18" y1="5" x2="18" y2="19" />
                <polygon points="6,5 16,12 6,19" />
              </svg>
            </button>
            <button
              type="button"
              className={`sorona-fullscreen-control ${repeat !== 'none' ? 'is-active' : ''}`}
              onClick={toggleRepeat}
              aria-label="Repeat"
              title={repeat === 'none' ? 'Repeat off' : repeat === 'all' ? 'Repeat all' : 'Repeat one'}
              disabled={resolvedQueueLength === 0}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 7h13a4 4 0 0 1 4 4v1" />
                <polyline points="17 4 20 7 17 10" />
                <path d="M21 17H8a4 4 0 0 1-4-4v-1" />
                <polyline points="7 20 4 17 7 14" />
              </svg>
            </button>
          </div>
        </aside>

        <section className="sorona-fullscreen-lyrics" aria-label="Lyrics">
          <BraccatoLyrics variant="fullscreen" syncOffsetSec={syncOffsetSec} />
          <LyricsDock
            syncOffsetSec={syncOffsetSec}
            onSyncOffsetSecChange={setSyncOffsetSec}
            bottom={24}
            right={24}
          />
        </section>
      </div>
    </div>
  )
}

