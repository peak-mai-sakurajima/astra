import { useCallback, useEffect, useMemo, useRef, type FC } from 'react'
import { usePlayerStore } from '../../stores/playerStore'
import { useLibraryStore } from '../../stores/libraryStore'
import { useUIStore } from '../../stores/uiStore'
import { useLyricsStore } from '../../stores/lyricsStore'
import { usePlaybackClock } from '../../hooks/usePlaybackClock'
import { useLyricsEnrichment } from '../../hooks/useLyricsEnrichment'
import { useAudioSettingsStore } from '../../stores/audioSettingsStore'
import { useLyricsDisplaySettingsStore } from '../../stores/lyricsDisplaySettingsStore'
import AlbumArtwork from '../library/AlbumArtwork'
import {
  buildLyricsQuery,
  getCompensatedLyricsTime,
  getActiveLyricsResult,
  getLyricsLineSeekTimeSeconds,
  getSyncedLyricsDisplayLines,
  resolveSyncedLyricsTiming,
  resolveLyricsBodyState,
  INFO_SIDEBAR_LYRICS_BODY_COPY,
  shouldSkipAutoLyricsLoad,
  type SyncedLyricsDisplayLine
} from '../../utils/lyricsPresentation'

function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00'
  const mins = Math.floor(seconds / 60)
  const secs = Math.floor(seconds % 60)
  return `${mins}:${secs.toString().padStart(2, '0')}`
}

/**
 * Animated Dual Waveform Canvas matching Feishin screenshot aesthetic
 * Lime green upper wave and cyan lower wave
 */
const WaveformBackground: FC<{ isPlaying: boolean }> = ({ isPlaying }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const animFrameRef = useRef<number | null>(null)
  const phaseRef = useRef<number>(0)
  const sizeRef = useRef<{ width: number; height: number }>({ width: 0, height: 0 })

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    let ctx: CanvasRenderingContext2D | null = null
    try {
      ctx = canvas.getContext('2d')
    } catch {
      return
    }
    if (!ctx) return

    let running = true

    const drawFrame = () => {
      const { width, height } = sizeRef.current
      if (!ctx || width === 0 || height === 0) return

      ctx.clearRect(0, 0, width, height)
      const phase = phaseRef.current
      const midY = height * 0.52

      // Draw Green Wave (upper)
      ctx.beginPath()
      ctx.lineWidth = 1.8
      ctx.strokeStyle = 'rgba(132, 204, 22, 0.75)'
      for (let x = 0; x <= width; x += 3) {
        const normX = x / width
        const envelope = Math.sin(normX * Math.PI)
        const wave1 = Math.sin(normX * 12 + phase * 1.5) * 14 * envelope
        const wave2 = Math.cos(normX * 24 - phase * 0.8) * 8 * envelope
        const wave3 = Math.sin(normX * 6 + phase * 0.5) * 6 * envelope
        const y = midY - 6 + wave1 + wave2 + wave3
        if (x === 0) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      }
      ctx.stroke()

      // Draw Cyan Wave (lower)
      ctx.beginPath()
      ctx.lineWidth = 1.8
      ctx.strokeStyle = 'rgba(6, 182, 212, 0.70)'
      for (let x = 0; x <= width; x += 3) {
        const normX = x / width
        const envelope = Math.sin(normX * Math.PI)
        const wave1 = Math.cos(normX * 14 - phase * 1.2) * 12 * envelope
        const wave2 = Math.sin(normX * 20 + phase * 0.9) * 10 * envelope
        const wave3 = Math.cos(normX * 8 - phase * 0.4) * 5 * envelope
        const y = midY + 6 + wave1 + wave2 + wave3
        if (x === 0) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      }
      ctx.stroke()
    }

    const scheduleIfPlaying = () => {
      if (!running || animFrameRef.current !== null) return
      const { width, height } = sizeRef.current
      if (isPlaying && width > 0 && height > 0 && document.visibilityState === 'visible') {
        animFrameRef.current = requestAnimationFrame(render)
      }
    }

    const syncSize = () => {
      const nextWidth = canvas.clientWidth || 0
      const nextHeight = canvas.clientHeight || 0
      if (sizeRef.current.width !== nextWidth || sizeRef.current.height !== nextHeight) {
        sizeRef.current = { width: nextWidth, height: nextHeight }
        if (canvas.width !== nextWidth) canvas.width = nextWidth
        if (canvas.height !== nextHeight) canvas.height = nextHeight
      }
      drawFrame()
      scheduleIfPlaying()
    }

    let lastWaveDrawMs = 0
    const WAVE_FRAME_INTERVAL_MS = 30

    const render = (timestamp: number) => {
      animFrameRef.current = null
      if (!running) return
      try {
        const { width, height } = sizeRef.current
        if (isPlaying && width > 0 && height > 0 && document.visibilityState === 'visible') {
          if (lastWaveDrawMs === 0 || timestamp - lastWaveDrawMs >= WAVE_FRAME_INTERVAL_MS) {
            const dt = lastWaveDrawMs === 0 ? 16 : Math.min(100, timestamp - lastWaveDrawMs)
            lastWaveDrawMs = timestamp
            phaseRef.current += dt * 0.0018
            drawFrame()
          }
          animFrameRef.current = requestAnimationFrame(render)
        } else {
          lastWaveDrawMs = 0
          drawFrame()
        }
      } catch {
        // Prevent render error
      }
    }

    const resizeObserver = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(() => syncSize())
      : null
    resizeObserver?.observe(canvas)

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        drawFrame()
        scheduleIfPlaying()
      } else if (animFrameRef.current !== null) {
        cancelAnimationFrame(animFrameRef.current)
        animFrameRef.current = null
      }
    }
    document.addEventListener('visibilitychange', onVisibilityChange)

    syncSize()
    scheduleIfPlaying()

    return () => {
      running = false
      resizeObserver?.disconnect()
      document.removeEventListener('visibilitychange', onVisibilityChange)
      if (animFrameRef.current !== null) {
        cancelAnimationFrame(animFrameRef.current)
        animFrameRef.current = null
      }
    }
  }, [isPlaying])

  return <canvas ref={canvasRef} className="right-sidebar-waveform-canvas" aria-hidden="true" />
}

