import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { EMPTY_JAMEWI_STATE, JAMEWI_GEOMETRY, JAMEWI_TIMING } from '../../../types/jamewi'
import { mergeMiniPlayerSnapshots, type MiniPlayerSnapshot } from '../../../types/miniPlayer'
import type { LyricsPopoutSnapshot } from '../../../types/lyricsPopout'
import {
  buildJamewiTimeline,
  createJamewiDemoTracks,
  getJamewiPauseDotStates,
  getJamewiRowAt,
  getJamewiSpanVisual,
  type JamewiCue
} from '../../../shared/jamewiTimeline'
import '../../styles/jamewi.css'

function formatTimer(seconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0))
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, '0')}`
}

function Icon({ name }: { name: 'prev' | 'next' | 'play' | 'pause' | 'minimize' | 'open' | 'music' | 'refresh' }) {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {name === 'play' && <path d="M7 4.5v15L20 12Z" fill="currentColor" strokeWidth="1.2" />}
      {name === 'pause' && (
        <g fill="currentColor" stroke="none">
          <rect x="6" y="4.5" width="4" height="15" rx="1" />
          <rect x="14" y="4.5" width="4" height="15" rx="1" />
        </g>
      )}
      {name === 'prev' && <path d="m11 5-9 7 9 7V5Zm11 0-9 7 9 7V5Z" fill="currentColor" strokeWidth="1.2" />}
      {name === 'next' && <path d="m2 5 9 7-9 7V5Zm11 0 9 7-9 7V5Z" fill="currentColor" strokeWidth="1.2" />}
      {name === 'minimize' && <path d="M6 12h12" />}
      {name === 'open' && <path d="M6 18 18 6M7 6h11v11" />}
      {name === 'refresh' && <path d="M21 12a9 9 0 1 1-2.64-6.36M21 3v6h-6" />}
      {name === 'music' && (
        <>
          <path d="M9 18V5l11-2v13M9 8l11-2" />
          <circle cx="6" cy="18" r="2.5" />
          <circle cx="17" cy="16" r="2.5" />
        </>
      )}
    </svg>
  )
}

function renderCueText(cue: JamewiCue, posUs: number, animate: boolean, isFocused: boolean) {
  if (cue.spans.length === 0) {
    return (
      <span style={{ color: isFocused ? '#ffffff' : undefined }}>
        {cue.text}
      </span>
    )
  }

  const parts: Array<{ key: string; node: React.ReactNode }> = []
  let cursor = 0

  for (let i = 0; i < cue.spans.length; i++) {
    const span = cue.spans[i]
    if (span.startChar > cursor) {
      parts.push({
        key: `gap-${i}`,
        node: <span className="jamewi-word-space">{cue.text.slice(cursor, span.startChar)}</span>
      })
    }

    const vis = getJamewiSpanVisual(span, posUs, animate && isFocused)
    const fillPct = Math.max(0, Math.min(100, vis.progress * 100))
    const useSweep = isFocused && animate && fillPct > 0 && fillPct < 100
    const glowShadow = !useSweep && vis.glow > 0.05
      ? `0 0 ${(vis.glow * 10).toFixed(1)}px rgba(255, 255, 255, ${(vis.glow * 0.42).toFixed(2)})`
      : undefined
    const wordStyle = {
      transform: animate && isFocused ? `translateY(${-vis.liftPx.toFixed(2)}px) scale(${vis.scale.toFixed(3)})` : undefined,
      color: !isFocused
        ? 'rgba(248, 250, 252, 0.45)'
        : useSweep
          ? 'rgba(248, 250, 252, 0.52)'
          : fillPct >= 100 || (fillPct > 0 && !animate)
            ? '#ffffff'
            : 'rgba(248, 250, 252, 0.52)',
      textShadow: glowShadow,
      ...(useSweep ? { '--jamewi-sweep-pct': `${fillPct.toFixed(1)}%` } : {})
    } as CSSProperties
    parts.push({
      key: `w-${i}`,
      node: (
        <span
          className={useSweep ? 'jamewi-word is-sweeping' : 'jamewi-word'}
          data-text={useSweep ? span.text : undefined}
          style={wordStyle}
        >
          {span.text}
        </span>
      )
    })
    cursor = span.endChar
  }

  if (cursor < cue.text.length) {
    parts.push({
      key: 'tail',
      node: <span className="jamewi-word-space">{cue.text.slice(cursor)}</span>
    })
  }

  return <>{parts.map((p) => <span key={p.key}>{p.node}</span>)}</>
}

export default function JamewiIslandApp() {
  const api = window.electronAPI.jamewi
  const [state, setState] = useState(EMPTY_JAMEWI_STATE)
  const [snapshot, setSnapshot] = useState<MiniPlayerSnapshot | null>(null)
  const [lyricsSnapshot, setLyricsSnapshot] = useState<LyricsPopoutSnapshot | null>(null)
  const [hovered, setHovered] = useState(false)
  const [expandedByLipHover, setExpandedByLipHover] = useState(false)
  const [pillOpened, setPillOpened] = useState(false)
  const [reduced, setReduced] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches)
  const [badArtwork, setBadArtwork] = useState<string | null>(null)
  const [fading, setFading] = useState(false)
  const [seekingTime, setSeekingTime] = useState<number | null>(null)
  const [browseRowOffset, setBrowseRowOffset] = useState<number | null>(null)
  const [demoIndex, setDemoIndex] = useState(0)
  const [demoPlaying, setDemoPlaying] = useState(true)
  const [demoTimeS, setDemoTimeS] = useState(4)
  const [clockMs, setClockMs] = useState(() => Date.now())

  const prevTrackKeyRef = useRef<string | null>(null)
  const browseResetTimerRef = useRef<number | null>(null)
  const suppressLipExpandUntilRef = useRef(0)
  const hoverZoneRef = useRef<HTMLDivElement | null>(null)
  const [reelEl, setReelEl] = useState<HTMLDivElement | null>(null)
  const lyricsToggleHoldRef = useRef<{ x: number; y: number; until: number; timer: number | null } | null>(null)
  const demoTracks = useMemo(() => createJamewiDemoTracks(), [])

  const isDemo = state.prefs.demoMode && !snapshot?.currentTrack
  const activeDemo = demoTracks[demoIndex % demoTracks.length]

  useEffect(() => {
    let active = true
    const unsubState = api.onState(setState)
    const unsubSnap = api.onSnapshot((next) => {
      setSnapshot((curr) => mergeMiniPlayerSnapshots(curr, next))
    })
    const unsubLyrics = api.onLyricsSnapshot(setLyricsSnapshot)

    void api.getState().then((next) => { if (active) setState(next) })
    void api.getSnapshot().then((next) => { if (active && next) setSnapshot(next) })
    void api.getLyricsSnapshot().then((next) => { if (active && next) setLyricsSnapshot(next) })
    api.ready()

    const media = matchMedia('(prefers-reduced-motion: reduce)')
    const syncMotion = () => setReduced(media.matches)
    media.addEventListener('change', syncMotion)

    return () => {
      active = false
      if (browseResetTimerRef.current !== null) {
        window.clearTimeout(browseResetTimerRef.current)
        browseResetTimerRef.current = null
      }
      if (lyricsToggleHoldRef.current?.timer) {
        window.clearTimeout(lyricsToggleHoldRef.current.timer)
        lyricsToggleHoldRef.current = null
      }
      unsubState()
      unsubSnap()
      unsubLyrics()
      media.removeEventListener('change', syncMotion)
      api.setInteractive(false)
    }
  }, [api])

  // Circle pop-in -> pill expansion beat (145ms from JAMeWi motion.rs)
  const hasMedia = Boolean(snapshot?.currentTrack) || isDemo
  useEffect(() => {
    if (!hasMedia) {
      setPillOpened(false)
      return
    }
    if (reduced) {
      setPillOpened(true)
      return
    }
    const timer = window.setTimeout(() => setPillOpened(true), JAMEWI_TIMING.pillExpandDelayMs)
    return () => window.clearTimeout(timer)
  }, [hasMedia, reduced])

  // Smooth content fade on track change (85ms out, 145ms in)
  const trackKey = isDemo ? activeDemo.id : (snapshot?.currentTrack?.path ?? null)
  useEffect(() => {
    if (prevTrackKeyRef.current !== null && prevTrackKeyRef.current !== trackKey && !reduced) {
      setFading(true)
      const timer = window.setTimeout(() => setFading(false), JAMEWI_TIMING.contentFadeOutMs)
      prevTrackKeyRef.current = trackKey
      setBrowseRowOffset(null)
      return () => window.clearTimeout(timer)
    }
    prevTrackKeyRef.current = trackKey
  }, [reduced, trackKey])

  // Demo clock progression
  useEffect(() => {
    if (!isDemo || !demoPlaying) return
    let last = performance.now()
    const id = window.setInterval(() => {
      const now = performance.now()
      const dt = (now - last) / 1000
      last = now
      setDemoTimeS((prev) => {
        const next = prev + dt
        return next >= activeDemo.durationSeconds ? 0 : next
      })
    }, 50)
    return () => window.clearInterval(id)
  }, [activeDemo.durationSeconds, demoPlaying, isDemo])

  // Live animation clock for karaoke sweep/rise when playing (capped ~33fps to avoid 60-240Hz React re-renders)
  const isPlaying = isDemo ? demoPlaying : snapshot?.playbackState === 'playing'
  useEffect(() => {
    if (!isPlaying || !hasMedia || (state.minimized && !hovered)) return
    let frameId = 0
    let lastTickMs = 0
    const JAMEWI_CLOCK_INTERVAL_MS = 30
    const tick = (timestamp: number) => {
      if (lastTickMs === 0 || timestamp - lastTickMs >= JAMEWI_CLOCK_INTERVAL_MS) {
        lastTickMs = timestamp
        setClockMs(Date.now())
      }
      frameId = window.requestAnimationFrame(tick)
    }
    frameId = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(frameId)
  }, [hasMedia, hovered, isPlaying, state.minimized])

  // Compute live playback position in seconds and microseconds
  const durationS = isDemo ? activeDemo.durationSeconds : (snapshot?.duration ?? 0)
  const livePositionS = useMemo(() => {
    if (seekingTime !== null) return seekingTime
    if (isDemo) return demoTimeS
    const base = lyricsSnapshot?.currentTrack?.path === snapshot?.currentTrack?.path && lyricsSnapshot
      ? lyricsSnapshot.currentTime + (isPlaying ? Math.max(0, (clockMs - lyricsSnapshot.capturedAt) / 1000) : 0) - (lyricsSnapshot.effectiveDelayMs / 1000)
      : (snapshot?.currentTime ?? 0)
    if (!Number.isFinite(base)) return 0
    return durationS > 0 ? Math.max(0, Math.min(durationS, base)) : Math.max(0, base)
  }, [clockMs, demoTimeS, durationS, isDemo, isPlaying, lyricsSnapshot, seekingTime, snapshot])
  const posUs = Math.round(livePositionS * 1_000_000)

  // Build JAMeWi timeline from active lyrics or offline demo sample
  const timeline = useMemo(() => {
    if (!state.prefs.showLyrics) return null
    if (isDemo) {
      return buildJamewiTimeline(activeDemo.syncedLines, {
        durationSeconds: activeDemo.durationSeconds,
        plainLyrics: activeDemo.plainLyrics
      })
    }
    if (!lyricsSnapshot || lyricsSnapshot.currentTrack?.path !== snapshot?.currentTrack?.path) {
      return null
    }
    if (lyricsSnapshot.lyricsResult?.status !== 'hit') return null
    return buildJamewiTimeline(lyricsSnapshot.lyricsResult.lyrics.syncedLines, {
      durationSeconds: lyricsSnapshot.duration,
      plainLyrics: lyricsSnapshot.lyricsResult.lyrics.plainLyrics
    })
  }, [activeDemo, isDemo, lyricsSnapshot, snapshot?.currentTrack?.path, state.prefs.showLyrics])

  const activeRowIndex = timeline && timeline.rows.length > 0 ? getJamewiRowAt(timeline, posUs) : -1
  const displayedRowIndex = browseRowOffset !== null && timeline && timeline.rows.length > 0
    ? Math.max(0, Math.min(timeline.rows.length - 1, browseRowOffset))
    : activeRowIndex

  const expanded = !state.minimized && hovered || (state.minimized && expandedByLipHover)
  const minimizedLip = state.minimized && !expandedByLipHover
  const hasLyricsSection = Boolean(state.prefs.showLyrics && timeline && (timeline.rows.length > 0 || timeline.plainText))
  const trackTitle = isDemo ? activeDemo.title : (snapshot?.currentTrack?.title || 'Nothing playing')
  const trackArtist = isDemo ? activeDemo.artist : (snapshot?.currentTrack?.artist || 'Play a track in Astra')
  const artwork = isDemo ? null : snapshot?.currentTrack?.artworkData
  const accent = snapshot?.visualizerLineColor || '#38bdf8'

  // Reset manual reel browse when returning to compact pill
  useEffect(() => {
    if (!expanded) {
      setBrowseRowOffset(null)
      if (browseResetTimerRef.current !== null) {
        window.clearTimeout(browseResetTimerRef.current)
        browseResetTimerRef.current = null
      }
    }
  }, [expanded])

  // Ensure hidden overlay never leaves the transparent window capturing clicks
  useEffect(() => {
    if (!hasMedia && !minimizedLip) {
      setHovered(false)
      setExpandedByLipHover(false)
      api.setInteractive(false)
    }
  }, [api, hasMedia, minimizedLip])

  const clearLyricsToggleHold = useCallback(() => {
    if (lyricsToggleHoldRef.current?.timer) {
      window.clearTimeout(lyricsToggleHoldRef.current.timer)
    }
    lyricsToggleHoldRef.current = null
  }, [])

  // If toggling LYRICS off shrinks the card beneath the cursor, keep it open until the pointer moves away
  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      const hold = lyricsToggleHoldRef.current
      if (!hold) return
      const zone = hoverZoneRef.current
      if (zone) {
        const r = zone.getBoundingClientRect()
        if (event.clientX >= r.left && event.clientX <= r.right && event.clientY >= r.top && event.clientY <= r.bottom) {
          clearLyricsToggleHold()
          api.setInteractive(true)
          return
        }
      }
      if (Math.hypot(event.clientX - hold.x, event.clientY - hold.y) > 16) {
        clearLyricsToggleHold()
        setHovered(false)
        if (expandedByLipHover) {
          setExpandedByLipHover(false)
          api.setMinimized(false)
        }
        api.setInteractive(false)
      }
    }
    window.addEventListener('pointermove', onMove)
    return () => window.removeEventListener('pointermove', onMove)
  }, [api, clearLyricsToggleHold, expandedByLipHover])

  const handleEnter = useCallback(() => {
    if (!hasMedia && !minimizedLip) return
    clearLyricsToggleHold()
    api.setInteractive(true)
    setHovered(true)
    if (state.minimized && Date.now() >= suppressLipExpandUntilRef.current) {
      setExpandedByLipHover(true)
    }
  }, [api, clearLyricsToggleHold, hasMedia, minimizedLip, state.minimized])

  const handleLeave = useCallback(() => {
    suppressLipExpandUntilRef.current = 0
    const hold = lyricsToggleHoldRef.current
    if (hold && Date.now() < hold.until) {
      api.setInteractive(false)
      return
    }
    clearLyricsToggleHold()
    setHovered(false)
    if (expandedByLipHover) {
      setExpandedByLipHover(false)
      api.setMinimized(false)
    }
    api.setInteractive(false)
  }, [api, clearLyricsToggleHold, expandedByLipHover])

  const timelineRef = useRef(timeline)
  timelineRef.current = timeline
  const activeRowIndexRef = useRef(activeRowIndex)
  activeRowIndexRef.current = activeRowIndex

  // Attach native non-passive wheel listener so preventDefault never emits Chromium passive-listener errors
  useEffect(() => {
    if (!reelEl) return
    const onWheel = (event: globalThis.WheelEvent) => {
      const currentTimeline = timelineRef.current
      if (!currentTimeline || currentTimeline.rows.length === 0) return
      event.preventDefault()
      const direction = event.deltaY > 0 ? 1 : -1
      const activeIdx = activeRowIndexRef.current
      setBrowseRowOffset((prev) => {
        const base = prev !== null ? prev : Math.max(0, activeIdx)
        const next = Math.max(0, Math.min(currentTimeline.rows.length - 1, base + direction))
        if (next === activeIdx) return null
        return next
      })
      if (browseResetTimerRef.current !== null) {
        window.clearTimeout(browseResetTimerRef.current)
      }
      browseResetTimerRef.current = window.setTimeout(() => {
        setBrowseRowOffset(null)
      }, 5000)
    }
    reelEl.addEventListener('wheel', onWheel, { passive: false })
    return () => reelEl.removeEventListener('wheel', onWheel)
  }, [reelEl])

  const handleSeek = useCallback((targetS: number) => {
    if (isDemo) {
      setDemoTimeS(Math.max(0, Math.min(activeDemo.durationSeconds, targetS)))
      return
    }
    api.sendCommand({ type: 'seek', time: targetS })
  }, [activeDemo.durationSeconds, api, isDemo])

  const handlePrev = useCallback(() => {
    if (isDemo) {
      const nextIdx = (demoIndex - 1 + demoTracks.length) % demoTracks.length
      setDemoIndex(nextIdx)
      setDemoTimeS(demoTracks[nextIdx].initialPositionSeconds)
      return
    }
    api.sendCommand({ type: 'playPrevious' })
  }, [api, demoIndex, demoTracks, isDemo])

  const handleNext = useCallback(() => {
    if (isDemo) {
      const nextIdx = (demoIndex + 1) % demoTracks.length
      setDemoIndex(nextIdx)
      setDemoTimeS(demoTracks[nextIdx].initialPositionSeconds)
      return
    }
    api.sendCommand({ type: 'playNext' })
  }, [api, demoIndex, demoTracks, isDemo])

  const handleTogglePlay = useCallback(() => {
    if (isDemo) {
      setDemoPlaying((prev) => !prev)
      return
    }
    api.sendCommand({ type: 'togglePlay' })
  }, [api, isDemo])

  // Compact pill line text (strictly keeps lyrics when available)
  const activeCueText = useMemo(() => {
    if (!timeline || timeline.rows.length === 0 || activeRowIndex < 0) return null
    const row = timeline.rows[activeRowIndex]
    if (row.kind === 'pause') {
      const dots = getJamewiPauseDotStates(row.fromUs, row.toUs, posUs)
      return { kind: 'pause' as const, dots }
    }
    const cue = timeline.cues[row.cueIndex]
    return cue ? { kind: 'cue' as const, cue } : null
  }, [activeRowIndex, posUs, timeline])

  const progressPct = durationS > 0 ? Math.max(0, Math.min(100, (livePositionS / durationS) * 100)) : 0
  const pillWidth = useMemo(() => {
    const labelLen = activeCueText?.kind === 'cue' ? activeCueText.cue.text.length : trackTitle.length
    return Math.max(JAMEWI_GEOMETRY.minPillWidth, Math.min(JAMEWI_GEOMETRY.maxPillWidth, 128 + labelLen * 6.8))
  }, [activeCueText, trackTitle.length])

  const shellStyle: CSSProperties & { '--jamewi-accent': string; '--jamewi-opacity': string } = {
    '--jamewi-accent': accent,
    '--jamewi-opacity': String(state.prefs.opacity ?? 0.88),
    ...(minimizedLip
      ? {}
      : expanded
        ? { height: `${hasLyricsSection ? JAMEWI_GEOMETRY.expandedLyricsHeight : JAMEWI_GEOMETRY.expandedHeight}px` }
        : pillOpened
          ? { width: `${Math.round(pillWidth)}px` }
          : {})
  }

  const shellClasses = [
    'jamewi-shell',
    !hasMedia && !minimizedLip ? 'is-hidden' : '',
    minimizedLip ? 'is-minimized' : expanded ? 'is-expanded' : pillOpened ? 'is-pill' : 'is-circle',
    reduced ? 'reduce-motion' : ''
  ].filter(Boolean).join(' ')

  const hoverZoneClasses = [
    'jamewi-hover-zone',
    !hasMedia && !minimizedLip ? 'is-hidden' : '',
    minimizedLip ? 'is-minimized' : expandedByLipHover ? 'is-lip-expanded' : ''
  ].filter(Boolean).join(' ')

  const artNode = (variant: 'pill' | 'expanded') => (
    <div className={`jamewi-art jamewi-art-${variant}`}>
      {artwork && badArtwork !== artwork ? (
        <img src={artwork} alt="" onError={() => setBadArtwork(artwork)} />
      ) : (
        <Icon name="music" />
      )}
    </div>
  )

  return (
    <div className="jamewi-stage">
      <div
        ref={hoverZoneRef}
        className={hoverZoneClasses}
        onPointerEnter={handleEnter}
        onPointerLeave={handleLeave}
      >
        <div
          className={shellClasses}
          style={shellStyle}
          aria-label="JAMeWi Dynamic Island"
        >
        {minimizedLip ? (
          <div
            className="jamewi-lip-indicator"
            title="Hover to expand JAMeWi Dynamic Island"
            onClick={() => api.setMinimized(false)}
          >
            <span className="jamewi-lip-bar" />
          </div>
        ) : !expanded ? (
          <div className="jamewi-pill-row">
            {artNode('pill')}
            {pillOpened && (
              <div className={`jamewi-pill-content ${fading ? 'is-fading' : ''}`}>
                <div className="jamewi-pill-line">
                  {activeCueText?.kind === 'pause' ? (
                    <span className="jamewi-pause-dots" aria-label="Instrumental pause">
                      {activeCueText.dots.map((fill, idx) => (
                        <span
                          key={idx}
                          className="jamewi-pause-dot"
                          style={{
                            opacity: 0.25 + fill * 0.75,
                            transform: `scale(${0.85 + fill * 0.28})`,
                            background: fill > 0.1 ? '#ffffff' : undefined
                          }}
                        />
                      ))}
                    </span>
                  ) : activeCueText?.kind === 'cue' ? (
                    renderCueText(activeCueText.cue, posUs, !reduced, true)
                  ) : (
                    trackTitle
                  )}
                </div>
                <div className="jamewi-pill-meta">
                  <div className="jamewi-silk-track">
                    <div className="jamewi-silk-fill" style={{ width: `${progressPct}%` }} />
                  </div>
                  <span className="jamewi-timer">{formatTimer(livePositionS)}</span>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="jamewi-expanded">
            <div className="jamewi-header">
              {artNode('expanded')}
              <div className="jamewi-title-wrap">
                <div className="jamewi-title">{trackTitle}</div>
                <div className="jamewi-artist">{trackArtist}</div>
              </div>
              <div className="jamewi-header-actions">
                {!isDemo && state.prefs.showLyrics && (
                  <button
                    type="button"
                    className="jamewi-icon-btn"
                    title="Refresh lyrics"
                    aria-label="Refresh lyrics"
                    onClick={() => api.sendLyricsCommand({ type: 'refresh' })}
                  >
                    <Icon name="refresh" />
                  </button>
                )}
                <button
                  type="button"
                  className="jamewi-icon-btn"
                  title="Open Astra"
                  aria-label="Open Astra"
                  onClick={() => api.openAstra()}
                >
                  <Icon name="open" />
                </button>
                <button
                  type="button"
                  className="jamewi-icon-btn"
                  title="Minimize to top edge"
                  aria-label="Minimize to top edge"
                  onClick={() => {
                    suppressLipExpandUntilRef.current = Date.now() + 600
                    setExpandedByLipHover(false)
                    setHovered(false)
                    api.setInteractive(false)
                    api.setMinimized(true)
                  }}
                >
                  <Icon name="minimize" />
                </button>
              </div>
            </div>

            {hasLyricsSection && timeline && (
              timeline.rows.length > 0 ? (
                <div
                  ref={setReelEl}
                  className="jamewi-reel"
                  title="Scroll to browse lyrics, click a verse to seek"
                >
                  <div
                    className="jamewi-reel-track"
                    style={{
                      transform: `translateY(${(1 - Math.max(0, displayedRowIndex)) * JAMEWI_GEOMETRY.reelRowPitch}px)`
                    }}
                  >
                    {timeline.rows.map((row, idx) => {
                      const isActive = idx === activeRowIndex
                      const isCenter = idx === displayedRowIndex
                      const distance = Math.abs(idx - displayedRowIndex)
                      if (row.kind === 'pause') {
                        const dots = getJamewiPauseDotStates(row.fromUs, row.toUs, posUs)
                        return (
                          <div
                            key={`pause-${idx}`}
                            className={`jamewi-reel-row ${isActive ? 'is-active' : ''}`}
                            style={{ opacity: distance > 2 ? 0.12 : isCenter ? 1 : 0.45 }}
                          >
                            <span className="jamewi-pause-dots">
                              {dots.map((fill, dotIdx) => (
                                <span
                                  key={dotIdx}
                                  className="jamewi-pause-dot"
                                  style={{
                                    opacity: 0.25 + fill * 0.75,
                                    transform: `scale(${0.85 + fill * 0.3})`,
                                    background: fill > 0.1 ? '#fff' : undefined
                                  }}
                                />
                              ))}
                            </span>
                          </div>
                        )
                      }
                      const cue = timeline.cues[row.cueIndex]
                      const charLen = cue.text.length
                      const fontSize = isCenter
                        ? Math.max(JAMEWI_GEOMETRY.reelMinFontPx, Math.min(JAMEWI_GEOMETRY.reelMaxFontPx, 20 - Math.max(0, charLen - 28) * 0.22))
                        : 13
                      return (
                        <button
                          key={`cue-${cue.index}`}
                          type="button"
                          className={`jamewi-reel-row ${isActive ? 'is-active' : ''}`}
                          style={{
                            opacity: distance > 2 ? 0.1 : isCenter ? 1 : 0.56,
                            fontSize: `${fontSize.toFixed(1)}px`
                          }}
                          onClick={() => {
                            if (browseResetTimerRef.current !== null) {
                              window.clearTimeout(browseResetTimerRef.current)
                              browseResetTimerRef.current = null
                            }
                            setBrowseRowOffset(null)
                            handleSeek(cue.startUs / 1_000_000)
                          }}
                        >
                          <span className="jamewi-reel-text">
                            {renderCueText(cue, posUs, !reduced, isActive)}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                </div>
              ) : (
                <div className="jamewi-plain-scroll" title="Scroll to read plain lyrics">
                  {timeline.plainText}
                </div>
              )
            )}

            <div className="jamewi-progress-row">
              <span className="jamewi-timer">{formatTimer(livePositionS)}</span>
              <input
                type="range"
                className="jamewi-seek-input"
                aria-label="Seek track"
                min={0}
                max={Math.max(1, durationS)}
                step={0.1}
                value={livePositionS}
                style={{ '--jamewi-fill': `${progressPct}%` } as CSSProperties}
                disabled={durationS <= 0}
                onChange={(e) => {
                  const val = Number(e.target.value)
                  setSeekingTime(val)
                  handleSeek(val)
                }}
                onPointerUp={() => setSeekingTime(null)}
                onBlur={() => setSeekingTime(null)}
              />
              <span className="jamewi-timer">{formatTimer(durationS)}</span>
            </div>

            <div className="jamewi-controls">
              <button
                type="button"
                className="jamewi-ctrl-btn"
                aria-label="Previous track"
                title="Previous"
                disabled={!hasMedia}
                onClick={handlePrev}
              >
                <Icon name="prev" />
              </button>
              <button
                type="button"
                className="jamewi-ctrl-btn is-primary"
                aria-label={isPlaying ? 'Pause' : 'Play'}
                title={isPlaying ? 'Pause' : 'Play'}
                disabled={!hasMedia}
                onClick={handleTogglePlay}
              >
                <Icon name={isPlaying ? 'pause' : 'play'} />
              </button>
              <button
                type="button"
                className="jamewi-ctrl-btn"
                aria-label="Next track"
                title="Next"
                disabled={!hasMedia}
                onClick={handleNext}
              >
                <Icon name="next" />
              </button>
              {hasMedia && (
                <button
                  type="button"
                  className={`jamewi-badge-btn ${state.prefs.showLyrics ? 'is-active' : ''}`}
                  aria-pressed={state.prefs.showLyrics}
                  title={state.prefs.showLyrics ? 'Hide lyrics in Dynamic Island' : 'Show lyrics in Dynamic Island'}
                  onClick={(e) => {
                    const nextShow = !state.prefs.showLyrics
                    if (!nextShow) {
                      clearLyricsToggleHold()
                      const timer = window.setTimeout(() => {
                        lyricsToggleHoldRef.current = null
                        const zone = hoverZoneRef.current
                        if (zone) {
                          const r = zone.getBoundingClientRect()
                          if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) {
                            return
                          }
                        }
                        setHovered(false)
                        if (expandedByLipHover) {
                          setExpandedByLipHover(false)
                          api.setMinimized(false)
                        }
                        api.setInteractive(false)
                      }, 2000)
                      lyricsToggleHoldRef.current = { x: e.clientX, y: e.clientY, until: Date.now() + 550, timer }
                    } else {
                      clearLyricsToggleHold()
                    }
                    void api.setPrefs({ showLyrics: nextShow })
                  }}
                >
                  LYRICS
                </button>
              )}
            </div>
          </div>
        )}
        </div>
      </div>
    </div>
  )
}
