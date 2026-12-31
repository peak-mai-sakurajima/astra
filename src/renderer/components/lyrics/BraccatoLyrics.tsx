import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  createLyricsRenderer,
  injectRomanization,
  injectTranslation
} from '../../vendor/braccato/core/index.js'
import type { LineData, LyricsRenderer } from '../../vendor/braccato/core/index.js'
import { audioEngine } from '../../audio/AudioEngine'
import { useAudioSettingsStore } from '../../stores/audioSettingsStore'
import {
  useLyricsDisplaySettingsStore,
  type LyricsDisplaySettings
} from '../../stores/lyricsDisplaySettingsStore'
import { useLyricsStore } from '../../stores/lyricsStore'
import { usePlayerStore } from '../../stores/playerStore'
import { useSlowedReverbStore } from '../../stores/slowedReverbStore'
import type { LyricsLine } from '../../../types/lyrics'
import type { Lyric } from '@braccato/types'
import {
  buildBraccatoTickOptions,
  isBraccatoViewVisible,
  resolveBraccatoPlaybackRate,
  resolveBraccatoLyricTime,
  resolveBraccatoSeekTime
} from '../../utils/braccatoHost'
import {
  buildSynthesizedTimedRomanization,
  renderableLyrics,
  selectLyricsTranslation,
  toBraccatoLyrics
} from '../../utils/braccatoPresentation'
import {
  extractPronunciationText,
  isLyricsWrittenInLatinNonEnglish
} from '../../utils/lyricsPronunciation'
import { LyricsEffects, type LyricsEffectsSettings } from './lyricsEffects'
import { useLyricsAnimationAppearance } from '../../hooks/useLyricsAnimationAppearance'
import { useLyricsEnrichment } from '../../hooks/useLyricsEnrichment'
import { shouldRunLyricsMotionLoops } from '../../utils/lyricsAnimation'
import {
  DEFAULT_LYRICS_BODY_COPY,
  getActiveLyricsResult,
  resolveLyricsBodyState
} from '../../utils/lyricsPresentation'

function isHdrDisplay(): boolean {
  try {
    return typeof window !== 'undefined' && window.matchMedia('(dynamic-range: high)').matches
  } catch {
    return false
  }
}

const TRANSLATED_SELECTOR = '.blyrics--translated'
const ROMANIZED_SELECTOR = '.blyrics--romanized'
const LINE_MAIN_SELECTOR = '.blyrics-line-main'
const DEPTH_BLUR_MAX_BAND = 5
const DEPTH_BLUR_STYLES = new Set(['fluid', 'focus', 'cinema'])

type LyricsDecorationSettings = Omit<
  LyricsDisplaySettings,
  'animationStyle' | 'animationSpeed' | 'animationIntensity' | 'motionMode'
>

