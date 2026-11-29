import {
  type CSSProperties,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import { usePlayerStore } from '../../stores/playerStore'
import { useLyricsStore } from '../../stores/lyricsStore'
import { useLyricsDisplaySettingsStore } from '../../stores/lyricsDisplaySettingsStore'
import { useAudioSettingsStore } from '../../stores/audioSettingsStore'
import { usePlaybackClock } from '../../hooks/usePlaybackClock'
import type { LyricsFurigana, LyricsWord } from '../../../types/lyrics'
import {
  DEFAULT_LYRICS_BODY_COPY,
  getActiveLyricsResult,
  getCompensatedLyricsTime,
  getLyricsLineSeekTimeSeconds,
  getLyricsWordDisplayState,
  getLyricsWordsForDisplay,
  getPreferredLyricsTranslation,
  getSyncedLyricsDisplayLines,
  getSyncedLyricsGapProgress,
  resolveLyricsBodyState,
  resolveLyricsWordTiming,
  resolveSyncedLyricsTiming,
  type SyncedLyricsDisplayLine
} from '../../utils/lyricsPresentation'
import { extractPronunciationText } from './SoronaLyricsView'

export type SoronaLyricsStreamVariant = 'pane' | 'fullscreen'

interface SoronaLyricsStreamProps {
  variant?: SoronaLyricsStreamVariant
  className?: string
}

const SCROLL_ANCHOR_RATIO = 0.46
const MAX_SCROLL_DURATION_MS = 1500
const MIN_SCROLL_DURATION_MS = 360

function cubicBezier(x1: number, y1: number, x2: number, y2: number): (value: number) => number {
  const cx = 3 * x1
  const bx = 3 * (x2 - x1) - cx
  const ax = 1 - cx - bx
  const cy = 3 * y1
  const by = 3 * (y2 - y1) - cy
  const ay = 1 - cy - by

  const sampleX = (time: number) => ((ax * time + bx) * time + cx) * time
  const sampleY = (time: number) => ((ay * time + by) * time + cy) * time
  const sampleDerivativeX = (time: number) => (3 * ax * time + 2 * bx) * time + cx

  return (value: number) => {
    if (value <= 0) return 0
    if (value >= 1) return 1
    let time = value
    for (let iteration = 0; iteration < 6; iteration += 1) {
      const currentX = sampleX(time) - value
      if (Math.abs(currentX) < 0.0005) return sampleY(time)
      const derivative = sampleDerivativeX(time)
      if (Math.abs(derivative) < 0.0001) break
      time -= currentX / derivative
    }

    let low = 0
    let high = 1
    time = value
    for (let iteration = 0; iteration < 8; iteration += 1) {
      const currentX = sampleX(time)
      if (Math.abs(currentX - value) < 0.0005) break
      if (currentX < value) low = time
      else high = time
      time = (low + high) / 2
    }
    return sampleY(time)
  }
}

const scrollEase = cubicBezier(0.86, 0, 0.2, 1)

function scrollDurationForDistance(distance: number): number {
  const normalizedDistance = Math.max(1, Math.abs(distance))
  const duration = 750
    + Math.log(normalizedDistance + 2) * 80
    + (normalizedDistance + 1) * 20
  return Math.max(MIN_SCROLL_DURATION_MS, Math.min(MAX_SCROLL_DURATION_MS, duration))
}

function renderTextWithFurigana(
  text: string,
  furigana: LyricsFurigana[] | undefined,
  enabled: boolean
): ReactNode {
  if (!enabled || !furigana || furigana.length === 0) return text

  const parts: ReactNode[] = []
  let cursor = 0
  const sorted = [...furigana].sort((left, right) => left.start - right.start)

  sorted.forEach((entry, index) => {
    if (entry.start < cursor || entry.end > text.length) return
    if (entry.start > cursor) parts.push(text.slice(cursor, entry.start))
    parts.push(
      <ruby key={`sorona-ruby-${entry.start}-${entry.end}-${index}`}>
        {text.slice(entry.start, entry.end)}
        <rt className="sorona-ruby-reading">{entry.reading}</rt>
      </ruby>
    )
    cursor = entry.end
  })

  if (cursor < text.length) parts.push(text.slice(cursor))
  return parts.length > 0 ? parts : text
}

function getWordDurationMs(
  words: LyricsWord[],
  wordIndex: number,
  lineEndMs: number
): number {
  const startMs = words[wordIndex]?.timestampMs ?? 0
  const nextStartMs = words[wordIndex + 1]?.timestampMs ?? lineEndMs
  const duration = nextStartMs - startMs
  if (!Number.isFinite(duration) || duration <= 0) return 320
  return Math.max(80, Math.min(6000, duration))
}

function renderGapLine(
  displayLine: Extract<SyncedLyricsDisplayLine, { kind: 'gap' }>,
  currentTimeSeconds: number
): ReactNode {
  const progress = getSyncedLyricsGapProgress(displayLine, currentTimeSeconds)
  if (progress === null) return null
  return (
    <span className="sorona-gap" aria-hidden="true">
      <span className="sorona-gap-track">
        <span
          className="sorona-gap-fill"
          style={{ transform: `scaleX(${Math.max(0, Math.min(1, progress))})` }}
        />
      </span>
    </span>
  )
}

function SoronaLyricLine({
  displayLine,
  displayIndex,
  focusLineIndex,
  currentTimeSeconds,
  durationSeconds,
  effectiveDelayMs,
  onSeek,
  setLineRef
}: {
  displayLine: SyncedLyricsDisplayLine
  displayIndex: number
  focusLineIndex: number
  currentTimeSeconds: number
  durationSeconds: number
  effectiveDelayMs: number
  onSeek: (seconds: number) => void
  setLineRef: (index: number) => (node: HTMLParagraphElement | null) => void
}): ReactNode {
  const settings = useLyricsDisplaySettingsStore((state) => state.settings)
  const isGap = displayLine.kind === 'gap'
  const isActive = !isGap && displayIndex === focusLineIndex
  const distance = displayIndex - focusLineIndex
  const isPast = focusLineIndex >= 0 && displayIndex < focusLineIndex
  const stateClass = isActive
    ? 'is-active'
    : isPast
      ? 'is-past'
      : Math.abs(distance) <= 1
        ? 'is-near'
        : Math.abs(distance) === 2
          ? 'is-far'
          : 'is-distant'

  const line = displayLine.kind === 'lyric' ? displayLine.line : null
  const words = line ? getLyricsWordsForDisplay(line, settings.wordTimingEnabled) : []
  const wordTiming = line && isActive && words.length > 0
    ? resolveLyricsWordTiming(words, currentTimeSeconds)
    : null
  const translation = line && settings.translationsEnabled
    ? getPreferredLyricsTranslation(line, settings.translationLanguagePriority)
    : null
  const pronunciation = line && settings.pronunciationLeadEnabled
    ? extractPronunciationText(line, settings.romanizationEnabled)
    : null
  const lineEndMs = line
    ? (durationSeconds > 0
      ? Math.min(durationSeconds * 1000, displayLine.timestampMs + 3200)
      : displayLine.timestampMs + 3200)
    : 0
  const seekTime = displayLine.kind === 'lyric'
    ? getLyricsLineSeekTimeSeconds(displayLine.timestampMs, durationSeconds, effectiveDelayMs)
    : null

  const handleSeek = () => {
    if (seekTime === null) return
    onSeek(seekTime)
  }

  if (isGap) {
    return (
      <p
        ref={setLineRef(displayIndex)}
        className={`sorona-line sorona-line-gap ${stateClass}`}
        aria-hidden="true"
      >
        {renderGapLine(displayLine, currentTimeSeconds)}
      </p>
    )
  }

  return (
    <p
      ref={setLineRef(displayIndex)}
      className={[
        'sorona-line',
        stateClass,
        words.length > 0 ? 'has-words' : 'has-plain-line',
        translation ? 'has-translation' : '',
        pronunciation ? 'has-pronunciation' : ''
      ].join(' ').trim()}
      onClick={handleSeek}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          handleSeek()
        }
      }}
      role={seekTime !== null ? 'button' : undefined}
      tabIndex={seekTime !== null ? 0 : -1}
      aria-label={seekTime !== null ? `Seek to ${line?.text ?? ''}` : undefined}
    >
      {pronunciation && (
        <span className="sorona-line-pronunciation">{pronunciation}</span>
      )}

      {words.length > 0 ? (
        <span className="sorona-line-stack">
          <span className="sorona-line-base">
            {words.map((word, index) => {
              const baseWordState = getLyricsWordDisplayState(index, wordTiming)
              return (
                <span
                  key={`base-${index}-${word.timestampMs}`}
                  className="sorona-word"
                  data-word-state={baseWordState}
                >
                  <span className="sorona-word-glyph">
                    {renderTextWithFurigana(word.text, word.furigana, settings.furiganaEnabled)}
                  </span>
                </span>
              )
            })}
          </span>
          <span className="sorona-line-highlight" aria-hidden="true">
            {words.map((word, index) => {
              const wordState = getLyricsWordDisplayState(index, wordTiming)
              const wordDuration = getWordDurationMs(words, index, lineEndMs)
              return (
                <span
                  key={`highlight-${index}-${word.timestampMs}`}
                  className={[
                    'sorona-word',
                    'sorona-word-highlight',
                    wordDuration >= 900 ? 'is-sustained' : ''
                  ].join(' ').trim()}
                  data-word-state={wordState}
                  style={{
                    '--sorona-word-duration': `${wordDuration}ms`
                  } as CSSProperties}
                >
                  <span className="sorona-word-glyph">
                    {renderTextWithFurigana(word.text, word.furigana, settings.furiganaEnabled)}
                  </span>
                </span>
              )
            })}
          </span>
        </span>
      ) : (
        <span className="sorona-line-text">
          {renderTextWithFurigana(line?.text ?? '', line?.furigana, settings.furiganaEnabled)}
        </span>
      )}

      {translation && (
        <span className="sorona-line-translation">{translation.text}</span>
      )}
    </p>
  )
}

