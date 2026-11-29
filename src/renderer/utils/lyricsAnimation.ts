import type { CSSProperties } from 'react'

export type LyricsAnimationStyleId =
  | 'classic'
  | 'fluid'
  | 'focus'
  | 'karaoke'
  | 'cinema'
  | 'minimal'

export type LyricsMotionMode = 'auto' | 'reduced' | 'static'
export type LyricsResolvedMotion = 'full' | 'reduced' | 'static'

export interface LyricsAnimationStyleDefinition {
  id: LyricsAnimationStyleId
  label: string
  description: string
  supportsIntensity: boolean
  scrollRatio: number
  scrollBaseMs: number
  previewActiveScale: number
  previewInactiveOpacity: number
  previewInactiveBlur: number
  previewGlow: number
}

export const LYRICS_ANIMATION_STYLES: readonly LyricsAnimationStyleDefinition[] = [
  {
    id: 'classic',
    label: 'Classic',
    description: 'Balanced scale, glow and word swipe',
    supportsIntensity: true,
    scrollRatio: 0.37,
    scrollBaseMs: 750,
    previewActiveScale: 1,
    previewInactiveOpacity: 0.55,
    previewInactiveBlur: 0,
    previewGlow: 0.35
  },
  {
    id: 'fluid',
    label: 'Fluid',
    description: 'Soft easing with gentle depth falloff',
    supportsIntensity: true,
    scrollRatio: 0.4,
    scrollBaseMs: 900,
    previewActiveScale: 1,
    previewInactiveOpacity: 0.5,
    previewInactiveBlur: 0.6,
    previewGlow: 0.25
  },
  {
    id: 'focus',
    label: 'Focus',
    description: 'Distance blur keeps the sung line sharp',
    supportsIntensity: true,
    scrollRatio: 0.4,
    scrollBaseMs: 850,
    previewActiveScale: 1,
    previewInactiveOpacity: 0.45,
    previewInactiveBlur: 1.6,
    previewGlow: 0.15
  },
  {
    id: 'karaoke',
    label: 'Karaoke',
    description: 'Crisp word fill with a bright active line',
    supportsIntensity: true,
    scrollRatio: 0.34,
    scrollBaseMs: 620,
    previewActiveScale: 1,
    previewInactiveOpacity: 0.4,
    previewInactiveBlur: 0,
    previewGlow: 0.6
  },
  {
    id: 'cinema',
    label: 'Cinema',
    description: 'Large active line with deep opacity falloff',
    supportsIntensity: true,
    scrollRatio: 0.42,
    scrollBaseMs: 1000,
    previewActiveScale: 1.06,
    previewInactiveOpacity: 0.32,
    previewInactiveBlur: 0.8,
    previewGlow: 0.5
  },
  {
    id: 'minimal',
    label: 'Minimal',
    description: 'Opacity only, no scale, blur or glow',
    supportsIntensity: false,
    scrollRatio: 0.37,
    scrollBaseMs: 500,
    previewActiveScale: 1,
    previewInactiveOpacity: 0.5,
    previewInactiveBlur: 0,
    previewGlow: 0
  }
]

export const DEFAULT_LYRICS_ANIMATION_STYLE: LyricsAnimationStyleId = 'classic'
export const DEFAULT_LYRICS_MOTION_MODE: LyricsMotionMode = 'auto'
export const LYRICS_ANIMATION_SPEED_MIN = 0.5
export const LYRICS_ANIMATION_SPEED_MAX = 2
export const LYRICS_ANIMATION_SPEED_STEP = 0.05
export const DEFAULT_LYRICS_ANIMATION_SPEED = 1
export const LYRICS_ANIMATION_INTENSITY_MIN = 0.25
export const LYRICS_ANIMATION_INTENSITY_MAX = 1.5
export const LYRICS_ANIMATION_INTENSITY_STEP = 0.05
export const DEFAULT_LYRICS_ANIMATION_INTENSITY = 1

const STYLE_IDS = new Set<string>(LYRICS_ANIMATION_STYLES.map((style) => style.id))
const STYLE_BY_ID = new Map<LyricsAnimationStyleId, LyricsAnimationStyleDefinition>(
  LYRICS_ANIMATION_STYLES.map((style) => [style.id, style])
)

export function normalizeLyricsAnimationStyle(value: unknown): LyricsAnimationStyleId {
  return typeof value === 'string' && STYLE_IDS.has(value)
    ? (value as LyricsAnimationStyleId)
    : DEFAULT_LYRICS_ANIMATION_STYLE
}

