import { create } from 'zustand'
import {
  SUSTAINED_VOCAL_DEFAULT_GOLDEN_MS,
  SUSTAINED_VOCAL_DEFAULT_THRESHOLD_MS,
  clampSustainedGoldenMs,
  clampSustainedThresholdMs
} from '../utils/lyricsEmphasis'
import {
  DEFAULT_LYRICS_ANIMATION_INTENSITY,
  DEFAULT_LYRICS_ANIMATION_SPEED,
  DEFAULT_LYRICS_ANIMATION_STYLE,
  DEFAULT_LYRICS_MOTION_MODE,
  clampLyricsAnimationIntensity,
  clampLyricsAnimationSpeed,
  normalizeLyricsAnimationStyle,
  normalizeLyricsMotionMode,
  type LyricsAnimationStyleId,
  type LyricsMotionMode
} from '../utils/lyricsAnimation'

export const LYRICS_DISPLAY_SETTINGS_STORAGE_KEY = 'astra-lyrics-display-settings-v1'
export const DEFAULT_LYRICS_TRANSLATION_PRIORITY = ['en', 'ja-Latn'] as const
export const LYRICS_SYNC_OFFSET_LIMIT_SEC = Number.POSITIVE_INFINITY
export const LYRICS_SYNC_OFFSET_STEP_SEC = 0.25

export function clampLyricsSyncOffsetSec(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0
  const rounded = Math.round(value * 100) / 100
  return Object.is(rounded, -0) ? 0 : rounded
}

export interface LyricsDisplaySettings {
  wordTimingEnabled: boolean
  furiganaEnabled: boolean
  romanizationEnabled: boolean
  pronunciationLeadEnabled: boolean
  translationsEnabled: boolean
  translationLanguagePriority: string[]
  voiceLabelsEnabled: boolean
  syncOffsetSec: number
  sustainedVocalEnabled: boolean
  sustainedVocalThresholdMs: number
  sustainedVocalGoldenThresholdMs: number
  lyricThreadEnabled: boolean
  lyricThreadParticlesEnabled: boolean
  threadWordHitEnabled: boolean
  stylizedAnimationsEnabled: boolean
  letterWaveEnabled: boolean
  hdrHighlightEnabled: boolean
  animationStyle: LyricsAnimationStyleId
  animationSpeed: number
  animationIntensity: number
  motionMode: LyricsMotionMode
}

export type LyricsAnimationSettingKey =
  | 'sustainedVocalEnabled'
  | 'lyricThreadEnabled'
  | 'lyricThreadParticlesEnabled'
  | 'threadWordHitEnabled'
  | 'stylizedAnimationsEnabled'
  | 'letterWaveEnabled'
  | 'hdrHighlightEnabled'

interface LyricsDisplaySettingsStore {
  settings: LyricsDisplaySettings
  setWordTimingEnabled: (enabled: boolean) => void
  setFuriganaEnabled: (enabled: boolean) => void
  setRomanizationEnabled: (enabled: boolean) => void
  setPronunciationLeadEnabled: (enabled: boolean) => void
  toggleRomanization: () => void
  togglePronunciationLead: () => void
  toggleTranslations: () => void
  setTranslationsEnabled: (enabled: boolean) => void
  setTranslationLanguagePriority: (value: string[] | string) => void
  setVoiceLabelsEnabled: (enabled: boolean) => void
  setSyncOffsetSec: (value: number | ((previous: number) => number)) => void
  setAnimationSetting: (key: LyricsAnimationSettingKey, enabled: boolean) => void
  setAnimationStyle: (style: LyricsAnimationStyleId) => void
  setAnimationSpeed: (speed: number) => void
  setAnimationIntensity: (intensity: number) => void
  setMotionMode: (mode: LyricsMotionMode) => void
  setSustainedVocalThresholdMs: (value: number) => void
  setSustainedVocalGoldenThresholdMs: (value: number) => void
  resetToDefaults: () => void
}

export const DEFAULT_LYRICS_DISPLAY_SETTINGS: LyricsDisplaySettings = {
  wordTimingEnabled: true,
  furiganaEnabled: true,
  romanizationEnabled: true,
  pronunciationLeadEnabled: false,
  translationsEnabled: true,
  translationLanguagePriority: [...DEFAULT_LYRICS_TRANSLATION_PRIORITY],
  voiceLabelsEnabled: false,
  syncOffsetSec: 0,
  sustainedVocalEnabled: true,
  sustainedVocalThresholdMs: SUSTAINED_VOCAL_DEFAULT_THRESHOLD_MS,
  sustainedVocalGoldenThresholdMs: SUSTAINED_VOCAL_DEFAULT_GOLDEN_MS,
  lyricThreadEnabled: true,
  lyricThreadParticlesEnabled: true,
  threadWordHitEnabled: true,
  stylizedAnimationsEnabled: true,
  letterWaveEnabled: true,
  hdrHighlightEnabled: false,
  animationStyle: DEFAULT_LYRICS_ANIMATION_STYLE,
  animationSpeed: DEFAULT_LYRICS_ANIMATION_SPEED,
  animationIntensity: DEFAULT_LYRICS_ANIMATION_INTENSITY,
  motionMode: DEFAULT_LYRICS_MOTION_MODE
}

function readBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback
}

let storageListenerInstalled = false

export function normalizeTranslationLanguagePriority(value: string[] | string | unknown): string[] {
  const rawList = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(',')
      : []
  const priority = rawList
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter((item) => item.length > 0)
  return Array.from(new Set(priority))
}

function normalizeSettings(value: unknown): LyricsDisplaySettings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ...DEFAULT_LYRICS_DISPLAY_SETTINGS }
  }

  const raw = value as Partial<LyricsDisplaySettings>
  const translationLanguagePriority = normalizeTranslationLanguagePriority(raw.translationLanguagePriority)
  const threshold = clampSustainedThresholdMs(raw.sustainedVocalThresholdMs)
  return {
    wordTimingEnabled: typeof raw.wordTimingEnabled === 'boolean'
      ? raw.wordTimingEnabled
      : DEFAULT_LYRICS_DISPLAY_SETTINGS.wordTimingEnabled,
    furiganaEnabled: typeof raw.furiganaEnabled === 'boolean'
      ? raw.furiganaEnabled
      : DEFAULT_LYRICS_DISPLAY_SETTINGS.furiganaEnabled,
    romanizationEnabled: typeof raw.romanizationEnabled === 'boolean'
      ? raw.romanizationEnabled
      : DEFAULT_LYRICS_DISPLAY_SETTINGS.romanizationEnabled,
    pronunciationLeadEnabled: typeof raw.pronunciationLeadEnabled === 'boolean'
      ? raw.pronunciationLeadEnabled
      : DEFAULT_LYRICS_DISPLAY_SETTINGS.pronunciationLeadEnabled,
    translationsEnabled: typeof raw.translationsEnabled === 'boolean'
      ? raw.translationsEnabled
      : DEFAULT_LYRICS_DISPLAY_SETTINGS.translationsEnabled,
    translationLanguagePriority: translationLanguagePriority.length > 0
      ? translationLanguagePriority
      : [...DEFAULT_LYRICS_DISPLAY_SETTINGS.translationLanguagePriority],
    voiceLabelsEnabled: typeof raw.voiceLabelsEnabled === 'boolean'
      ? raw.voiceLabelsEnabled
      : DEFAULT_LYRICS_DISPLAY_SETTINGS.voiceLabelsEnabled,
    syncOffsetSec: clampLyricsSyncOffsetSec(raw.syncOffsetSec),
    sustainedVocalEnabled: readBoolean(raw.sustainedVocalEnabled, DEFAULT_LYRICS_DISPLAY_SETTINGS.sustainedVocalEnabled),
    sustainedVocalThresholdMs: threshold,
    sustainedVocalGoldenThresholdMs: clampSustainedGoldenMs(raw.sustainedVocalGoldenThresholdMs, threshold),
    lyricThreadEnabled: readBoolean(raw.lyricThreadEnabled, DEFAULT_LYRICS_DISPLAY_SETTINGS.lyricThreadEnabled),
    lyricThreadParticlesEnabled: readBoolean(raw.lyricThreadParticlesEnabled, DEFAULT_LYRICS_DISPLAY_SETTINGS.lyricThreadParticlesEnabled),
    threadWordHitEnabled: readBoolean(raw.threadWordHitEnabled, DEFAULT_LYRICS_DISPLAY_SETTINGS.threadWordHitEnabled),
    stylizedAnimationsEnabled: readBoolean(raw.stylizedAnimationsEnabled, DEFAULT_LYRICS_DISPLAY_SETTINGS.stylizedAnimationsEnabled),
    letterWaveEnabled: readBoolean(raw.letterWaveEnabled, DEFAULT_LYRICS_DISPLAY_SETTINGS.letterWaveEnabled),
    hdrHighlightEnabled: readBoolean(raw.hdrHighlightEnabled, DEFAULT_LYRICS_DISPLAY_SETTINGS.hdrHighlightEnabled),
    animationStyle: normalizeLyricsAnimationStyle(raw.animationStyle),
    animationSpeed: clampLyricsAnimationSpeed(raw.animationSpeed),
    animationIntensity: clampLyricsAnimationIntensity(raw.animationIntensity),
    motionMode: normalizeLyricsMotionMode(raw.motionMode)
  }
}

function readSettings(): LyricsDisplaySettings {
  try {
    const raw = localStorage.getItem(LYRICS_DISPLAY_SETTINGS_STORAGE_KEY)
    return normalizeSettings(raw ? JSON.parse(raw) : null)
  } catch {
    return { ...DEFAULT_LYRICS_DISPLAY_SETTINGS }
  }
}

function persistSettings(settings: LyricsDisplaySettings): void {
  try {
    localStorage.setItem(LYRICS_DISPLAY_SETTINGS_STORAGE_KEY, JSON.stringify(settings))
  } catch {
    // Keep the in-memory preference if localStorage is unavailable.
  }
}