export default function SoronaLyricsStream({
  variant = 'pane',
  className = ''
}: SoronaLyricsStreamProps) {
  const currentTrack = usePlayerStore((state) => state.currentTrack)
  const duration = usePlayerStore((state) => state.duration)
  const seek = usePlayerStore((state) => state.seek)
  const effectiveDelayMs = useAudioSettingsStore((state) => state.effectiveDelayMs)
  const lyricsTrackPath = useLyricsStore((state) => state.currentTrackPath)
  const lyricsResult = useLyricsStore((state) => state.currentResult)
  const lyricsIsLoading = useLyricsStore((state) => state.isLoading)
  const lyricsStoreError = useLyricsStore((state) => state.errorMessage)
  const [followPaused, setFollowPaused] = useState(false)
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const lineRefs = useRef<Map<number, HTMLParagraphElement>>(new Map())
  const scrollAnimationRef = useRef<number | null>(null)
  const programmaticScrollRef = useRef(false)
  const previousFocusRef = useRef(-1)
  const currentTime = usePlaybackClock(0.04)

  const activeLyricsResult = useMemo(
    () => getActiveLyricsResult(currentTrack?.path ?? null, lyricsTrackPath, lyricsResult),
    [currentTrack?.path, lyricsResult, lyricsTrackPath]
  )

  const bodyState = useMemo(() => resolveLyricsBodyState({
    currentTrack,
    activeLyricsResult,
    isLoading: lyricsIsLoading,
    errorMessage: lyricsStoreError,
    copy: DEFAULT_LYRICS_BODY_COPY
  }), [activeLyricsResult, currentTrack, lyricsIsLoading, lyricsStoreError])

  const syncedLines = bodyState.kind === 'hit_synced' ? bodyState.syncedLines : []
  const compensatedTime = useMemo(
    () => getCompensatedLyricsTime(currentTime, duration, effectiveDelayMs),
    [currentTime, duration, effectiveDelayMs]
  )
  const displayLines = useMemo(
    () => getSyncedLyricsDisplayLines(syncedLines, { durationSeconds: duration }),
    [duration, syncedLines]
  )
  const timing = useMemo(
    () => resolveSyncedLyricsTiming(syncedLines, compensatedTime, { durationSeconds: duration }),
    [compensatedTime, duration, syncedLines]
  )
  const focusLineIndex = timing.focusLineIndex
  const hasSyncedLyrics = displayLines.some((line) => line.kind === 'lyric')
  const currentTrackPath = currentTrack?.path ?? null

  const cancelScrollAnimation = useCallback(() => {
    if (scrollAnimationRef.current !== null) {
      window.cancelAnimationFrame(scrollAnimationRef.current)
      scrollAnimationRef.current = null
    }
    programmaticScrollRef.current = false
  }, [])

  const animateScrollTo = useCallback((container: HTMLDivElement, targetTop: number, distance: number) => {
    cancelScrollAnimation()
    const startTop = container.scrollTop
    const delta = targetTop - startTop
    if (Math.abs(delta) < 1) return

    const startTime = performance.now()
    const duration = scrollDurationForDistance(distance)
    programmaticScrollRef.current = true

    const step = (now: number) => {
      const progress = Math.min(1, (now - startTime) / duration)
      container.scrollTop = startTop + delta * scrollEase(progress)
      if (progress >= 1) {
        scrollAnimationRef.current = null
        programmaticScrollRef.current = false
        return
      }
      scrollAnimationRef.current = window.requestAnimationFrame(step)
    }

    scrollAnimationRef.current = window.requestAnimationFrame(step)
  }, [cancelScrollAnimation])

  const scrollToLine = useCallback((lineIndex: number, behavior: 'auto' | 'smooth') => {
    const container = viewportRef.current
    const node = lineRefs.current.get(lineIndex)
    if (!container || !node) return

    const containerRect = container.getBoundingClientRect()
    const nodeRect = node.getBoundingClientRect()
    const anchoredTop = container.scrollTop
      + (nodeRect.top - containerRect.top)
      - (container.clientHeight * SCROLL_ANCHOR_RATIO)
      + (node.clientHeight / 2)
    const maxTop = Math.max(0, container.scrollHeight - container.clientHeight)
    const targetTop = Math.max(0, Math.min(anchoredTop, maxTop))

    if (behavior === 'auto') {
      cancelScrollAnimation()
      container.scrollTop = targetTop
      return
    }

    const distance = Math.abs(lineIndex - previousFocusRef.current)
    animateScrollTo(container, targetTop, Math.max(1, distance))
  }, [animateScrollTo, cancelScrollAnimation])

  const setLineRef = useCallback((index: number) => (node: HTMLParagraphElement | null) => {
    if (node) {
      lineRefs.current.set(index, node)
      return
    }
    lineRefs.current.delete(index)
  }, [])

  const handleManualScroll = useCallback(() => {
    if (programmaticScrollRef.current) return
    setFollowPaused(true)
  }, [])

  const handleRecenter = useCallback(() => {
    setFollowPaused(false)
    if (focusLineIndex >= 0) scrollToLine(focusLineIndex, 'smooth')
  }, [focusLineIndex, scrollToLine])

  const handleSeek = useCallback((seconds: number) => {
    setFollowPaused(false)
    void seek(seconds)
  }, [seek])

  useEffect(() => {
    setFollowPaused(false)
    previousFocusRef.current = -1
    if (viewportRef.current) viewportRef.current.scrollTop = 0
  }, [currentTrackPath])

  useEffect(() => {
    if (followPaused || focusLineIndex < 0) return
    const behavior = previousFocusRef.current < 0 ? 'auto' : 'smooth'
    const frame = window.requestAnimationFrame(() => {
      scrollToLine(focusLineIndex, behavior)
      previousFocusRef.current = focusLineIndex
    })
    return () => window.cancelAnimationFrame(frame)
  }, [currentTrackPath, focusLineIndex, followPaused, scrollToLine])

  useEffect(() => () => {
    cancelScrollAnimation()
  }, [cancelScrollAnimation])

  const streamClassName = [
    'sorona-stream',
    `sorona-stream-${variant}`,
    className
  ].join(' ').trim()

  if (bodyState.kind === 'hit_plain') {
    return (
      <div className={streamClassName}>
        <pre className="sorona-stream-plain">{bodyState.plainLyrics}</pre>
      </div>
    )
  }

  if (!hasSyncedLyrics) {
    return (
      <div className={streamClassName}>
        <div className="sorona-stream-empty">
          <span className="sorona-stream-empty-mark" aria-hidden="true">♪</span>
          <span>{'message' in bodyState ? bodyState.message : 'Lyrics ready'}</span>
        </div>
      </div>
    )
  }

  return (
    <div className={streamClassName}>
      <div
        ref={viewportRef}
        className="sorona-stream-viewport"
        onWheel={handleManualScroll}
        onTouchStart={handleManualScroll}
        aria-live="polite"
      >
        <div className="sorona-stream-track">
          {displayLines.map((displayLine) => (
            <SoronaLyricLine
              key={displayLine.key}
              displayLine={displayLine}
              displayIndex={displayLine.displayIndex}
              focusLineIndex={focusLineIndex}
              currentTimeSeconds={compensatedTime}
              durationSeconds={duration}
              effectiveDelayMs={effectiveDelayMs}
              onSeek={handleSeek}
              setLineRef={setLineRef}
            />
          ))}
        </div>
      </div>

      {followPaused && (
        <button
          type="button"
          className="sorona-stream-recenter"
          onClick={handleRecenter}
        >
          Recenter
        </button>
      )}
    </div>
  )
}