export function getLyricsAnimationStyle(id: LyricsAnimationStyleId): LyricsAnimationStyleDefinition {
  return STYLE_BY_ID.get(id) ?? STYLE_BY_ID.get(DEFAULT_LYRICS_ANIMATION_STYLE)!
}

function clampStep(value: unknown, min: number, max: number, step: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  const clamped = Math.max(min, Math.min(max, value))
  const snapped = Math.round(clamped / step) * step
  return Math.round(Math.max(min, Math.min(max, snapped)) * 100) / 100
}

export function clampLyricsAnimationSpeed(value: unknown): number {
  return clampStep(
    value,
    LYRICS_ANIMATION_SPEED_MIN,
    LYRICS_ANIMATION_SPEED_MAX,
    LYRICS_ANIMATION_SPEED_STEP,
    DEFAULT_LYRICS_ANIMATION_SPEED
  )
}

export function clampLyricsAnimationIntensity(value: unknown): number {
  return clampStep(
    value,
    LYRICS_ANIMATION_INTENSITY_MIN,
    LYRICS_ANIMATION_INTENSITY_MAX,
    LYRICS_ANIMATION_INTENSITY_STEP,
    DEFAULT_LYRICS_ANIMATION_INTENSITY
  )
}

export function normalizeLyricsMotionMode(value: unknown): LyricsMotionMode {
  return value === 'reduced' || value === 'static' || value === 'auto'
    ? value
    : DEFAULT_LYRICS_MOTION_MODE
}

export function resolveLyricsMotion(mode: LyricsMotionMode, systemPrefersReduced: boolean): LyricsResolvedMotion {
  if (mode === 'static') return 'static'
  if (mode === 'reduced') return 'reduced'
  return systemPrefersReduced ? 'reduced' : 'full'
}

export function readSystemPrefersReducedMotion(): boolean {
  try {
    return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  } catch {
    return false
  }
}

export interface LyricsAnimationAppearanceInput {
  style: LyricsAnimationStyleId
  speed: number
  intensity: number
  motion: LyricsResolvedMotion
}

export interface LyricsAnimationAppearance {
  attributes: {
    'data-lyrics-animation': LyricsAnimationStyleId
    'data-lyrics-motion': LyricsResolvedMotion
  }
  style: CSSProperties
  themeConfig: string
}

export function buildLyricsAnimationAppearance(input: LyricsAnimationAppearanceInput): LyricsAnimationAppearance {
  const definition = getLyricsAnimationStyle(input.style)
  const speed = clampLyricsAnimationSpeed(input.speed)
  const intensity = definition.supportsIntensity
    ? clampLyricsAnimationIntensity(input.intensity)
    : DEFAULT_LYRICS_ANIMATION_INTENSITY
  const effectiveSpeed = input.motion === 'full' ? speed : 1
  const effectiveIntensity = input.motion === 'full' ? intensity : Math.min(intensity, 0.6)
  const style = {
    '--lyrics-anim-speed': String(effectiveSpeed),
    '--lyrics-anim-intensity': String(effectiveIntensity)
  } as CSSProperties
  return {
    attributes: {
      'data-lyrics-animation': definition.id,
      'data-lyrics-motion': input.motion
    },
    style,
    themeConfig: buildScrollThemeConfig(definition, input.motion)
  }
}

function buildScrollThemeConfig(
  definition: LyricsAnimationStyleDefinition,
  motion: LyricsResolvedMotion
): string {
  const ratio = `blyrics-target-scroll-pos-ratio = ${definition.scrollRatio};`
  if (motion === 'static') {
    return `${ratio} blyrics-line-scroll-duration = 1ms; blyrics-line-scroll-above-duration = 1ms; blyrics-line-scroll-below-duration = 1ms;`
  }
  if (motion === 'reduced') {
    return `${ratio} blyrics-line-scroll-duration = 260ms; blyrics-line-scroll-above-duration = 260ms; blyrics-line-scroll-below-duration = 260ms;`
  }
  const base = `${definition.scrollBaseMs}ms`
  const index = 'var(--blyrics-line-scroll-abs-relative-index, 0)'
  const speed = 'var(--lyrics-anim-speed, 1)'
  const below = `calc((${base} + log(${index} + 2, 2.71828) * 80ms + (${index} + 1) * 20ms) / ${speed})`
  const above = `calc((${base} + min(${index}, 6) * 20ms) / ${speed})`
  return `${ratio} blyrics-line-scroll-duration = ${below}; blyrics-line-scroll-above-duration = ${above}; blyrics-line-scroll-below-duration = ${below};`
}

export function shouldRunLyricsMotionLoops(motion: LyricsResolvedMotion): boolean {
  return motion === 'full'
}
