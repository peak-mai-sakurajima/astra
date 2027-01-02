export type GlideMaterial = 'glass' | 'metal' | 'ink' | 'clay' | 'custom' | 'contrast'

export type GlideFeel = 'crisp' | 'smooth' | 'liquid'

export type GlideToneMode = 'auto' | 'dark' | 'light'

export interface GlidePrefs {
  enabled: boolean
  material: GlideMaterial
  feel: GlideFeel
  toneMode: GlideToneMode
  customColor: string
  sizePercent: number
  strengthPercent: number
  opacityPercent: number
  shadow: boolean
  stretch: boolean
  instant: boolean
  tail: boolean
  clicks: boolean
  scrollBead: boolean
  drops: boolean
  realDot: boolean
  shakeToFind: boolean
  breathe: boolean
  typingBadge: boolean
  capsBadge: boolean
  copiedBadge: boolean
}

export const GLIDE_MATERIALS: readonly { id: GlideMaterial; label: string }[] = [
  { id: 'glass', label: 'Glass' },
  { id: 'metal', label: 'Metal' },
  { id: 'ink', label: 'Ink' },
  { id: 'clay', label: 'Clay' },
  { id: 'custom', label: 'Custom' },
  { id: 'contrast', label: 'High Contrast' }
] as const

export const GLIDE_FEELS: readonly { id: GlideFeel; label: string }[] = [
  { id: 'crisp', label: 'Crisp' },
  { id: 'smooth', label: 'Smooth' },
  { id: 'liquid', label: 'Liquid' }
] as const

export const GLIDE_TONE_MODES: readonly { id: GlideToneMode; label: string }[] = [
  { id: 'auto', label: 'Auto' },
  { id: 'dark', label: 'Dark Surface' },
  { id: 'light', label: 'Light Surface' }
] as const

export const GLIDE_COLOR_SWATCHES: readonly { label: string; hex: string }[] = [
  { label: 'Sage', hex: '#c1dcc1' },
  { label: 'Sky', hex: '#8fc1ff' },
  { label: 'Violet', hex: '#b49cff' },
  { label: 'Pink', hex: '#ff9fc6' },
  { label: 'Red', hex: '#ff5a52' },
  { label: 'Amber', hex: '#ffbe5c' },
  { label: 'Graphite', hex: '#30343d' }
] as const

export const DEFAULT_GLIDE_PREFS: GlidePrefs = {
  enabled: true,
  material: 'glass',
  feel: 'smooth',
  toneMode: 'auto',
  customColor: '#c1dcc1',
  sizePercent: 100,
  strengthPercent: 100,
  opacityPercent: 100,
  shadow: true,
  stretch: true,
  instant: false,
  tail: true,
  clicks: true,
  scrollBead: true,
  drops: false,
  realDot: false,
  shakeToFind: true,
  breathe: true,
  typingBadge: true,
  capsBadge: true,
  copiedBadge: true
}

const VALID_MATERIALS = new Set<GlideMaterial>(['glass', 'metal', 'ink', 'clay', 'custom', 'contrast'])
const VALID_FEELS = new Set<GlideFeel>(['crisp', 'smooth', 'liquid'])
const VALID_TONE_MODES = new Set<GlideToneMode>(['auto', 'dark', 'light'])
const HEX_COLOR_RE = /^#?[0-9a-f]{6}$/i

export function normalizeHexColor(value: unknown, fallback = DEFAULT_GLIDE_PREFS.customColor): string {
  if (typeof value !== 'string') return fallback
  const trimmed = value.trim()
  if (!HEX_COLOR_RE.test(trimmed)) return fallback
  return (trimmed.startsWith('#') ? trimmed : `#${trimmed}`).toLowerCase()
}

export function hexToNumber(hex: string): number {
  const normalized = normalizeHexColor(hex)
  return Number.parseInt(normalized.slice(1), 16)
}

export function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.max(min, Math.min(max, Math.round(value)))
}

export function normalizeGlidePrefs(value: unknown): GlidePrefs {
  const raw = value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
  const bool = (key: keyof GlidePrefs): boolean =>
    typeof raw[key] === 'boolean' ? (raw[key] as boolean) : (DEFAULT_GLIDE_PREFS[key] as boolean)
  const material = typeof raw.material === 'string' && VALID_MATERIALS.has(raw.material as GlideMaterial)
    ? (raw.material as GlideMaterial)
    : DEFAULT_GLIDE_PREFS.material
  const feel = typeof raw.feel === 'string' && VALID_FEELS.has(raw.feel as GlideFeel)
    ? (raw.feel as GlideFeel)
    : DEFAULT_GLIDE_PREFS.feel
  const toneMode = typeof raw.toneMode === 'string' && VALID_TONE_MODES.has(raw.toneMode as GlideToneMode)
    ? (raw.toneMode as GlideToneMode)
    : DEFAULT_GLIDE_PREFS.toneMode

  return {
    enabled: bool('enabled'),
    material,
    feel,
    toneMode,
    customColor: normalizeHexColor(raw.customColor, DEFAULT_GLIDE_PREFS.customColor),
    sizePercent: clampNumber(raw.sizePercent, 50, 300, DEFAULT_GLIDE_PREFS.sizePercent),
    strengthPercent: clampNumber(raw.strengthPercent, 0, 200, DEFAULT_GLIDE_PREFS.strengthPercent),
    opacityPercent: clampNumber(raw.opacityPercent, 40, 100, DEFAULT_GLIDE_PREFS.opacityPercent),
    shadow: bool('shadow'),
    stretch: bool('stretch'),
    instant: bool('instant'),
    tail: bool('tail'),
    clicks: bool('clicks'),
    scrollBead: bool('scrollBead'),
    drops: bool('drops'),
    realDot: bool('realDot'),
    shakeToFind: bool('shakeToFind'),
    breathe: bool('breathe'),
    typingBadge: bool('typingBadge'),
    capsBadge: bool('capsBadge'),
    copiedBadge: bool('copiedBadge')
  }
}

export function materialIndex(material: GlideMaterial): number {
  switch (material) {
    case 'glass': return 0
    case 'metal': return 1
    case 'ink': return 2
    case 'clay': return 3
    case 'custom': return 4
    case 'contrast': return 5
  }
}

export function feelIndex(feel: GlideFeel): number {
  switch (feel) {
    case 'crisp': return 0
    case 'smooth': return 1
    case 'liquid': return 2
  }
}
