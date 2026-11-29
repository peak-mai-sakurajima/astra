import type { TickOptions } from '../vendor/braccato/core/types.js'

interface SlowedReverbPlaybackState {
  enabled: boolean
  speed: number
}

interface BraccatoViewportSize {
  clientWidth: number
  clientHeight: number
}

interface BraccatoVisibilityInput {
  documentVisible: boolean
  surfaceActive: boolean
  viewport: BraccatoViewportSize | null
}

interface BraccatoTickInput {
  eventCreationTime: number
  isPlaying: boolean
  playbackRate: number
}

export function resolveBraccatoPlaybackRate(
  slowedReverb: SlowedReverbPlaybackState | null | undefined
): number {
  if (!slowedReverb?.enabled) return 1
  const speed = slowedReverb.speed
  if (!Number.isFinite(speed) || speed <= 0) return 1
  return speed
}

export function resolveBraccatoLyricTime(
  currentTimeSeconds: number,
  durationSeconds: number,
  effectiveDelayMs: number,
  syncOffsetSec = 0
): number {
  const normalizedTime = Number.isFinite(currentTimeSeconds)
    ? Math.max(0, currentTimeSeconds)
    : 0
  const offsetSeconds = Number.isFinite(syncOffsetSec) ? syncOffsetSec : 0
  const delaySeconds = Number.isFinite(effectiveDelayMs)
    ? Math.max(0, effectiveDelayMs) / 1000
    : 0
  const lyricTime = Math.max(0, normalizedTime + offsetSeconds - delaySeconds)
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    return lyricTime
  }
  const maxLyricTime = Math.max(durationSeconds, durationSeconds + offsetSeconds)
  return Math.min(maxLyricTime, lyricTime)
}

export function resolveBraccatoSeekTime(
  lyricTimeSeconds: number,
  durationSeconds: number,
  effectiveDelayMs: number,
  syncOffsetSec = 0
): number | null {
  if (!Number.isFinite(lyricTimeSeconds)) return null
  const offsetSeconds = Number.isFinite(syncOffsetSec) ? syncOffsetSec : 0
  const delaySeconds = Number.isFinite(effectiveDelayMs)
    ? Math.max(0, effectiveDelayMs) / 1000
    : 0
  let seekTime = lyricTimeSeconds - offsetSeconds + delaySeconds
  if (!Number.isFinite(seekTime)) return null
  if (seekTime < 0) seekTime = 0
  if (Number.isFinite(durationSeconds) && durationSeconds > 0 && seekTime > durationSeconds) {
    seekTime = durationSeconds
  }
  return seekTime
}

export function isBraccatoViewVisible({
  documentVisible,
  surfaceActive,
  viewport
}: BraccatoVisibilityInput): boolean {
  if (!documentVisible || !surfaceActive || !viewport) return false
  return viewport.clientWidth > 0 && viewport.clientHeight > 0
}

export function buildBraccatoTickOptions({
  eventCreationTime,
  isPlaying,
  playbackRate
}: BraccatoTickInput): TickOptions {
  return {
    eventCreationTime,
    isPlaying,
    smoothScroll: true,
    globalLyricOffset: 0,
    lyricOffset: 0,
    richsyncOffsetTrim: 0,
    lineOffsetTrim: 0,
    passiveScrollEnabled: false,
    playbackRate
  }
}
