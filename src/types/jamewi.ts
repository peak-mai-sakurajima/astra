import type { MiniPlayerCommand, MiniPlayerSnapshot } from './miniPlayer'
import type { LyricsPopoutCommand, LyricsPopoutSnapshot } from './lyricsPopout'

export interface JamewiPrefs {
  enabled: boolean
  showLyrics: boolean
  alwaysOnTop: boolean
  demoMode: boolean
  opacity: number
}

export const DEFAULT_JAMEWI_PREFS: JamewiPrefs = {
  enabled: false,
  showLyrics: true,
  alwaysOnTop: true,
  demoMode: false,
  opacity: 0.88
}

// Geometry, timing, and spring physics ported from JAMeWi 1.2.1
export const JAMEWI_GEOMETRY = {
  circleSize: 50,
  circleRadius: 25,
  pillIconSize: 38,
  pillIconPad: 6,
  minPillWidth: 224,
  maxPillWidth: 360,
  expandedWidth: 420,
  expandedHeight: 118,
  expandedLyricsHeight: 222,
  expandedRadius: 24,
  expandedIconSize: 54,
  expandedIconPad: 12,
  minimizedWidth: 108,
  minimizedHeight: 14,
  windowWidth: 480,
  windowHeight: 268,
  surfaceTop: 10,
  reelHeight: 100,
  reelRowPitch: 33,
  reelMaxFontPx: 19,
  reelMinFontPx: 13.5,
  compactFontPx: 13.5
} as const

export const JAMEWI_TIMING = {
  lineLeadUs: 220_000,
  pauseUs: 2_000_000,
  pauseDelayUs: 300_000,
  riseSeconds: 0.65,
  releaseSeconds: 0.55,
  swellScale: 0.16,
  riseOmega: 13.0,
  riseZeta: 0.62,
  pillExpandDelayMs: 145,
  contentFadeOutMs: 85,
  contentFadeInMs: 145
} as const

export interface JamewiRuntimeState {
  prefs: JamewiPrefs
  isOpen: boolean
  minimized: boolean
  error: string | null
}

export const EMPTY_JAMEWI_STATE: JamewiRuntimeState = {
  prefs: { ...DEFAULT_JAMEWI_PREFS },
  isOpen: false,
  minimized: false,
  error: null
}

export interface JamewiAPI {
  getState: () => Promise<JamewiRuntimeState>
  setPrefs: (patch: Partial<JamewiPrefs>) => Promise<JamewiRuntimeState>
  toggle: () => Promise<JamewiRuntimeState>
  setMinimized: (minimized: boolean) => void
  onState: (callback: (state: JamewiRuntimeState) => void) => () => void
  getSnapshot: () => Promise<MiniPlayerSnapshot | null>
  getLyricsSnapshot: () => Promise<LyricsPopoutSnapshot | null>
  publishLyricsSnapshot: (snapshot: LyricsPopoutSnapshot) => void
  onSnapshot: (callback: (snapshot: MiniPlayerSnapshot) => void) => () => void
  onLyricsSnapshot: (callback: (snapshot: LyricsPopoutSnapshot) => void) => () => void
  sendCommand: (command: MiniPlayerCommand) => void
  sendLyricsCommand: (command: LyricsPopoutCommand) => void
  setInteractive: (interactive: boolean) => void
  openAstra: () => void
  ready: () => void
}