function RightSidebarLyricsSection({
  rightSidebarTab,
  displayedSyncedLines,
  syncedLines,
  duration,
  effectiveDelayMs,
  lyricsSyncOffsetSec,
  lyricsIsLoading,
  isPlaying,
  onLineClick,
  onExpand
}: {
  rightSidebarTab: 'split' | 'lyrics'
  displayedSyncedLines: SyncedLyricsDisplayLine[]
  syncedLines: Parameters<typeof resolveSyncedLyricsTiming>[0]
  duration: number
  effectiveDelayMs: number
  lyricsSyncOffsetSec: number
  lyricsIsLoading: boolean
  isPlaying: boolean
  onLineClick: (timestampMs: number) => void
  onExpand: () => void
}) {
  useLyricsEnrichment()
  const currentTime = usePlaybackClock(0.1)
  const compensatedTime = useMemo(
    () => getCompensatedLyricsTime(currentTime, duration, effectiveDelayMs, lyricsSyncOffsetSec),
    [currentTime, duration, effectiveDelayMs, lyricsSyncOffsetSec]
  )
  const syncedTiming = useMemo(
    () => resolveSyncedLyricsTiming(syncedLines, compensatedTime, { durationSeconds: duration }),
    [compensatedTime, duration, syncedLines]
  )
  const activeLineIndex = syncedTiming?.activeLineIndex ?? -1
  const activeLine = activeLineIndex >= 0 && activeLineIndex < displayedSyncedLines.length ? displayedSyncedLines[activeLineIndex] : null
  const prevLine = activeLineIndex > 0 && activeLineIndex - 1 < displayedSyncedLines.length ? displayedSyncedLines[activeLineIndex - 1] : null
  const nextLine = activeLineIndex >= 0 && activeLineIndex + 1 < displayedSyncedLines.length ? displayedSyncedLines[activeLineIndex + 1] : null

  const onLineKeyDown = (timestampMs: number) => (event: React.KeyboardEvent) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      onLineClick(timestampMs)
    }
  }

  return (
    <div className={`right-sidebar-lyrics-section ${rightSidebarTab === 'lyrics' ? 'is-full-view' : ''}`}>
      <WaveformBackground isPlaying={isPlaying} />
      <div className="right-sidebar-lyrics-header-actions">
        <button
          type="button"
          className="right-sidebar-expand-btn"
          onClick={onExpand}
          title="Expand lyrics to fullscreen"
          aria-label="Expand lyrics to fullscreen"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
          </svg>
        </button>
      </div>
      <div className="right-sidebar-lyrics-body">
        {displayedSyncedLines.length > 0 ? (
          rightSidebarTab === 'lyrics' ? (
            <div className="right-sidebar-lyrics-full-list">
              {displayedSyncedLines.map((line, idx) => {
                if (line.kind !== 'lyric') return null
                const isCurrent = idx === activeLineIndex
                const seekTimestampMs = line.timestampMs
                return (
                  <div
                    key={`${idx}-${line.timestampMs}`}
                    className={`right-sidebar-lyric-item ${isCurrent ? 'is-current' : 'is-inactive'}`}
                    onClick={() => onLineClick(seekTimestampMs)}
                    onKeyDown={onLineKeyDown(seekTimestampMs)}
                    role="button"
                    tabIndex={0}
                  >
                    {line.text}
                  </div>
                )
              })}
            </div>
          ) : (
            <div className="right-sidebar-lyrics-focused">
              {prevLine && prevLine.kind === 'lyric' && (
                <div
                  className="right-sidebar-lyric-line is-prev"
                  onClick={() => onLineClick(prevLine.timestampMs)}
                  onKeyDown={onLineKeyDown(prevLine.timestampMs)}
                  role="button"
                  tabIndex={0}
                >
                  {prevLine.text}
                </div>
              )}
              {activeLine && activeLine.kind === 'lyric' ? (
                <div
                  className="right-sidebar-lyric-line is-active-lyric"
                  onClick={() => onLineClick(activeLine.timestampMs)}
                  onKeyDown={onLineKeyDown(activeLine.timestampMs)}
                  role="button"
                  tabIndex={0}
                >
                  {activeLine.text}
                </div>
              ) : (
                <div className="right-sidebar-lyric-line is-active-lyric is-instrumental">
                  {'\u2022\u2022\u2022'}
                </div>
              )}
              {nextLine && nextLine.kind === 'lyric' && (
                <div
                  className="right-sidebar-lyric-line is-next"
                  onClick={() => onLineClick(nextLine.timestampMs)}
                  onKeyDown={onLineKeyDown(nextLine.timestampMs)}
                  role="button"
                  tabIndex={0}
                >
                  {nextLine.text}
                </div>
              )}
            </div>
          )
        ) : (
          <div className="right-sidebar-lyrics-fallback">
            {lyricsIsLoading ? 'Loading lyrics...' : 'No synchronized lyrics available'}
          </div>
        )}
      </div>
    </div>
  )
}

