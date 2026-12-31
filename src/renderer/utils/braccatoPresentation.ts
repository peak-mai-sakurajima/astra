import type { Lyric, LyricPart } from '@braccato/types'
import { LYRICS_POST_LINE_HOLD_MS } from './lyricsPresentation.ts'
import type { LyricsLine, LyricsTranslation } from '../../types/lyrics'

export const LYRICS_INSTRUMENTAL_GAP_THRESHOLD_MS = 1_400

function isValidTimestamp(value: number): boolean {
  return Number.isFinite(value) && value >= 0
}

function isRenderableCue(line: LyricsLine): boolean {
  return isValidTimestamp(line.timestampMs) && (line.kind === 'silence' || line.text.trim().length > 0)
}

function buildParts(line: LyricsLine, lineStartMs: number, lineEndMs: number): LyricPart[] | undefined {
  if (!line.words || line.words.length === 0) return undefined

  const parts: LyricPart[] = []
  const wordCount = line.words.length

  for (let index = 0; index < wordCount; index += 1) {
    const word = line.words[index]
    if (!isValidTimestamp(word.timestampMs) || word.text.length === 0) continue

    const startTimeMs = Math.max(lineStartMs, word.timestampMs)
    const nextWord = line.words[index + 1]

    let durationMs: number
    if (typeof word.durationMs === 'number' && word.durationMs > 0) {
      durationMs = word.durationMs
    } else if (nextWord && isValidTimestamp(nextWord.timestampMs)) {
      const nextStartMs = Math.max(startTimeMs, nextWord.timestampMs)
      durationMs = Math.max(1, nextStartMs - startTimeMs)
    } else {
      if (typeof line.endTimestampMs === 'number' && line.endTimestampMs > startTimeMs) {
        durationMs = Math.max(1, line.endTimestampMs - startTimeMs)
      } else {
        const rawGap = Math.max(1, lineEndMs - startTimeMs)
        const avgWordDuration = index > 0
          ? Math.round((startTimeMs - lineStartMs) / index)
          : 500
        const maxNaturalDuration = Math.max(400, Math.min(1000, Math.round(avgWordDuration * 1.2)))
        durationMs = rawGap >= maxNaturalDuration * 1.4 ? maxNaturalDuration : rawGap
      }
    }

    parts.push({ startTimeMs, words: word.text, durationMs })
  }

  return parts.length > 0 ? parts : undefined
}

const CJK_PATTERN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u

interface TimingSegment {
  words: string
  weight: number
}

function segmentLineText(text: string): TimingSegment[] {
  const segments: TimingSegment[] = []
  for (const token of text.match(/\s+|\S+/gu) ?? []) {
    if (/^\s+$/u.test(token)) {
      segments.push({ words: token, weight: 0 })
      continue
    }
    if (CJK_PATTERN.test(token)) {
      for (const grapheme of Array.from(token)) {
        segments.push({ words: grapheme, weight: 1 })
      }
      continue
    }
    segments.push({ words: token, weight: Array.from(token).length })
  }
  return segments
}

function buildApproximateParts(
  text: string,
  startTimeMs: number,
  durationMs: number
): LyricPart[] | undefined {
  const segments = segmentLineText(text)
  const totalWeight = segments.reduce((sum, segment) => sum + segment.weight, 0)
  if (totalWeight === 0 || durationMs < totalWeight) return undefined

  const parts: LyricPart[] = []
  let cursorMs = startTimeMs
  let remainingMs = durationMs
  let remainingWeight = totalWeight

  for (const segment of segments) {
    if (segment.weight === 0) {
      parts.push({ startTimeMs: cursorMs, words: segment.words, durationMs: 0 })
      continue
    }

    const segmentDurationMs = remainingWeight === segment.weight
      ? remainingMs
      : Math.max(
          1,
          Math.min(
            remainingMs - (remainingWeight - segment.weight),
            Math.round((remainingMs * segment.weight) / remainingWeight)
          )
        )
    parts.push({ startTimeMs: cursorMs, words: segment.words, durationMs: segmentDurationMs })
    cursorMs += segmentDurationMs
    remainingMs -= segmentDurationMs
    remainingWeight -= segment.weight
  }

  return parts
}


export interface BraccatoPresentationOptions {
  translationLanguagePriority?: readonly string[]
  approximateWordTiming?: boolean
}

export function selectLyricsTranslation(
  line: LyricsLine,
  translationLanguagePriority: readonly string[] = []
): LyricsTranslation | null {
  const entries = (line.translations ?? []).filter((translation) => (
    translation.lang.trim().length > 0 && translation.text.trim().length > 0
  ))
  if (entries.length === 0) return null

  for (const language of translationLanguagePriority) {
    const normalized = language.trim().toLowerCase()
    if (normalized.length === 0) continue
    const exactMatch = entries.find((entry) => entry.lang.trim().toLowerCase() === normalized)
    if (exactMatch) return exactMatch
    const base = normalized.split('-')[0]
    if (base) {
      const baseMatch = entries.find((entry) => entry.lang.trim().toLowerCase().split('-')[0] === base)
      if (baseMatch) return baseMatch
    }
  }

  return entries[0]
}

function buildTranslationFields(
  line: LyricsLine,
  translationLanguagePriority: readonly string[]
): Pick<Lyric, 'translation' | 'translations'> {
  const entries = (line.translations ?? []).filter((translation) => (
    translation.lang.trim().length > 0 && translation.text.trim().length > 0
  ))
  if (entries.length === 0) return {}

  const primary = selectLyricsTranslation(line, translationLanguagePriority) ?? entries[0]
  const translations: Record<string, string> = {}
  for (const entry of entries) {
    translations[entry.lang] = entry.text
  }

  return {
    translation: { text: primary.text, lang: primary.lang },
    translations,
  }
}

