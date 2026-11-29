export const SUSTAINED_VOCAL_DEFAULT_THRESHOLD_MS = 650
export const SUSTAINED_VOCAL_DEFAULT_GOLDEN_MS = 1500
export const SUSTAINED_VOCAL_MIN_THRESHOLD_MS = 300
export const SUSTAINED_VOCAL_MAX_THRESHOLD_MS = 2000
export const SUSTAINED_VOCAL_MAX_GOLDEN_MS = 4000

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value))
}

export function clampSustainedThresholdMs(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return SUSTAINED_VOCAL_DEFAULT_THRESHOLD_MS
  return Math.round(Math.max(SUSTAINED_VOCAL_MIN_THRESHOLD_MS, Math.min(SUSTAINED_VOCAL_MAX_THRESHOLD_MS, value)))
}

export function clampSustainedGoldenMs(value: unknown, thresholdMs: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return Math.max(SUSTAINED_VOCAL_DEFAULT_GOLDEN_MS, thresholdMs + 150)
  }
  return Math.round(Math.max(thresholdMs + 150, Math.min(SUSTAINED_VOCAL_MAX_GOLDEN_MS, value)))
}

/**
 * Scale envelope of a held note. Rises quickly, swells through the middle and relaxes at the end.
 * `peak` is the maximum scale reached (1.08 for a note that just passes the threshold, up to 1.5).
 */
export function sustainedScaleEnvelope(progress: number, peak = 1.22): number {
  const t = clamp01(progress)
  const extent = peak - 1
  const rise = (0.16 / 0.22) * extent
  if (t < 0.25) return 1 + rise * Math.sin((t / 0.25) * (Math.PI / 2))
  if (t < 0.8) return 1 + rise + (0.06 / 0.22) * extent * Math.sin(((t - 0.25) / 0.55) * Math.PI)
  return 1 + rise * Math.cos(((t - 0.8) / 0.2) * (Math.PI / 2))
}

export interface VibratoOffset {
  x: number
  y: number
  amplitude: number
}

/** Small circular vibrato in pixels. Silent for the first 20 percent of the note. */
export function sustainedVibrato(timeSeconds: number, progress: number): VibratoOffset {
  if (progress < 0.2) return { x: 0, y: 0, amplitude: 0 }
  const ramp = Math.sin((Math.PI / 2) * Math.min(1, (progress - 0.2) / 0.3))
  const amplitude = 1.15 * Math.max(0, ramp * (1 - Math.pow(progress, 2.5)))
  const phase = 2 * timeSeconds * Math.PI * 5.6
  return {
    x: Math.sin(phase) * amplitude,
    y: 0.5 * amplitude * Math.cos(0.95 * phase),
    amplitude
  }
}

/** 0 when the note is just long enough to emphasise, 1 once it reaches the golden threshold. */
export function sustainedGoldFactor(durationS: number, thresholdS: number, goldenS: number): number {
  const golden = Math.max(goldenS, thresholdS + 0.15)
  if (durationS >= golden) return 1
  const ramp = Math.min(0.3, (golden - thresholdS) * 0.35)
  const start = golden - ramp
  return durationS > start && ramp > 0 ? clamp01((durationS - start) / ramp) : 0
}

/** How much longer than the threshold the note is, mapped into 0..1 (drives peak scale and glow). */
export function sustainedLengthBias(durationS: number, thresholdS: number): number {
  const excess = thresholdS > 0 && durationS > thresholdS ? (durationS - thresholdS) / thresholdS : 0
  return excess / (excess + 1)
}

export function sustainedGlowIntensity(progress: number, lengthBias: number): number {
  return (0.25 + 0.75 * lengthBias) * Math.sin(clamp01(progress) * Math.PI)
}

export interface SustainedGlow {
  textShadow: string
  isGolden: boolean
}