export default function RightSidebar() {
  const currentTrack = usePlayerStore((s) => s.currentTrack)
  const duration = usePlayerStore((s) => s.duration)
  const playbackState = usePlayerStore((s) => s.playbackState)
  const togglePlay = usePlayerStore((s) => s.togglePlay)
  const queueItems = usePlayerStore((s) => s.queueItems)
  const upcomingQueueIds = usePlayerStore((s) => s.upcomingQueueIds)
  const getResolvedUpcomingEntries = usePlayerStore((s) => s.getResolvedUpcomingEntries)
  const playQueuedItem = usePlayerStore((s) => s.playQueuedItem)
  const seek = usePlayerStore((s) => s.seek)

  const isFavorite = useLibraryStore((s) => s.isFavorite)
  const toggleFavorite = useLibraryStore((s) => s.toggleFavorite)

  const toggleRightSidebar = useUIStore((s) => s.toggleRightSidebar)
  const rightSidebarTab = useUIStore((s) => s.rightSidebarTab)
  const setRightSidebarTab = useUIStore((s) => s.setRightSidebarTab)
  const isFullscreen = useUIStore((s) => s.isFullscreen)
  const setFullscreen = useUIStore((s) => s.setFullscreen)
  const setFullscreenLyricsVisible = useUIStore((s) => s.setFullscreenLyricsVisible)
  const toggleFullscreenLyricsVisible = useUIStore((s) => s.toggleFullscreenLyricsVisible)

  const handleExpandLyricsToFullscreen = useCallback(() => {
    if (!isFullscreen) {
      setFullscreen(true)
      setFullscreenLyricsVisible(true)
      return
    }
    toggleFullscreenLyricsVisible()
  }, [isFullscreen, setFullscreen, setFullscreenLyricsVisible, toggleFullscreenLyricsVisible])

  const effectiveDelayMs = useAudioSettingsStore((s) => s.effectiveDelayMs)
  const lyricsSyncOffsetSec = useLyricsDisplaySettingsStore((s) => s.settings.syncOffsetSec)
  const spatialMode = useAudioSettingsStore((s) => s.spatialMode)
  const spatialLayoutPresetId = useAudioSettingsStore((s) => s.spatialLayoutPresetId)

  const lyricsTrackPath = useLyricsStore((s) => s.currentTrackPath)
  const lyricsResult = useLyricsStore((s) => s.currentResult)
  const lyricsIsLoading = useLyricsStore((s) => s.isLoading)
  const lyricsStoreError = useLyricsStore((s) => s.errorMessage)
  const loadLyricsForTrack = useLyricsStore((s) => s.loadForTrack)

  const upcomingQueueEntries = useMemo(() => {
    try {
      if (typeof getResolvedUpcomingEntries === 'function') {
        return getResolvedUpcomingEntries() ?? []
      }
      return []
    } catch {
      return []
    }
  }, [getResolvedUpcomingEntries, queueItems, upcomingQueueIds])

  // Resolve lyrics
  const lyricsQuery = useMemo(() => buildLyricsQuery(currentTrack), [currentTrack])
  const activeLyricsResult = useMemo(
    () => getActiveLyricsResult(currentTrack?.path ?? null, lyricsTrackPath, lyricsResult),
    [currentTrack?.path, lyricsResult, lyricsTrackPath]
  )

  useEffect(() => {
    if (!lyricsQuery) return
    if (shouldSkipAutoLyricsLoad(lyricsQuery, useLyricsStore.getState())) return
    void loadLyricsForTrack(lyricsQuery)
  }, [lyricsQuery, loadLyricsForTrack])

  const bodyState = useMemo(() => resolveLyricsBodyState({
    currentTrack,
    activeLyricsResult,
    isLoading: lyricsIsLoading,
    errorMessage: lyricsStoreError,
    copy: INFO_SIDEBAR_LYRICS_BODY_COPY
  }), [activeLyricsResult, currentTrack, lyricsIsLoading, lyricsStoreError])

  const syncedLines = bodyState.kind === 'hit_synced' ? bodyState.syncedLines : []
  const displayedSyncedLines = useMemo(
    () => getSyncedLyricsDisplayLines(syncedLines, { durationSeconds: duration }),
    [duration, syncedLines]
  )

  const handleLineClick = useCallback((timestampMs: number) => {
    const seekSeconds = getLyricsLineSeekTimeSeconds(timestampMs, duration, effectiveDelayMs, lyricsSyncOffsetSec)
    if (seekSeconds !== null) {
      void seek(seekSeconds)
    }
  }, [seek, duration, effectiveDelayMs, lyricsSyncOffsetSec])

  const isPlaying = playbackState === 'playing'

  return (
    <aside className="right-sidebar" aria-label="Now Playing and Queue Sidebar">
      {/* Sidebar Header & Tab Switcher */}
      <div className="right-sidebar-header">
        <div className="right-sidebar-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={rightSidebarTab === 'split'}
            className={`right-sidebar-tab ${rightSidebarTab === 'split' ? 'active' : ''}`}
            onClick={() => setRightSidebarTab('split')}
          >
            Split
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={rightSidebarTab === 'queue'}
            className={`right-sidebar-tab ${rightSidebarTab === 'queue' ? 'active' : ''}`}
            onClick={() => setRightSidebarTab('queue')}
          >
            Queue
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={rightSidebarTab === 'lyrics'}
            className={`right-sidebar-tab ${rightSidebarTab === 'lyrics' ? 'active' : ''}`}
            onClick={() => setRightSidebarTab('lyrics')}
          >
            Lyrics
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={rightSidebarTab === 'specs'}
            className={`right-sidebar-tab ${rightSidebarTab === 'specs' ? 'active' : ''}`}
            onClick={() => setRightSidebarTab('specs')}
          >
            Specs
          </button>
        </div>

        <button
          type="button"
          className="right-sidebar-close-btn"
          onClick={toggleRightSidebar}
          title="Collapse right sidebar"
          aria-label="Collapse right sidebar"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="9 18 15 12 9 6" />
          </svg>
        </button>
      </div>

      {/* Main Content Area */}
      <div className={`right-sidebar-content tab-${rightSidebarTab}`}>
        {/* Queue Section (shown in 'split' or 'queue' tab) */}
        {(rightSidebarTab === 'split' || rightSidebarTab === 'queue') && (
          <div className={`right-sidebar-queue-section ${rightSidebarTab === 'queue' ? 'is-full-view' : ''}`}>
            {/* Table Header: # TITLE clock heart */}
            <div className="right-sidebar-table-header">
              <span className="th-num">#</span>
              <span className="th-title">TITLE</span>
              <span className="th-duration" title="Duration">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <circle cx="12" cy="12" r="10" />
                  <polyline points="12 6 12 12 16 14" />
                </svg>
              </span>
              <span className="th-heart" title="Favorite">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
                </svg>
              </span>
            </div>

            {/* Track List */}
            <div className="right-sidebar-track-list">
              {/* Active Now Playing Track */}
              {currentTrack && (
                <div
                  className="right-sidebar-track-row is-active"
                  title={`Playing: ${currentTrack.title} (click to toggle playback)`}
                  role="button"
                  tabIndex={0}
                  onClick={() => void togglePlay()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void togglePlay()
                  }}
                >
                  <div className="track-row-col-num">
                    <span className="right-sidebar-play-icon" aria-label="Now playing">
                      {isPlaying ? (
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
                          <polygon points="5 3 19 12 5 21 5 3" />
                        </svg>
                      ) : (
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
                          <rect x="6" y="4" width="4" height="16" />
                          <rect x="14" y="4" width="4" height="16" />
                        </svg>
                      )}
                    </span>
                  </div>

                  <div className="track-row-col-art">
                    {currentTrack.artworkData ? (
                      <img
                        src={currentTrack.artworkData}
                        alt={currentTrack.title}
                        style={{ width: 38, height: 38, objectFit: 'cover', borderRadius: 4 }}
                      />
                    ) : (
                      <AlbumArtwork
                        hash={currentTrack.artworkHash ?? null}
                        alt={currentTrack.title}
                      />
                    )}
                  </div>

                  <div className="track-row-col-info">
                    <div className="track-title-text is-active-title" title={currentTrack.title}>
                      {currentTrack.title}
                    </div>
                    <div className="track-artist-text" title={currentTrack.artist}>
                      {currentTrack.artist}
                    </div>
                  </div>

                  <div className="track-row-col-duration">
                    {formatDuration(currentTrack.duration || duration)}
                  </div>

                  <div className="track-row-col-heart" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      className={`track-heart-btn ${Boolean(currentTrack?.path && isFavorite?.(currentTrack.path)) ? 'is-fav' : ''}`}
                      onClick={(e) => {
                        e.stopPropagation()
                        if (currentTrack?.path) void toggleFavorite(currentTrack.path)
                      }}
                      title={Boolean(currentTrack?.path && isFavorite?.(currentTrack.path)) ? 'Remove from favorites' : 'Add to favorites'}
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill={Boolean(currentTrack?.path && isFavorite?.(currentTrack.path)) ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2">
                        <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
                      </svg>
                    </button>
                  </div>
                </div>
              )}

              {/* Upcoming Queue Tracks */}
              {upcomingQueueEntries.map((item, idx) => {
                if (!item?.track) return null
                const track = item.track
                const isFav = Boolean(track.path && isFavorite?.(track.path))
                return (
                  <div
                    key={item.queueId || `upcoming-${idx}`}
                    className="right-sidebar-track-row"
                    onClick={() => void playQueuedItem(item.queueId, { manualStart: true })}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void playQueuedItem(item.queueId, { manualStart: true })
                    }}
                    title={`Play ${track.title || 'Unknown Track'}`}
                  >
                    <div className="track-row-col-num">
                      <span className="track-index-num">{idx + 1}</span>
                    </div>

                    <div className="track-row-col-art">
                      {track.artworkData ? (
                        <img
                          src={track.artworkData}
                          alt={track.title || ''}
                          style={{ width: 38, height: 38, objectFit: 'cover', borderRadius: 4 }}
                        />
                      ) : (
                        <AlbumArtwork
                          hash={track.artworkHash ?? null}
                          alt={track.title || ''}
                        />
                      )}
                    </div>

                    <div className="track-row-col-info">
                      <div className="track-title-text" title={track.title || ''}>
                        {track.title || 'Unknown Track'}
                      </div>
                      <div className="track-artist-text" title={track.artist || ''}>
                        {track.artist || 'Unknown Artist'}
                      </div>
                    </div>

                    <div className="track-row-col-duration">
                      {formatDuration(track.duration || 0)}
                    </div>

                    <div className="track-row-col-heart" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        className={`track-heart-btn ${isFav ? 'is-fav' : ''}`}
                        onClick={() => track.path && void toggleFavorite(track.path)}
                        title={isFav ? 'Remove from favorites' : 'Add to favorites'}
                      >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill={isFav ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2">
                          <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
                        </svg>
                      </button>
                    </div>
                  </div>
                )
              })}


              {!currentTrack && upcomingQueueEntries.length === 0 && (
                <div className="right-sidebar-empty-queue">
                  Queue is empty
                </div>
              )}
            </div>
          </div>
        )}

        {/* Live Synced Lyrics Section (shown in 'split' or 'lyrics' tab) */}
        {(rightSidebarTab === 'split' || rightSidebarTab === 'lyrics') && (
          <RightSidebarLyricsSection
            rightSidebarTab={rightSidebarTab}
            displayedSyncedLines={displayedSyncedLines}
            syncedLines={syncedLines}
            duration={duration}
            effectiveDelayMs={effectiveDelayMs}
            lyricsSyncOffsetSec={lyricsSyncOffsetSec}
            lyricsIsLoading={lyricsIsLoading}
            isPlaying={isPlaying}
            onLineClick={handleLineClick}
            onExpand={handleExpandLyricsToFullscreen}
          />
        )}

        {/* Audiophile Track Specs Section */}
        {rightSidebarTab === 'specs' && (
          <div className="right-sidebar-specs-section">
            <div className="right-sidebar-specs-card">
              <div className="specs-card-title">STREAM & DAC SPECIFICATIONS</div>

              <div className="specs-grid">
                <div className="specs-item">
                  <span className="specs-item-label">Format / Codec</span>
                  <span className="specs-item-value">{currentTrack?.format?.toUpperCase() ?? 'PCM'}</span>
                </div>
                <div className="specs-item">
                  <span className="specs-item-label">Sample Rate</span>
                  <span className="specs-item-value">
                    {currentTrack?.sampleRate ? `${(currentTrack.sampleRate / 1000).toFixed(1)} kHz` : '48.0 kHz'}
                  </span>
                </div>
                <div className="specs-item">
                  <span className="specs-item-label">Bit Depth</span>
                  <span className="specs-item-value">
                    {currentTrack?.bitDepth ? `${currentTrack.bitDepth}-bit` : '24-bit'}
                  </span>
                </div>
                <div className="specs-item">
                  <span className="specs-item-label">Channels</span>
                  <span className="specs-item-value">
                    {currentTrack?.channels === 12
                      ? '12 ch (7.1.4 Dolby Atmos)'
                      : currentTrack?.channels === 6
                      ? '6 ch (5.1 Surround)'
                      : `${currentTrack?.channels ?? 2} ch (Stereo)`}
                  </span>
                </div>
                <div className="specs-item">
                  <span className="specs-item-label">Spatial Audio</span>
                  <span className="specs-item-value">
                    {spatialMode !== 'off' ? `${spatialLayoutPresetId} (${spatialMode})` : 'Stereo Direct'}
                  </span>
                </div>
                <div className="specs-item">
                  <span className="specs-item-label">Source Type</span>
                  <span className="specs-item-value">
                    {currentTrack?.sourceType === 'apple_music'
                      ? 'Apple Music Stream'
                      : currentTrack?.sourceType === 'youtube_music'
                      ? 'YouTube Music Stream'
                      : currentTrack?.sourceType ?? 'Local Library'}
                  </span>
                </div>
              </div>

              {currentTrack?.audioTraits && currentTrack.audioTraits.length > 0 && (
                <div className="specs-traits-row">
                  <span className="specs-traits-label">Available Traits:</span>
                  <div className="specs-traits-badges">
                    {currentTrack.audioTraits.map((t) => (
                      <span key={t} className="specs-trait-badge">
                        {t}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </aside>
  )
}