export function renderableLyrics(lines: LyricsLine[]): LyricsLine[] {
  return lines.filter(isRenderableCue)
}

function lastWordStartMs(line: LyricsLine): number | null {
  if (!line.words || line.words.length === 0) return null
  let latest = Number.NEGATIVE_INFINITY
  for (const word of line.words) {
    if (isValidTimestamp(word.timestampMs) && word.timestampMs > latest) {
      latest = word.timestampMs
    }
  }
  return Number.isFinite(latest) ? latest : null
}

function resolveLineEndMs(line: LyricsLine, nextLine: LyricsLine | undefined): number {
  const fallbackEndMs = nextLine
    ? nextLine.timestampMs
    : line.timestampMs + LYRICS_POST_LINE_HOLD_MS
  const declaredEndValue = line.endTimestampMs
  if (typeof declaredEndValue !== 'number' || !Number.isFinite(declaredEndValue)) {
    return fallbackEndMs
  }

  const declaredEndMs = Math.round(declaredEndValue)
  const latestWordStartMs = lastWordStartMs(line)
  if (declaredEndMs <= line.timestampMs) return fallbackEndMs
  if (latestWordStartMs !== null && declaredEndMs <= latestWordStartMs) return fallbackEndMs
  if (declaredEndMs > fallbackEndMs) return fallbackEndMs
  return declaredEndMs
}

export function toBraccatoLyrics(
  lines: LyricsLine[],
  options: BraccatoPresentationOptions = {}
): Lyric[] {
  const cues = renderableLyrics(lines)
  const translationLanguagePriority = options.translationLanguagePriority ?? []
  const lyrics: Lyric[] = []

  for (let index = 0; index < cues.length; index += 1) {
    const line = cues[index]
    const nextLine = cues[index + 1]
    const endTimeMs = resolveLineEndMs(line, nextLine)
    const durationMs = Math.max(1, endTimeMs - line.timestampMs)

    if (line.kind === 'silence') {
      lyrics.push({
        startTimeMs: line.timestampMs,
        words: line.text,
        durationMs,
        isInstrumental: true,
      })
      continue
    }

    const parts = buildParts(line, line.timestampMs, endTimeMs)
      ?? (options.approximateWordTiming
        ? buildApproximateParts(line.text, line.timestampMs, durationMs)
        : undefined)

    let lineDurationMs = durationMs
    if (parts && parts.length > 0) {
      const lastPart = parts[parts.length - 1]
      const vocalEndMs = lastPart.startTimeMs + lastPart.durationMs
      if (endTimeMs - vocalEndMs > 1000) {
        lineDurationMs = Math.max(1, vocalEndMs + 400 - line.timestampMs)
      }
    } else if (typeof line.endTimestampMs === 'number' && line.endTimestampMs > line.timestampMs) {
      lineDurationMs = Math.max(1, line.endTimestampMs - line.timestampMs)
    }

    lyrics.push({
      startTimeMs: line.timestampMs,
      words: line.text,
      durationMs: lineDurationMs,
      ...(parts ? { parts } : {}),
      ...buildTranslationFields(line, translationLanguagePriority),
    })

    const nextLineStartMs = nextLine?.timestampMs
    const instrumentalStartMs = line.timestampMs + lineDurationMs
    const instrumentalDurationMs = typeof nextLineStartMs === 'number'
      ? nextLineStartMs - instrumentalStartMs
      : 0
    if (
      nextLine?.kind !== 'silence' &&
      instrumentalDurationMs >= LYRICS_INSTRUMENTAL_GAP_THRESHOLD_MS
    ) {
      lyrics.push({
        startTimeMs: instrumentalStartMs,
        words: '',
        durationMs: instrumentalDurationMs,
        isInstrumental: true,
      })
    }
  }

  return lyrics
}

export function buildSynthesizedTimedRomanization(
  text: string,
  sourceParts?: LyricPart[]
): LyricPart[] | null {
  if (!sourceParts || sourceParts.length === 0) return null
  const words = text.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return null
  if (words.length === sourceParts.length) {
    return words.map((w, i) => ({
      words: i < words.length - 1 ? `${w} ` : w,
      startTimeMs: sourceParts[i].startTimeMs,
      durationMs: sourceParts[i].durationMs,
      isBackground: sourceParts[i].isBackground
    }))
  }
  // Partition words monotonically across sourceParts so every bucket splits its own span cleanly.
  const buckets: string[][] = Array.from({ length: sourceParts.length }, () => [])
  for (let i = 0; i < words.length; i += 1) {
    const srcIdx = Math.min(sourceParts.length - 1, Math.floor((i * sourceParts.length) / words.length))
    buckets[srcIdx].push(words[i])
  }

  const timed: LyricPart[] = []
  let emitted = 0
  for (let srcIdx = 0; srcIdx < sourceParts.length; srcIdx += 1) {
    const bucket = buckets[srcIdx]
    if (bucket.length === 0) continue
    const src = sourceParts[srcIdx]
    const srcDuration = src.durationMs || 0
    for (let subIdx = 0; subIdx < bucket.length; subIdx += 1) {
      const startOffset = Math.round((srcDuration * subIdx) / bucket.length)
      const endOffset = Math.round((srcDuration * (subIdx + 1)) / bucket.length)
      timed.push({
        words: emitted < words.length - 1 ? `${bucket[subIdx]} ` : bucket[subIdx],
        startTimeMs: src.startTimeMs + startOffset,
        durationMs: Math.max(0, endOffset - startOffset),
        isBackground: src.isBackground
      })
      emitted += 1
    }
  }
  return timed
}
