import { UNISON_DEFAULT_BASE_URL, parseTtmlLyrics } from '../lyricsSorona'
import type { LyricsLine, LyricsPoolSourceKey, LyricsTrackQuery } from '../../../types/lyrics'
import { requestJson, isTransientStatus } from './http'
import { buildPlainPayload, buildSyncedPayload } from './lrcText'
import { defaultPoolFetch } from './types'
import { resolvePoolVideoId } from './youtubeSearch'
import type { LyricsPoolFetcher, PoolFetch } from './types'

export interface UnisonFetcherOptions {
  baseUrl?: string
  keyId?: string
  fetch?: PoolFetch
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function tokenCount(text: string): number {
  return text.split(/\s+/).filter(Boolean).length
}

function classifyGranularity(lines: LyricsLine[]): 'syllable' | 'word' | 'line' {
  let timedLines = 0
  let subWordLines = 0
  for (const line of lines) {
    if (!line.words || line.words.length === 0) continue
    timedLines += 1
    if (line.words.length > tokenCount(line.text)) subWordLines += 1
  }
  if (timedLines === 0) return 'line'
  return subWordLines > 0 ? 'syllable' : 'word'
}

function stripMarkup(value: string): string {
  return value
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
}

function buildUrl(baseUrl: string, query: LyricsTrackQuery, videoId: string): string {
  const params = new URLSearchParams()
  params.set('v', videoId)
  params.set('song', query.title)
  params.set('artist', query.artist)
  if (typeof query.durationSeconds === 'number' && query.durationSeconds > 0) {
    params.set('duration', String(Math.round(query.durationSeconds)))
  }
  if (query.album) params.set('album', query.album)
  return `${baseUrl.replace(/\/+$/, '')}/lyrics?${params.toString()}`
}

export function createUnisonFetcher(options: UnisonFetcherOptions = {}): LyricsPoolFetcher {
  const fetchImpl = options.fetch ?? defaultPoolFetch
  const baseUrl = options.baseUrl ?? UNISON_DEFAULT_BASE_URL
  const keyId = options.keyId?.trim() || null

  return {
    id: 'unison',
    async fetch(query, context) {
      const videoId = await resolvePoolVideoId(query, fetchImpl, context.signal)
      if (context.signal.aborted) return { kind: 'timeout' }
      if (!videoId) return { kind: 'unsupported', message: 'Unison needs a YouTube Music match' }

      const headers: Record<string, string> = { Accept: 'application/json' }
      if (keyId) headers['x-key-id'] = keyId

      const response = await requestJson(fetchImpl, buildUrl(baseUrl, query, videoId), {
        signal: context.signal,
        headers
      })
      if (response.kind === 'aborted') return { kind: 'timeout' }
      if (response.kind === 'network_error') return { kind: 'error', message: response.message }
      if (response.kind === 'invalid_payload') return { kind: 'error', message: 'Unison returned an unreadable response' }
      if (response.kind === 'http_error') {
        return isTransientStatus(response.status)
          ? { kind: 'error', message: `Unison responded with ${response.status}` }
          : { kind: 'miss' }
      }

      if (!isRecord(response.body) || !isRecord(response.body.data)) return { kind: 'miss' }
      const raw = response.body.data.lyrics
      if (typeof raw !== 'string' || raw.trim().length === 0) return { kind: 'miss' }

      const lines = raw.includes('<p') ? parseTtmlLyrics(raw) : []
      if (lines.length > 0) {
        const granularity = classifyGranularity(lines)
        const key: LyricsPoolSourceKey = granularity === 'syllable'
          ? 'unison-richsynced'
          : granularity === 'word'
            ? 'unison-wordsynced'
            : 'unison-synced'
        const payload = buildSyncedPayload('unison', 'unison', key, lines)
        return payload ? { kind: 'hit', entries: [{ key, lyrics: payload }] } : { kind: 'miss' }
      }

      const plain = buildPlainPayload('unison', 'unison', 'unison-plain', raw.includes('<') ? stripMarkup(raw) : raw)
      return plain ? { kind: 'hit', entries: [{ key: 'unison-plain', lyrics: plain }] } : { kind: 'miss' }
    }
  }
}