export const useLyricsDisplaySettingsStore = create<LyricsDisplaySettingsStore>((set) => {
  const applySettings = (settings: LyricsDisplaySettings) => {
    persistSettings(settings)
    set({ settings })
  }

  if (!storageListenerInstalled && typeof window !== 'undefined') {
    storageListenerInstalled = true
    window.addEventListener('storage', (event) => {
      if (event.key !== LYRICS_DISPLAY_SETTINGS_STORAGE_KEY) return
      set({ settings: readSettings() })
    })
  }

  return {
    settings: readSettings(),
    setWordTimingEnabled: (enabled) => set((state) => {
      const settings = { ...state.settings, wordTimingEnabled: Boolean(enabled) }
      persistSettings(settings)
      return { settings }
    }),
    setFuriganaEnabled: (enabled) => set((state) => {
      const settings = { ...state.settings, furiganaEnabled: Boolean(enabled) }
      persistSettings(settings)
      return { settings }
    }),
    setRomanizationEnabled: (enabled) => set((state) => {
      const settings = { ...state.settings, romanizationEnabled: Boolean(enabled) }
      persistSettings(settings)
      return { settings }
    }),
    setPronunciationLeadEnabled: (enabled) => set((state) => {
      const settings = { ...state.settings, pronunciationLeadEnabled: Boolean(enabled) }
      persistSettings(settings)
      return { settings }
    }),
    toggleRomanization: () => set((state) => {
      const settings = { ...state.settings, romanizationEnabled: !state.settings.romanizationEnabled }
      persistSettings(settings)
      return { settings }
    }),
    togglePronunciationLead: () => set((state) => {
      const settings = { ...state.settings, pronunciationLeadEnabled: !state.settings.pronunciationLeadEnabled }
      persistSettings(settings)
      return { settings }
    }),
    toggleTranslations: () => set((state) => {
      const settings = { ...state.settings, translationsEnabled: !state.settings.translationsEnabled }
      persistSettings(settings)
      return { settings }
    }),
    setTranslationsEnabled: (enabled) => set((state) => {
      const settings = { ...state.settings, translationsEnabled: Boolean(enabled) }
      persistSettings(settings)
      return { settings }
    }),
    setTranslationLanguagePriority: (value) => set((state) => {
      const priority = normalizeTranslationLanguagePriority(value)
      const settings = {
        ...state.settings,
        translationLanguagePriority: priority.length > 0
          ? priority
          : [...DEFAULT_LYRICS_DISPLAY_SETTINGS.translationLanguagePriority]
      }
      persistSettings(settings)
      return { settings }
    }),
    setVoiceLabelsEnabled: (enabled) => set((state) => {
      const settings = { ...state.settings, voiceLabelsEnabled: Boolean(enabled) }
      persistSettings(settings)
      return { settings }
    }),
    setSyncOffsetSec: (value) => set((state) => {
      const next = typeof value === 'function' ? value(state.settings.syncOffsetSec) : value
      const settings = { ...state.settings, syncOffsetSec: clampLyricsSyncOffsetSec(next) }
      persistSettings(settings)
      return { settings }
    }),
    setAnimationSetting: (key, enabled) => set((state) => {
      const settings = { ...state.settings, [key]: Boolean(enabled) }
      persistSettings(settings)
      return { settings }
    }),
    setAnimationStyle: (style) => set((state) => {
      const settings = { ...state.settings, animationStyle: normalizeLyricsAnimationStyle(style) }
      persistSettings(settings)
      return { settings }
    }),
    setAnimationSpeed: (speed) => set((state) => {
      const settings = { ...state.settings, animationSpeed: clampLyricsAnimationSpeed(speed) }
      persistSettings(settings)
      return { settings }
    }),
    setAnimationIntensity: (intensity) => set((state) => {
      const settings = { ...state.settings, animationIntensity: clampLyricsAnimationIntensity(intensity) }
      persistSettings(settings)
      return { settings }
    }),
    setMotionMode: (mode) => set((state) => {
      const settings = { ...state.settings, motionMode: normalizeLyricsMotionMode(mode) }
      persistSettings(settings)
      return { settings }
    }),
    setSustainedVocalThresholdMs: (value) => set((state) => {
      const threshold = clampSustainedThresholdMs(value)
      const settings = {
        ...state.settings,
        sustainedVocalThresholdMs: threshold,
        sustainedVocalGoldenThresholdMs: clampSustainedGoldenMs(state.settings.sustainedVocalGoldenThresholdMs, threshold)
      }
      persistSettings(settings)
      return { settings }
    }),
    setSustainedVocalGoldenThresholdMs: (value) => set((state) => {
      const settings = {
        ...state.settings,
        sustainedVocalGoldenThresholdMs: clampSustainedGoldenMs(value, state.settings.sustainedVocalThresholdMs)
      }
      persistSettings(settings)
      return { settings }
    }),
    resetToDefaults: () => applySettings({ ...DEFAULT_LYRICS_DISPLAY_SETTINGS })
  }
})