export function sustainedTextShadow(intensity: number, gold: number): SustainedGlow {
  const g = clamp01(gold)
  const g1 = Math.round(250 - 30 * g)
  const g2 = Math.round(240 - 130 * g)
  const g3 = Math.round(245 - 55 * g)
  const g4 = Math.round(230 - 190 * g)
  const a1 = (0.78 + 0.22 * intensity).toFixed(2)
  const a2 = (0.68 + 0.3 * intensity).toFixed(2)
  const a3 = (0.44 + 0.32 * intensity).toFixed(2)
  const r1 = (6 + 6 * intensity).toFixed(1)
  const r2 = (14 + 10 * intensity).toFixed(1)
  const r3 = (28 + 18 * intensity).toFixed(1)
  return {
    textShadow: `0 0 ${r1}px rgba(255, 255, 255, ${a1}), 0 0 ${r2}px rgba(255, ${g1}, ${g2}, ${a2}), 0 0 ${r3}px rgba(255, ${g3}, ${g4}, ${a3})`,
    isGolden: g >= 0.5
  }
}

export interface NeighborPush {
  translateX: number
  scale: number
}

/**
 * How far a sibling word moves away from the held word. `distance` is the number of words
 * between them (1 = adjacent); anything beyond 3 words is left alone.
 */
export function sustainedNeighborPush(
  distance: number,
  side: 'before' | 'after',
  swell: number,
  lengthBias: number,
  rtl: boolean
): NeighborPush | null {
  if (distance < 1 || distance > 3 || swell < 0.005) return null
  const shift = ((6 + 2 * lengthBias) / distance) * swell
  const direction = rtl ? -1 : 1
  const translateX = (side === 'before' ? -shift : shift) * direction
  const scale = Math.max(0.85, 1 - ((0.1 + 0.02 * lengthBias) / distance) * swell)
  return { translateX, scale }
}

export function sustainedLineDisplacement(swell: number, lengthBias: number): { offsetPx: number; opacity: number } {
  return {
    offsetPx: 3 + 3 * swell * Math.max(0.4, lengthBias),
    opacity: 0.65 - 0.12 * swell
  }
}

export type ThreadAccent = 'primary' | 'secondary' | 'tertiary' | 'quaternary'

export interface ThreadPalette {
  glow: string
  core: string
}

export function threadPalette(stream: number, golden: boolean, alpha: number): ThreadPalette {
  const a = (value: number) => (value * alpha).toFixed(3)
  if (stream === 0) {
    return golden
      ? { glow: `rgba(255, 230, 140, ${a(0.68)})`, core: `rgba(255, 245, 205, ${a(0.95)})` }
      : { glow: `rgba(150, 230, 255, ${a(0.58)})`, core: `rgba(235, 250, 255, ${a(0.88)})` }
  }
  if (stream === 1) {
    return { glow: `rgba(245, 185, 250, ${a(0.62)})`, core: `rgba(255, 230, 250, ${a(0.9)})` }
  }
  if (stream === 2) {
    return { glow: `rgba(160, 255, 220, ${a(0.6)})`, core: `rgba(225, 255, 240, ${a(0.88)})` }
  }
  return { glow: `rgba(255, 205, 160, ${a(0.6)})`, core: `rgba(255, 238, 215, ${a(0.88)})` }
}

export function threadTrailLifetimeMs(sustained: boolean, instrumental: boolean): number {
  return sustained ? 650 : instrumental ? 580 : 500
}

export function threadParticleColor(stream: number, golden: boolean): string {
  const palette = [
    golden ? 'rgb(255, 230, 160)' : 'rgb(180, 240, 255)',
    golden ? 'rgb(255, 215, 235)' : 'rgb(255, 195, 230)',
    golden ? 'rgb(200, 255, 235)' : 'rgb(175, 255, 220)',
    golden ? 'rgb(255, 230, 190)' : 'rgb(255, 210, 165)'
  ]
  return palette[stream] ?? palette[0]
}

/** Catmull-Rom segment value, used to smooth the thread through its trail points. */
export function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const m1 = (p2 - p0) * 0.5
  const m2 = (p3 - p1) * 0.5
  const t2 = t * t
  return t2 * t * (2 * p1 - 2 * p2 + m1 + m2) + (-3 * p1 + 3 * p2 - 2 * m1 - m2) * t2 + m1 * t + p1
}
