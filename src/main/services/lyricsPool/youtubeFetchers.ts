import type { LyricsLine } from '../../../types/lyrics'
import { callInnertube, describeInnertubeFailure, findNestedValue } from './innertube'
import { isTransientStatus, requestText } from './http'
import { buildPlainPayload, buildSyncedPayload } from './lrcText'
import { defaultPoolFetch } from './types'
import { resolvePoolVideoId } from './youtubeSearch'
import type { LyricsPoolFetcher, PoolFetch } from './types'

export interface YoutubeFetcherOptions {
  fetch?: PoolFetch
}

interface CaptionTrack {
  baseUrl: string
  languageCode: string
  kind: string | null
}

const MIN_CAPTION_LINES = 4
const MIN_PLAIN_LYRICS_LENGTH = 24

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readCaptionTracks(body: unknown): CaptionTrack[] {
  const tracks = findNestedValue(body, 'captionTracks')
  if (!Array.isArray(tracks)) return []
  const result: CaptionTrack[] = []
  for (const entry of tracks) {
    if (!isRecord(entry)) continue
    if (typeof entry.baseUrl !== 'string' || typeof entry.languageCode !== 'string') continue
    result.push({
      baseUrl: entry.baseUrl,
      languageCode: entry.languageCode,
      kind: typeof entry.kind === 'string' ? entry.kind : null
    })
  }
  return result
}

function pickCaptionTrack(tracks: CaptionTrack[]): CaptionTrack | null {
  const manual = tracks.filter((track) => track.kind !== 'asr')
  if (manual.length === 0) return null
  return manual.find((track) => track.languageCode.toLowerCase().startsWith('en')) ?? manual[0]
}

export function parseJson3Captions(raw: string): LyricsLine[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return []
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.events)) return []
  const lines: LyricsLine[] = []
  for (const event of parsed.events) {
    if (!isRecord(event) || !Array.isArray(event.segs)) continue
    const start = typeof event.tStartMs === 'number' ? Math.max(0, Math.floor(event.tStartMs)) : null
    if (start === null) continue
    const text = event.segs
      .map((segment) => (isRecord(segment) && typeof segment.utf8 === 'string' ? segment.utf8 : ''))
      .join('')
      .replace(/\s+/g, ' ')
      .trim()
    if (!text) continue
    const duration = typeof event.dDurationMs === 'number' && event.dDurationMs > 0 ? Math.floor(event.dDurationMs) : null
    lines.push({
      timestampMs: start,
      ...(duration !== null ? { endTimestampMs: start + duration } : {}),
      text
    })
  }
  lines.sort((left, right) => left.timestampMs - right.timestampMs)
  return lines
}

export function createYoutubeCaptionsFetcher(options: YoutubeFetcherOptions = {}): LyricsPoolFetcher {
  const fetchImpl = options.fetch ?? defaultPoolFetch
  return {
    id: 'youtube-captions',
    async fetch(query, context) {
      const videoId = await resolvePoolVideoId(query, fetchImpl, context.signal)
      if (context.signal.aborted) return { kind: 'timeout' }
      if (!videoId) return { kind: 'unsupported', message: 'No matching YouTube video found' }

      const player = await callInnertube(fetchImpl, 'ANDROID', 'player', { videoId, contentCheckOk: true, racyCheckOk: true }, context.signal)
      if (player.kind === 'aborted') return { kind: 'timeout' }
      const failure = describeInnertubeFailure(player)
      if (failure) return { kind: 'error', message: failure }
      if (player.kind !== 'ok') return { kind: 'miss' }

      const track = pickCaptionTrack(readCaptionTracks(player.body))
      if (!track) return { kind: 'miss', message: 'No published captions' }

      const url = new URL(track.baseUrl)
      url.searchParams.set('fmt', 'json3')
      const captions = await requestText(fetchImpl, url.toString(), { signal: context.signal })
      if (captions.kind === 'aborted') return { kind: 'timeout' }
      if (captions.kind === 'network_error') return { kind: 'error', message: captions.message }
      if (captions.kind === 'http_error' && isTransientStatus(captions.status)) {
        return { kind: 'error', message: `YouTube Captions responded with ${captions.status}` }
      }
      if (captions.kind !== 'ok') return { kind: 'miss' }

      const lines = parseJson3Captions(captions.body)
      if (lines.length < MIN_CAPTION_LINES) return { kind: 'miss' }
      const payload = buildSyncedPayload('youtube', 'youtube', 'yt-captions', lines)
      return payload ? { kind: 'hit', entries: [{ key: 'yt-captions', lyrics: payload }] } : { kind: 'miss' }
    }
  }
}

function findLyricsBrowseId(body: unknown): string | null {
  const tabs = findNestedValue(body, 'tabs')
  if (!Array.isArray(tabs)) return null
  for (const tab of tabs) {
    const browseId = findNestedValue(tab, 'browseId')
    if (typeof browseId === 'string' && browseId.startsWith('MPLY')) return browseId
  }
  return null
}

function readLyricsText(body: unknown): string | null {
  const shelf = findNestedValue(body, 'musicDescriptionShelfRenderer')
  if (!isRecord(shelf) || !isRecord(shelf.description) || !Array.isArray(shelf.description.runs)) return null
  const text = shelf.description.runs
    .map((run) => (isRecord(run) && typeof run.text === 'string' ? run.text : ''))
    .join('')
    .trim()
  return text.length >= MIN_PLAIN_LYRICS_LENGTH ? text : null
}

export function createYoutubeLyricsFetcher(options: YoutubeFetcherOptions = {}): LyricsPoolFetcher {
  const fetchImpl = options.fetch ?? defaultPoolFetch
  return {
    id: 'youtube-lyrics',
    async fetch(query, context) {
      const videoId = await resolvePoolVideoId(query, fetchImpl, context.signal)
      if (context.signal.aborted) return { kind: 'timeout' }
      if (!videoId) return { kind: 'unsupported', message: 'No matching YouTube Music track found' }

      const next = await callInnertube(fetchImpl, 'WEB_REMIX', 'next', { videoId, isAudioOnly: true }, context.signal)
      if (next.kind === 'aborted') return { kind: 'timeout' }
      const nextFailure = describeInnertubeFailure(next)
      if (nextFailure) return { kind: 'error', message: nextFailure }
      if (next.kind !== 'ok') return { kind: 'miss' }

      const browseId = findLyricsBrowseId(next.body)
      if (!browseId) return { kind: 'miss', message: 'YouTube Music has no lyrics tab for this track' }

      const browse = await callInnertube(fetchImpl, 'WEB_REMIX', 'browse', { browseId }, context.signal)
      if (browse.kind === 'aborted') return { kind: 'timeout' }
      const browseFailure = describeInnertubeFailure(browse)
      if (browseFailure) return { kind: 'error', message: browseFailure }
      if (browse.kind !== 'ok') return { kind: 'miss' }

      const text = readLyricsText(browse.body)
      if (!text) return { kind: 'miss' }
      const payload = buildPlainPayload('youtube', 'youtube', 'yt-lyrics', text)
      return payload ? { kind: 'hit', entries: [{ key: 'yt-lyrics', lyrics: payload }] } : { kind: 'miss' }
    }
  }
}