function decorateRenderedLines(
  lines: readonly LineData[],
  cues: LyricsLine[],
  settings: LyricsDecorationSettings,
  isLatinNonEnglish: boolean,
  braccatoLyrics: Lyric[],
  allowTimedRomanization: boolean
): void {
  for (const line of lines) {
    line.lyricElement.querySelector(TRANSLATED_SELECTOR)?.remove()
    const hadRomanized = Boolean(line.lyricElement.querySelector(ROMANIZED_SELECTOR))
    line.lyricElement.querySelector(ROMANIZED_SELECTOR)?.remove()
    line.lyricElement.removeAttribute('data-is-pronounce')
    // Prune any orphaned parts whose elements were inside the removed romanized line
    const prevPartCount = line.parts.length
    line.parts = line.parts.filter((p) => line.lyricElement.contains(p.lyricElement))
    if (hadRomanized && line.parts.length !== prevPartCount && line.isAnimating) {
      line.isAnimating = false
    }
  }

  let cueIndex = 0
  for (let index = 0; index < lines.length; index += 1) {
    const rendered = lines[index]
    const braccatoLine = braccatoLyrics[index]
    const candidateCue = cues[cueIndex]
    const isSyntheticInstrumental = Boolean(braccatoLine?.isInstrumental) && (
      !candidateCue ||
      candidateCue.kind !== 'silence' ||
      braccatoLine.startTimeMs !== candidateCue.timestampMs
    )
    if (isSyntheticInstrumental) continue

    const source = candidateCue
    cueIndex += 1
    if (!source || source.kind === 'silence') continue

    if (settings.translationsEnabled) {
      const translation = selectLyricsTranslation(source, settings.translationLanguagePriority)
      if (translation) {
        injectTranslation(document, rendered.lyricElement, translation.text, translation.lang)
      }
    }

    if (isLatinNonEnglish) {
      rendered.lyricElement.setAttribute('data-is-pronounce', 'true')
      rendered.lyricElement.setAttribute('data-latin-non-english', 'true')
      rendered.lyricElement.removeAttribute('data-pronunciation-lead')
    } else {
      rendered.lyricElement.removeAttribute('data-latin-non-english')
      rendered.lyricElement.removeAttribute('data-is-pronounce')
      rendered.lyricElement.setAttribute(
        'data-pronunciation-lead',
        settings.pronunciationLeadEnabled ? 'true' : 'false'
      )
      if (settings.romanizationEnabled || settings.pronunciationLeadEnabled) {
        const pronunciation = extractPronunciationText(
          source,
          settings.romanizationEnabled || settings.pronunciationLeadEnabled
        )
        if (pronunciation) {
          const sourceParts = allowTimedRomanization && braccatoLine?.parts && braccatoLine.parts.length > 0
            ? braccatoLine.parts
            : undefined

          const timedRomanization = sourceParts
            ? buildSynthesizedTimedRomanization(pronunciation, sourceParts)
            : null
          const prevPartCount = rendered.parts.length
          injectRomanization(
            document,
            rendered.lyricElement,
            rendered,
            pronunciation,
            timedRomanization
          )
          // Mark animating lines stale when timed romanization parts are injected mid-line
          // so the next tick immediately starts WAAPI highlight animations on the new spans.
          if (rendered.isAnimating && rendered.parts.length !== prevPartCount) {
            rendered.isAnimating = false
          }

          const romanized = rendered.lyricElement.querySelector(ROMANIZED_SELECTOR)
          const main = rendered.lyricElement.querySelector(LINE_MAIN_SELECTOR)
          if (romanized && main) {
            if (settings.pronunciationLeadEnabled) {
              if (rendered.lyricElement.firstElementChild !== romanized) {
                rendered.lyricElement.insertBefore(romanized, main)
              }
            } else {
              if (rendered.lyricElement.firstElementChild !== main) {
                rendered.lyricElement.insertBefore(main, romanized)
              }
            }
          }
        }
      }
    }
  }

  // Single O(totalParts) pass across all lines so pause gaps apply regardless of romanization state
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const parts = lines[lineIndex].parts
    for (let partIndex = 0; partIndex < parts.length; partIndex += 1) {
      const part = parts[partIndex]
      const nextPart = parts[partIndex + 1]
      const gapMs = nextPart && part.duration > 0
        ? (nextPart.time - part.time - part.duration) * 1000
        : 0
      const gapEm = gapMs > 80
        ? Math.min(0.72, ((gapMs - 80) / 1200) * 0.72)
        : 0
      if (gapEm > 0) {
        const spacing = `${gapEm.toFixed(3)}em`
        part.lyricElement.style.setProperty('--lyrics-word-pause-gap', spacing)
        part.highlightElement.style.setProperty('--lyrics-word-pause-gap', spacing)
      } else {
        part.lyricElement.style.removeProperty('--lyrics-word-pause-gap')
        part.highlightElement.style.removeProperty('--lyrics-word-pause-gap')
      }
    }
  }
}

interface DepthBlurState {
  firstActive: number
  lastActive: number
  enabled: boolean
}

function syncLineDepthBlur(
  lines: readonly LineData[],
  enabled: boolean,
  state: DepthBlurState
): void {
  if (!enabled) {
    if (!state.enabled) return
    for (let i = 0; i < lines.length; i += 1) {
      lines[i].lyricElement.removeAttribute('data-depth-blur')
    }
    state.enabled = false
    state.firstActive = -1
    state.lastActive = -1
    return
  }

  let firstActive = -1
  let lastActive = -1
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].lyricElement.classList.contains('blyrics--active')) {
      if (firstActive === -1) firstActive = i
      lastActive = i
    }
  }

  if (state.enabled && state.firstActive === firstActive && state.lastActive === lastActive) {
    return
  }

  state.enabled = true
  state.firstActive = firstActive
  state.lastActive = lastActive

  if (firstActive === -1) {
    for (let i = 0; i < lines.length; i += 1) {
      lines[i].lyricElement.removeAttribute('data-depth-blur')
    }
    return
  }

  for (let i = 0; i < lines.length; i += 1) {
    const element = lines[i].lyricElement
    if (i >= firstActive && i <= lastActive && element.classList.contains('blyrics--active')) {
      if (element.hasAttribute('data-depth-blur')) {
        element.removeAttribute('data-depth-blur')
      }
      continue
    }
    const distance = i < firstActive ? firstActive - i : i - lastActive
    const band = String(Math.min(DEPTH_BLUR_MAX_BAND, distance))
    if (element.getAttribute('data-depth-blur') !== band) {
      element.setAttribute('data-depth-blur', band)
    }
  }
}

