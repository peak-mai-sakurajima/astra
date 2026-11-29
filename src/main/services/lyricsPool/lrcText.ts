import type { LyricsLine, LyricsPayload, LyricsProvider, LyricsSource } from '../../../types/lyrics'
import { createEnhancedLrc } from '../lyricsSorona'

export function toPlainLines(lines: LyricsLine[]): string | null {
  const text = lines
    .filter((line) => line.kind !== 'silence' && line.text.trim().length > 0)
    .map((line) => line.text.trim())
    .join('\n')
  return text.length > 0 ? text : null
}

export function buildSyncedPayload(
  source: LyricsSource,
  provider: LyricsProvider,
  sourceKey: string,
  lines: LyricsLine[]
): LyricsPayload | null {
  if (lines.length === 0) return null
  return {
    source,
    sourceKey,
    provider,
    format: 'lrc',
    plainLyrics: toPlainLines(lines),
    syncedLyrics: createEnhancedLrc(lines),
    syncedLines: lines
  }
}

export function buildPlainPayload(
  source: LyricsSource,
  provider: LyricsProvider,
  sourceKey: string,
  text: string
): LyricsPayload | null {
  const normalized = text.replace(/\r\n?/g, '\n').trim()
  if (!normalized) return null
  return {
    source,
    sourceKey,
    provider,
    format: 'plain',
    plainLyrics: normalized,
    syncedLyrics: null,
    syncedLines: []
  }
}
