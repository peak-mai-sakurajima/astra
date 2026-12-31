import type { LyricsLine } from '../types/lyrics'
import { JAMEWI_TIMING } from '../types/jamewi.ts'

export interface JamewiTimedSpan {
  startUs: number
  endUs: number
  text: string
  startChar: number
  endChar: number
  isHeld: boolean
}

export interface JamewiCue {
  index: number
  startUs: number
  endUs: number
  text: string
  spans: JamewiTimedSpan[]
}

export type JamewiRow =
  | { kind: 'cue'; cueIndex: number }
  | { kind: 'pause'; fromUs: number; toUs: number }

export interface JamewiTimeline {
  cues: JamewiCue[]
  rows: JamewiRow[]
  cueRows: number[]
  latestEnds: number[]
  plainText: string | null
  isSong: boolean
}

export interface JamewiDemoTrack {
  id: string
  title: string
  artist: string
  durationSeconds: number
  initialPositionSeconds: number
  syncedLines: LyricsLine[]
  plainLyrics: string | null
}

/**
 * Underdamped spring unit step response copied from JAMeWi 1.2.1 karaoke.rs:
 * omega = 13.0, zeta = 0.62, settled by RISE_SECONDS = 0.65s.
 */
export function jamewiRiseResponse(elapsedSeconds: number): number {
  const { riseOmega, riseZeta, riseSeconds } = JAMEWI_TIMING
  if (!Number.isFinite(elapsedSeconds) || elapsedSeconds <= 0) return 0
  if (elapsedSeconds >= riseSeconds) return 1
  const wd = riseOmega * Math.sqrt(1 - riseZeta * riseZeta)
  const decay = Math.exp(-riseZeta * riseOmega * elapsedSeconds)
  return 1 - decay * (Math.cos(wd * elapsedSeconds) + ((riseZeta * riseOmega) / wd) * Math.sin(wd * elapsedSeconds))
}

function sanitizeCueText(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f]/g, ' ').trim()
}

/**
 * Builds a JAMeWi timeline from Astra LyricsLine[], enforcing monotonic non-overlapping
 * word spans (clearing spans on mismatch so lines safely highlight whole) and inserting
 * 3-dot pause rows for silences >= 2s.
 */
