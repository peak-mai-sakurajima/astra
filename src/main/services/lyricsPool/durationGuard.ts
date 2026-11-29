import type { LyricsLine, LyricsPayload, LyricsTrackQuery } from '../../../types/lyrics'

export const DURATION_TOLERANCE_MIN_MS = 10_000
export const DURATION_TOLERANCE_RATIO = 0.08

function lineEndMs(line: LyricsLine): number {
  let end = Math.max(line.timestampMs, line.endTimestampMs ?? 0)
  if (line.words) {
    for (const word of line.words) {
      end = Math.max(end, word.timestampMs + (word.durationMs ?? 0))
    }
  }
  return end
}

export function getLyricsSpanMs(lyrics: LyricsPayload): { firstMs: number; lastMs: number } | null {
  let firstMs = Number.POSITIVE_INFINITY
  let lastMs = 0
  let counted = 0
  for (const line of lyrics.syncedLines) {
    if (line.kind === 'silence') continue
    counted += 1
    firstMs = Math.min(firstMs, line.timestampMs)
    lastMs = Math.max(lastMs, line.timestampMs)
  }
  if (counted === 0) return null
  return { firstMs, lastMs }
}

export function isLyricsDurationPlausible(
  lyrics: LyricsPayload,
  query: Pick<LyricsTrackQuery, 'durationSeconds'>
): boolean {
  const durationSeconds = query.durationSeconds
  if (typeof durationSeconds !== 'number' || !Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    return true
  }
  const span = getLyricsSpanMs(lyrics)
  if (!span) return true

  const durationMs = durationSeconds * 1000
  const tolerance = Math.max(DURATION_TOLERANCE_MIN_MS, durationMs * DURATION_TOLERANCE_RATIO)
  if (span.firstMs > durationMs) return false
  if (span.lastMs > durationMs + tolerance) return false

  let hardEnd = 0
  for (const line of lyrics.syncedLines) {
    if (line.kind === 'silence') continue
    hardEnd = Math.max(hardEnd, lineEndMs(line))
  }
  return hardEnd <= durationMs + tolerance * 2
}