interface BraccatoLyricsProps {
  variant?: 'pane' | 'fullscreen'
  className?: string
  syncOffsetSec?: number
}

const EMPTY_SYNCED_LINES: LyricsLine[] = []

export const BraccatoLyrics = memo(function BraccatoLyrics({
  variant = 'pane',
  className = '',
  syncOffsetSec
}: BraccatoLyricsProps): React.JSX.Element {
  const currentTrack = usePlayerStore((state) => state.currentTrack)
  const duration = usePlayerStore((state) => state.duration)
  useLyricsEnrichment()
  const isPlaybackPlaying = usePlayerStore((state) => state.playbackState === 'playing')
  const effectiveDelayMs = useAudioSettingsStore((state) => state.effectiveDelayMs)
  const slowedSettings = useSlowedReverbStore((state) => state.settings)
  const lyricsTrackPath = useLyricsStore((state) => state.currentTrackPath)
  const lyricsResult = useLyricsStore((state) => state.currentResult)
  const lyricsIsLoading = useLyricsStore((state) => state.isLoading)
  const lyricsStoreError = useLyricsStore((state) => state.errorMessage)
  const setLyricsEnabled = useLyricsStore((state) => state.setEnabled)

  const wordTimingEnabled = useLyricsDisplaySettingsStore((state) => state.settings.wordTimingEnabled)
  const furiganaEnabled = useLyricsDisplaySettingsStore((state) => state.settings.furiganaEnabled)
  const romanizationEnabled = useLyricsDisplaySettingsStore((state) => state.settings.romanizationEnabled)
  const pronunciationLeadEnabled = useLyricsDisplaySettingsStore((state) => state.settings.pronunciationLeadEnabled)
  const translationsEnabled = useLyricsDisplaySettingsStore((state) => state.settings.translationsEnabled)
  const translationLanguagePriority = useLyricsDisplaySettingsStore((state) => state.settings.translationLanguagePriority)
  const storeSyncOffsetSec = useLyricsDisplaySettingsStore((state) => state.settings.syncOffsetSec)
  const effectiveSyncOffsetSec = syncOffsetSec ?? storeSyncOffsetSec
  const sustainedVocalEnabled = useLyricsDisplaySettingsStore((state) => state.settings.sustainedVocalEnabled)
  const sustainedVocalThresholdMs = useLyricsDisplaySettingsStore((state) => state.settings.sustainedVocalThresholdMs)
  const sustainedVocalGoldenThresholdMs = useLyricsDisplaySettingsStore((state) => state.settings.sustainedVocalGoldenThresholdMs)
  const lyricThreadEnabled = useLyricsDisplaySettingsStore((state) => state.settings.lyricThreadEnabled)
  const lyricThreadParticlesEnabled = useLyricsDisplaySettingsStore((state) => state.settings.lyricThreadParticlesEnabled)
  const threadWordHitEnabled = useLyricsDisplaySettingsStore((state) => state.settings.threadWordHitEnabled)
  const stylizedAnimationsEnabled = useLyricsDisplaySettingsStore((state) => state.settings.stylizedAnimationsEnabled)
  const letterWaveEnabled = useLyricsDisplaySettingsStore((state) => state.settings.letterWaveEnabled)
  const hdrHighlightEnabled = useLyricsDisplaySettingsStore((state) => state.settings.hdrHighlightEnabled)

  const decorationSettings = useMemo<LyricsDecorationSettings>(() => ({
    wordTimingEnabled,
    furiganaEnabled,
    romanizationEnabled,
    pronunciationLeadEnabled,
    translationsEnabled,
    translationLanguagePriority,
    voiceLabelsEnabled: false,
    syncOffsetSec: effectiveSyncOffsetSec,
    sustainedVocalEnabled,
    sustainedVocalThresholdMs,
    sustainedVocalGoldenThresholdMs,
    lyricThreadEnabled,
    lyricThreadParticlesEnabled,
    threadWordHitEnabled,
    stylizedAnimationsEnabled,
    letterWaveEnabled,
    hdrHighlightEnabled
  }), [
    wordTimingEnabled,
    furiganaEnabled,
    romanizationEnabled,
    pronunciationLeadEnabled,
    translationsEnabled,
    translationLanguagePriority,
    effectiveSyncOffsetSec,
    sustainedVocalEnabled,
    sustainedVocalThresholdMs,
    sustainedVocalGoldenThresholdMs,
    lyricThreadEnabled,
    lyricThreadParticlesEnabled,
    threadWordHitEnabled,
    stylizedAnimationsEnabled,
    letterWaveEnabled,
    hdrHighlightEnabled
  ])

  const effectsSettings = useMemo<LyricsEffectsSettings>(() => ({
    sustainedVocalEnabled,
    sustainedVocalThresholdMs,
    sustainedVocalGoldenThresholdMs,
    lyricThreadEnabled,
    lyricThreadParticlesEnabled,
    threadWordHitEnabled
  }), [
    sustainedVocalEnabled,
    sustainedVocalThresholdMs,
    sustainedVocalGoldenThresholdMs,
    lyricThreadEnabled,
    lyricThreadParticlesEnabled,
    threadWordHitEnabled
  ])
  const effectsSettingsRef = useRef(effectsSettings)
  effectsSettingsRef.current = effectsSettings
  const hdrActive = hdrHighlightEnabled && isHdrDisplay()
  const { appearance, style, motion } = useLyricsAnimationAppearance()
  const motionRef = useRef(motion)
  motionRef.current = motion
  const depthBlurEnabled = motion === 'full' && DEPTH_BLUR_STYLES.has(style)
  const depthBlurEnabledRef = useRef(depthBlurEnabled)
  depthBlurEnabledRef.current = depthBlurEnabled
  const depthBlurStateRef = useRef<DepthBlurState>({ firstActive: -1, lastActive: -1, enabled: false })

  const [resumeVisible, setResumeVisible] = useState(false)
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const mountRef = useRef<HTMLDivElement | null>(null)
  const rendererRef = useRef<LyricsRenderer | null>(null)
  const streamRef = useRef<HTMLDivElement | null>(null)
  const effectsRef = useRef<LyricsEffects | null>(null)
  const scheduleFrameRef = useRef<() => void>(() => {})
  const isSyncedRef = useRef(false)
  const isLoadingRef = useRef(false)
  const dirtyRef = useRef(true)
  const lastIsPlayingRef = useRef(false)
  const lastLyricTimeRef = useRef(-1)
  const syncOffsetSecRef = useRef(effectiveSyncOffsetSec)
  syncOffsetSecRef.current = effectiveSyncOffsetSec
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

  const syncedLines = bodyState.kind === 'hit_synced' ? bodyState.syncedLines : EMPTY_SYNCED_LINES
  const isLatinNonEnglish = useMemo(
    () => isLyricsWrittenInLatinNonEnglish(syncedLines, translationLanguagePriority[0]),
    [syncedLines, translationLanguagePriority]
  )
  const renderableSyncedLines = useMemo(() => renderableLyrics(syncedLines), [syncedLines])
  const hasWordTiming = useMemo(
    () => syncedLines.some((line) => {
      const words = line.words
      if (!words || words.length === 0) return false
      if (words.length > 1) return true
      const only = words[0]
      return typeof only.durationMs === 'number' && only.durationMs > 0 && only.text.trim() !== line.text.trim()
    }),
    [syncedLines]
  )
  const richsyncEnabled = wordTimingEnabled && hasWordTiming
  const richsyncEnabledRef = useRef(richsyncEnabled)
  richsyncEnabledRef.current = richsyncEnabled
  const braccatoLyrics = useMemo(
    () => toBraccatoLyrics(syncedLines, {
      translationLanguagePriority,
      approximateWordTiming: richsyncEnabled
    }),
    [
      translationLanguagePriority,
      richsyncEnabled,
      syncedLines
    ]
  )
  const hasSyncedLyrics = bodyState.kind === 'hit_synced' && braccatoLyrics.length > 0
  const isSynced = hasSyncedLyrics

  const braccatoLyricsRef = useRef(braccatoLyrics)
  braccatoLyricsRef.current = braccatoLyrics
  const renderableSyncedLinesRef = useRef(renderableSyncedLines)
  renderableSyncedLinesRef.current = renderableSyncedLines
  const displaySettingsRef = useRef(decorationSettings)
  displaySettingsRef.current = decorationSettings
  const isLatinNonEnglishRef = useRef(isLatinNonEnglish)
  isLatinNonEnglishRef.current = isLatinNonEnglish

  isSyncedRef.current = isSynced
  isLoadingRef.current = lyricsIsLoading

  useEffect(() => {
    const renderer = createLyricsRenderer({
      document,
      window,
      mount: mountRef.current ?? undefined,
      layout: 'scroll',
      host: {
        isViewVisible: () => {
          const viewport = viewportRef.current
          return isBraccatoViewVisible({
            documentVisible: document.visibilityState === 'visible',
            surfaceActive: isSyncedRef.current,
            viewport
          })
        },
        isLoaderActive: () => isLoadingRef.current,
        syncAdState: () => false,
        getScrollElement: () => viewportRef.current,
        setResumeAffordanceVisible: (visible) => {
          setResumeVisible(visible)
        },
        seek: (lyricTimeSeconds) => {
          const player = usePlayerStore.getState()
          const mediaTime = resolveBraccatoSeekTime(
            lyricTimeSeconds,
            player.duration,
            useAudioSettingsStore.getState().effectiveDelayMs,
            syncOffsetSecRef.current
          )
          if (mediaTime === null) return
          void player.seek(mediaTime)
          dirtyRef.current = true
          scheduleFrameRef.current()
        },
        log: (message, ...args) => {
          if (import.meta.env.DEV) {
            console.debug('[braccato]', message, ...args)
          }
        }
      }
    })

    rendererRef.current = renderer
    const effects = new LyricsEffects({
      getLines: () => rendererRef.current?.lines ?? [],
      getContainer: () => streamRef.current,
      getSettings: () => effectsSettingsRef.current,
      prefersReducedMotion: () => !shouldRunLyricsMotionLoops(motionRef.current)
    })
    effectsRef.current = effects
    dirtyRef.current = true

    return () => {
      effects.destroy()
      effectsRef.current = null
      rendererRef.current = null
      renderer.destroy()
    }
  }, [])

  useEffect(() => {
    const renderer = rendererRef.current
    if (!renderer) return
    const disableRichsync = !richsyncEnabled
    const needsRebuild = renderer.setTheme(
      `/* blyrics-disable-richsync = ${disableRichsync ? 'true' : 'false'}; `
      + `blyrics-letter-wave = ${letterWaveEnabled && richsyncEnabled && motion === 'full' ? 'true' : 'false'}; `
      + `blyrics-image-highlights = ${hdrActive ? 'true' : 'false'}; `
      + `${appearance.themeConfig} */`
    )
    if (needsRebuild && isSyncedRef.current) {
      effectsRef.current?.reset()
      depthBlurStateRef.current = { firstActive: -1, lastActive: -1, enabled: false }
      renderer.setLyrics(braccatoLyricsRef.current, {
        mount: mountRef.current ?? undefined,
        loaderVisible: isLoadingRef.current,
        noLyrics: false
      })
      decorateRenderedLines(
        renderer.lines,
        renderableSyncedLinesRef.current,
        displaySettingsRef.current,
        isLatinNonEnglishRef.current,
        braccatoLyricsRef.current,
        richsyncEnabledRef.current
      )
      effectsRef.current?.invalidateLineCache()
    }
    dirtyRef.current = true
    scheduleFrameRef.current()
  }, [richsyncEnabled, letterWaveEnabled, hdrActive, appearance.themeConfig, motion])

  useEffect(() => {
    if (!sustainedVocalEnabled || !lyricThreadEnabled) {
      effectsRef.current?.reset()
    }
    dirtyRef.current = true
    scheduleFrameRef.current()
  }, [effectsSettings, sustainedVocalEnabled, lyricThreadEnabled])

  useEffect(() => {
    const lines = rendererRef.current?.lines
    if (lines) {
      syncLineDepthBlur(lines, depthBlurEnabled, depthBlurStateRef.current)
    }
    dirtyRef.current = true
    scheduleFrameRef.current()
  }, [depthBlurEnabled])

  // Key of display properties that require re-decorating DOM elements
  const lineDecorationKey = useMemo(() => (
    `${wordTimingEnabled}:${hasWordTiming}:${romanizationEnabled}:${pronunciationLeadEnabled}:${translationsEnabled}:${translationLanguagePriority.join(',')}:${isLatinNonEnglish}`
  ), [wordTimingEnabled, hasWordTiming, romanizationEnabled, pronunciationLeadEnabled, translationsEnabled, translationLanguagePriority, isLatinNonEnglish])

  // Structural key omits translations/romanization/furigana so mid-song enrichment updates
  // decorate lines in place without tearing down the DOM or resetting scroll position.
  const lyricsStructureKey = useMemo(() => (
    braccatoLyrics.map((line) => `${line.isInstrumental ? 'I' : 'L'}:${line.startTimeMs}:${line.durationMs}:${line.words}:${line.parts?.length ?? 0}`).join('|')
  ), [braccatoLyrics])

  const appliedStructureKeyRef = useRef<string | null>(null)

  useEffect(() => {
    const renderer = rendererRef.current
    if (!renderer) return
    if (!isSynced) {
      effectsRef.current?.reset()
      depthBlurStateRef.current = { firstActive: -1, lastActive: -1, enabled: false }
      appliedStructureKeyRef.current = null
      renderer.clear()
      dirtyRef.current = true
      scheduleFrameRef.current()
      return
    }

    const structureChanged = appliedStructureKeyRef.current !== lyricsStructureKey
      || renderer.lines.length !== braccatoLyrics.length

    if (structureChanged) {
      effectsRef.current?.reset()
      depthBlurStateRef.current = { firstActive: -1, lastActive: -1, enabled: false }
      renderer.setLyrics(braccatoLyrics, {
        mount: mountRef.current ?? undefined,
        loaderVisible: lyricsIsLoading,
        noLyrics: false
      })
      appliedStructureKeyRef.current = lyricsStructureKey
    }

    decorateRenderedLines(
      renderer.lines,
      renderableSyncedLines,
      decorationSettings,
      isLatinNonEnglish,
      braccatoLyrics,
      richsyncEnabled
    )
    if (!structureChanged) {
      renderer.relayout()
    }
    effectsRef.current?.invalidateLineCache()
    dirtyRef.current = true
    scheduleFrameRef.current()
  }, [braccatoLyrics, lyricsStructureKey, lineDecorationKey, isLatinNonEnglish, isSynced, lyricsIsLoading, renderableSyncedLines, richsyncEnabled])

  useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) return

    const handleScroll = () => {
      rendererRef.current?.noteUserScroll()
    }

    viewport.addEventListener('scroll', handleScroll, { passive: true })
    return () => viewport.removeEventListener('scroll', handleScroll)
  }, [isSynced])

  useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) return

    const observer = new ResizeObserver(() => {
      rendererRef.current?.relayout()
      dirtyRef.current = true
      scheduleFrameRef.current()
    })
    observer.observe(viewport)
    return () => observer.disconnect()
  }, [isSynced])

  useEffect(() => {
    const handleVisibilityChange = () => {
      rendererRef.current?.noteVisibilityChange()
      dirtyRef.current = true
      scheduleFrameRef.current()
    }

    document.addEventListener('visibilitychange', handleVisibilityChange)
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange)
  }, [])

  useEffect(() => usePlayerStore.subscribe((state, previousState) => {
    if (
      state.duration !== previousState.duration ||
      state.playbackState !== previousState.playbackState ||
      state.currentTime !== previousState.currentTime
    ) {
      dirtyRef.current = true
      scheduleFrameRef.current()
    }
  }), [])

  useEffect(() => {
    dirtyRef.current = true
    scheduleFrameRef.current()
  }, [duration, effectiveDelayMs, slowedSettings, effectiveSyncOffsetSec, variant])

  useEffect(() => {
    setResumeVisible(false)
    lastLyricTimeRef.current = -1
    dirtyRef.current = true
    effectsRef.current?.reset()
    scheduleFrameRef.current()
  }, [currentTrack?.path])

  useEffect(() => {
    let frame = 0

    const scheduleFrame = () => {
      if (frame !== 0) return
      frame = window.requestAnimationFrame(step)
    }

    const step = () => {
      frame = 0
      const renderer = rendererRef.current
      const viewport = viewportRef.current
      const player = usePlayerStore.getState()
      const isPlaying = player.playbackState === 'playing'
      const surfaceVisible = Boolean(
        renderer
        && isSyncedRef.current
        && document.visibilityState === 'visible'
        && viewport
        && viewport.clientHeight > 0
        && viewport.clientWidth > 0
      )
      if (!renderer || !surfaceVisible) {
        lastIsPlayingRef.current = isPlaying
        return
      }

      const delayMs = useAudioSettingsStore.getState().effectiveDelayMs
      const lyricTime = resolveBraccatoLyricTime(
        audioEngine.currentTime,
        player.duration,
        delayMs,
        syncOffsetSecRef.current
      )
      const moved = Math.abs(lyricTime - lastLyricTimeRef.current) >= 0.005
      const stateChanged = isPlaying !== lastIsPlayingRef.current
      lastIsPlayingRef.current = isPlaying

      if (dirtyRef.current || moved || stateChanged) {
        lastLyricTimeRef.current = lyricTime
        renderer.tick(
          lyricTime,
          buildBraccatoTickOptions({
            eventCreationTime: Date.now(),
            isPlaying,
            playbackRate: resolveBraccatoPlaybackRate(useSlowedReverbStore.getState().settings)
          })
        )
        syncLineDepthBlur(renderer.lines, depthBlurEnabledRef.current, depthBlurStateRef.current)
        if (richsyncEnabledRef.current) {
          effectsRef.current?.tick(lyricTime, isPlaying)
        }
        dirtyRef.current = false
      }

      if (isPlaying && document.visibilityState === 'visible' && isSyncedRef.current) {
        scheduleFrame()
      }
    }

    scheduleFrameRef.current = scheduleFrame
    scheduleFrame()
    return () => {
      scheduleFrameRef.current = () => {}
      if (frame !== 0) window.cancelAnimationFrame(frame)
    }
  }, [])

  const handleRecenter = useCallback(() => {
    rendererRef.current?.resumeAutoscroll()
    setResumeVisible(false)
    dirtyRef.current = true
    scheduleFrameRef.current()
  }, [])

  const streamClassName = [
    'sorona-stream',
    `sorona-stream-${variant}`,
    'braccato-lyrics',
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
          {bodyState.kind === 'not_found' && bodyState.reason === 'online-disabled' && (
            <button
              type="button"
              className="sorona-stream-enable-online"
              disabled={lyricsIsLoading}
              onClick={() => void setLyricsEnabled(true)}
            >
              {lyricsIsLoading ? 'Searching...' : 'Enable online lyrics'}
            </button>
          )}
        </div>
      </div>
    )
  }

  return (
    <div
      ref={streamRef}
      className={streamClassName}
      style={appearance.style}
      {...appearance.attributes}
      data-lyrics-playing={isPlaybackPlaying ? 'true' : 'false'}
      data-richsync={richsyncEnabled ? 'true' : 'false'}
      data-pronunciation-lead={pronunciationLeadEnabled ? 'true' : 'false'}
      data-latin-non-english={isLatinNonEnglish ? 'true' : 'false'}
      data-stylized-animations={stylizedAnimationsEnabled ? 'true' : 'false'}
      data-hdr-highlight={hdrActive ? 'true' : 'false'}
    >
      <div
        ref={viewportRef}
        className="braccato-lyrics-viewport"
        aria-live="polite"
        data-pronunciation-lead={pronunciationLeadEnabled ? 'true' : 'false'}
        data-latin-non-english={isLatinNonEnglish ? 'true' : 'false'}
      >
        <div
          ref={mountRef}
          className="braccato-lyrics-mount"
          data-pronunciation-lead={pronunciationLeadEnabled ? 'true' : 'false'}
          data-latin-non-english={isLatinNonEnglish ? 'true' : 'false'}
        />
      </div>

      {resumeVisible && (
        <button
          type="button"
          className="sorona-stream-recenter braccato-lyrics-recenter"
          onClick={handleRecenter}
        >
          Recenter
        </button>
      )}
    </div>
  )
})

export default BraccatoLyrics