export function buildJamewiTimeline(
  lines: readonly LyricsLine[] | null | undefined,
  options: { durationSeconds?: number; plainLyrics?: string | null; isSong?: boolean } = {}
): JamewiTimeline | null {
  const isSong = options.isSong ?? true
  const rawLines = Array.isArray(lines) ? lines : []
  const fallbackPlain = typeof options.plainLyrics === 'string' && options.plainLyrics.trim()
    ? options.plainLyrics.trim()
    : null

  const sorted = rawLines
    .filter((line) => line && line.kind !== 'silence' && typeof line.text === 'string' && sanitizeCueText(line.text).length > 0 && Number.isFinite(line.timestampMs) && line.timestampMs >= 0)
    .slice()
    .sort((a, b) => a.timestampMs - b.timestampMs)

  if (sorted.length === 0) {
    if (!fallbackPlain) return null
    return {
      cues: [],
      rows: [],
      cueRows: [],
      latestEnds: [],
      plainText: fallbackPlain,
      isSong
    }
  }

  const maxDurationUs = typeof options.durationSeconds === 'number' && Number.isFinite(options.durationSeconds) && options.durationSeconds > 0
    ? Math.round(options.durationSeconds * 1_000_000)
    : null

  const cues: JamewiCue[] = []
  for (let i = 0; i < sorted.length; i++) {
    const line = sorted[i]
    const text = sanitizeCueText(line.text)
    if (text.length > 8192) continue

    const startUs = Math.round(line.timestampMs * 1000)
    const nextLine = sorted[i + 1]
    const nextStartUs = nextLine ? Math.round(nextLine.timestampMs * 1000) : null

    let endUs: number
    if (typeof line.endTimestampMs === 'number' && Number.isFinite(line.endTimestampMs) && line.endTimestampMs > line.timestampMs) {
      endUs = Math.round(line.endTimestampMs * 1000)
    } else if (nextStartUs !== null && nextStartUs > startUs) {
      endUs = nextStartUs
    } else if (maxDurationUs !== null && maxDurationUs > startUs) {
      endUs = Math.min(maxDurationUs, startUs + 5_000_000)
    } else {
      endUs = startUs + 4_000_000
    }

    if (endUs <= startUs) continue

    const spans: JamewiTimedSpan[] = []
    if (Array.isArray(line.words) && line.words.length > 0) {
      let lastTimeUs = startUs
      let cursor = 0
      let valid = true
      for (let wi = 0; wi < line.words.length; wi++) {
        const w = line.words[wi]
        if (!w || typeof w.text !== 'string' || !w.text.trim() || !Number.isFinite(w.timestampMs)) {
          valid = false
          break
        }
        const wStartUs = Math.max(startUs, Math.round(w.timestampMs * 1000))
        const nextW = line.words[wi + 1]
        const rawEndUs = typeof w.durationMs === 'number' && Number.isFinite(w.durationMs) && w.durationMs > 0
          ? wStartUs + Math.round(w.durationMs * 1000)
          : nextW && Number.isFinite(nextW.timestampMs) && nextW.timestampMs > w.timestampMs
            ? Math.round(nextW.timestampMs * 1000)
            : endUs
        const wEndUs = Math.min(endUs, rawEndUs)
        const tokenText = w.text.trim()
        const foundIdx = text.indexOf(tokenText, cursor)
        if (foundIdx < 0) {
          valid = false
          break
        }
        const startChar = foundIdx
        const endChar = foundIdx + tokenText.length

        if (wStartUs < lastTimeUs || wEndUs <= wStartUs || endChar <= startChar) {
          valid = false
          break
        }
        spans.push({
          startUs: wStartUs,
          endUs: wEndUs,
          text: text.slice(startChar, endChar),
          startChar,
          endChar,
          isHeld: (wEndUs - wStartUs) >= 420_000
        })
        lastTimeUs = wEndUs
        cursor = endChar
      }
      if (!valid) {
        spans.length = 0
      } else if (spans.length > 0) {
        // Clamp cue end to final word end if a long instrumental gap follows
        const lastWordEndUs = spans[spans.length - 1].endUs
        if (lastWordEndUs < endUs) {
          endUs = lastWordEndUs
        }
      }
    }

    cues.push({
      index: cues.length,
      startUs,
      endUs,
      text,
      spans
    })
  }

  if (cues.length === 0) {
    if (!fallbackPlain) return null
    return {
      cues: [],
      rows: [],
      cueRows: [],
      latestEnds: [],
      plainText: fallbackPlain,
      isSong
    }
  }

  const latestEnds: number[] = []
  const rows: JamewiRow[] = []
  const cueRows: number[] = []
  let maxEnd = 0

  for (let i = 0; i < cues.length; i++) {
    const cue = cues[i]
    if (i > 0 && isSong) {
      const prevEnd = latestEnds[i - 1]
      if (cue.startUs - prevEnd >= JAMEWI_TIMING.pauseUs) {
        rows.push({
          kind: 'pause',
          fromUs: prevEnd + JAMEWI_TIMING.pauseDelayUs,
          toUs: Math.max(prevEnd + JAMEWI_TIMING.pauseDelayUs + 1, cue.startUs - JAMEWI_TIMING.lineLeadUs)
        })
      }
    }
    cueRows.push(rows.length)
    rows.push({ kind: 'cue', cueIndex: i })
    maxEnd = Math.max(maxEnd, cue.endUs)
    latestEnds.push(maxEnd)
  }

  return {
    cues,
    rows,
    cueRows,
    latestEnds,
    plainText: fallbackPlain,
    isSong
  }
}

export function getJamewiFocusCueIndex(timeline: JamewiTimeline, posUs: number, leadUs = JAMEWI_TIMING.lineLeadUs): number {
  if (timeline.cues.length === 0) return -1

  // Never leave an active cue early (matches JAMeWi captions.rs display_focus_index)
  let past = 0
  for (let i = 0; i < timeline.cues.length; i++) {
    if (timeline.cues[i].startUs <= posUs) {
      past = i + 1
    } else {
      break
    }
  }
  for (let i = past - 1; i >= 0; i--) {
    if (timeline.latestEnds[i] <= posUs) break
    if (timeline.cues[i].endUs > posUs) {
      return i
    }
  }

  if (past < timeline.cues.length && timeline.cues[past].startUs - posUs <= leadUs) {
    return past
  }
  return Math.max(0, past - 1)
}

export function getJamewiRowAt(timeline: JamewiTimeline, posUs: number, leadUs = JAMEWI_TIMING.lineLeadUs): number {
  if (timeline.rows.length === 0) return -1
  const cueIdx = getJamewiFocusCueIndex(timeline, posUs, leadUs)
  if (cueIdx < 0) return -1
  const rowIdx = timeline.cueRows[cueIdx]
  const nextRow = timeline.rows[rowIdx + 1]
  if (nextRow && nextRow.kind === 'pause' && posUs >= nextRow.fromUs) {
    return rowIdx + 1
  }
  return rowIdx
}

