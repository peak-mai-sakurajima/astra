import { useMemo, useSyncExternalStore } from 'react'
import { useLyricsDisplaySettingsStore } from '../stores/lyricsDisplaySettingsStore'
import {
  buildLyricsAnimationAppearance,
  resolveLyricsMotion,
  type LyricsAnimationAppearance,
  type LyricsAnimationStyleId,
  type LyricsResolvedMotion
} from '../utils/lyricsAnimation'

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'

function subscribeReducedMotion(onChange: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {}
  const query = window.matchMedia(REDUCED_MOTION_QUERY)
  query.addEventListener('change', onChange)
  return () => query.removeEventListener('change', onChange)
}

function getReducedMotionSnapshot(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia(REDUCED_MOTION_QUERY).matches
}

function getReducedMotionServerSnapshot(): boolean {
  return false
}

export interface LyricsAnimationState {
  appearance: LyricsAnimationAppearance
  style: LyricsAnimationStyleId
  motion: LyricsResolvedMotion
  speed: number
  intensity: number
}

export function useLyricsAnimationAppearance(): LyricsAnimationState {
  const style = useLyricsDisplaySettingsStore((state) => state.settings.animationStyle)
  const speed = useLyricsDisplaySettingsStore((state) => state.settings.animationSpeed)
  const intensity = useLyricsDisplaySettingsStore((state) => state.settings.animationIntensity)
  const motionMode = useLyricsDisplaySettingsStore((state) => state.settings.motionMode)
  const systemReduced = useSyncExternalStore(
    subscribeReducedMotion,
    getReducedMotionSnapshot,
    getReducedMotionServerSnapshot
  )
  const motion = resolveLyricsMotion(motionMode, systemReduced)
  const appearance = useMemo(
    () => buildLyricsAnimationAppearance({ style, speed, intensity, motion }),
    [style, speed, intensity, motion]
  )
  return useMemo(
    () => ({ appearance, style, motion, speed, intensity }),
    [appearance, style, motion, speed, intensity]
  )
}