export function getJamewiSpanVisual(
  span: JamewiTimedSpan,
  posUs: number,
  animate: boolean
): { progress: number; liftPx: number; scale: number; glow: number } {
  if (posUs < span.startUs) {
    return { progress: 0, liftPx: 0, scale: 1, glow: 0 }
  }
  const durationUs = Math.max(1, span.endUs - span.startUs)
  const progress = Math.max(0, Math.min(1, (posUs - span.startUs) / durationUs))
  if (!animate) {
    return { progress: 1, liftPx: 0, scale: 1, glow: 0 }
  }
  const elapsedS = (posUs - span.startUs) / 1_000_000
  const rise = jamewiRiseResponse(elapsedS)
  const liftPx = rise * 2.2
  let swell = 0
  if (span.isHeld) {
    const releaseAtS = (span.endUs - span.startUs) / 1_000_000 - 0.1
    if (elapsedS <= Math.max(0.05, releaseAtS)) {
      swell = Math.min(1, elapsedS / 0.28)
    } else {
      const releaseElapsed = elapsedS - Math.max(0.05, releaseAtS)
      swell = Math.max(0, 1 - releaseElapsed / JAMEWI_TIMING.releaseSeconds)
    }
  }
  return {
    progress,
    liftPx,
    scale: 1 + swell * JAMEWI_TIMING.swellScale * 0.45,
    glow: swell
  }
}

export function getJamewiPauseDotStates(fromUs: number, toUs: number, posUs: number): [number, number, number] {
  const span = Math.max(1, toUs - fromUs)
  const overall = Math.max(0, Math.min(1, (posUs - fromUs) / span))
  return [
    Math.max(0, Math.min(1, overall * 3)),
    Math.max(0, Math.min(1, overall * 3 - 1)),
    Math.max(0, Math.min(1, overall * 3 - 2))
  ]
}

export function createJamewiDemoTracks(): JamewiDemoTrack[] {
  return [
    {
      id: 'jamewi-demo-karaoke',
      title: 'Northern Glass (JAMeWi Demo)',
      artist: 'Dynamic Island Karaoke Sample',
      durationSeconds: 26,
      initialPositionSeconds: 4,
      plainLyrics: null,
      syncedLines: [
        {
          timestampMs: 0,
          endTimestampMs: 4200,
          text: 'Lanterns drift across the quiet bay',
          words: [
            { timestampMs: 0, durationMs: 800, text: 'Lanterns' },
            { timestampMs: 850, durationMs: 650, text: 'drift' },
            { timestampMs: 1550, durationMs: 550, text: 'across' },
            { timestampMs: 2150, durationMs: 350, text: 'the' },
            { timestampMs: 2550, durationMs: 650, text: 'quiet' },
            { timestampMs: 3250, durationMs: 950, text: 'bay' }
          ]
        },
        {
          timestampMs: 4500,
          endTimestampMs: 9200,
          text: 'Silver waves hold every spoken line',
          words: [
            { timestampMs: 4500, durationMs: 750, text: 'Silver' },
            { timestampMs: 5300, durationMs: 800, text: 'waves' },
            { timestampMs: 6150, durationMs: 700, text: 'hold' },
            { timestampMs: 6900, durationMs: 600, text: 'every' },
            { timestampMs: 7550, durationMs: 650, text: 'spoken' },
            { timestampMs: 8250, durationMs: 950, text: 'line' }
          ]
        },
        // Intentional 3.3s pause to demonstrate JAMeWi's 3-dot interlude countdown
        {
          timestampMs: 12500,
          endTimestampMs: 17000,
          text: 'Breathe the rhythm in the amber glow',
          words: [
            { timestampMs: 12500, durationMs: 750, text: 'Breathe' },
            { timestampMs: 13300, durationMs: 300, text: 'the' },
            { timestampMs: 13650, durationMs: 650, text: 'rhythm' },
            { timestampMs: 14350, durationMs: 350, text: 'in' },
            { timestampMs: 14750, durationMs: 350, text: 'the' },
            { timestampMs: 15150, durationMs: 750, text: 'amber' },
            { timestampMs: 15950, durationMs: 1050, text: 'glow' }
          ]
        },
        {
          timestampMs: 17400,
          endTimestampMs: 22000,
          text: 'Every syllable rises right on time'
        }
      ]
    },
    {
      id: 'jamewi-demo-plain',
      title: 'Paper Boats (Plain Lyrics)',
      artist: 'JAMeWi Untimed Preview',
      durationSeconds: 75,
      initialPositionSeconds: 0,
      syncedLines: [],
      plainLyrics: [
        'Fold the letter down to wing and sail',
        'Set it gently on the morning rain',
        'Every corner catches pale blue light',
        'Drifting slowly past the windowpane',
        '',
        'Nothing here requires a stopwatch beat',
        'Scroll the verses at your easy pace',
        'Click the lip above to tuck away',
        'Hover back to find the open space'
      ].join('\n')
    }
  ]
}
