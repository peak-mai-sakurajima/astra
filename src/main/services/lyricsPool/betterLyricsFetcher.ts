import { parseBinimumLyricsResponse, parseTtmlLyrics } from '../lyricsSorona'
import type { LyricsLine, LyricsPayload, LyricsPoolSourceKey, LyricsProvider, LyricsSource } from '../../../types/lyrics'
import { BETTER_LYRICS_API_BASE_URL, BetterLyricsTokenManager } from './betterLyricsToken'
import { isTransientStatus, requestJson } from './http'
import { buildSyncedPayload } from './lrcText'
import { defaultPoolFetch } from './types'
import type { LyricsPoolFetcher, PoolFetch, PoolHitEntry } from './types'

export const BETTER_LYRICS_TOKEN_HEADER = 'Authorization'

export interface BetterLyricsFetcherOptions {
  baseUrl?: string
  fetch?: PoolFetch
  tokens?: BetterLyricsTokenManager
}

type Family = 'blyrics' | 'musixmatch' | 'portato' | 'legato'

interface FamilyKeys {
  rich: LyricsPoolSourceKey | null
  line: LyricsPoolSourceKey | null
  source: LyricsSource
  provider: LyricsProvider
}

const FAMILY_KEYS: Record<Family, FamilyKeys> = {
  blyrics: { rich: 'bLyrics-richsynced', line: 'bLyrics-synced', source: 'blyrics', provider: 'blyrics' },
  musixmatch: { rich: 'musixmatch-richsync', line: 'musixmatch-synced', source: 'musixmatch', provider: 'musixmatch' },
  portato: { rich: 'portato-richsynced', line: null, source: 'qq', provider: 'qq' },
  legato: { rich: null, line: 'legato-synced', source: 'kugou', provider: 'kugou' }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function resolveFamily(body: Record<string, unknown>): Family {
  const label = [body.source, body.provider, body.type, body.origin]
    .filter((value): value is string => typeof value === 'string')
    .join(' ')
    .toLowerCase()
  if (label.includes('musixmatch')) return 'musixmatch'
  if (label.includes('legato') || label.includes('kugou')) return 'legato'
  if (label.includes('portato') || label.includes('qq')) return 'portato'
  return 'blyrics'
}

function parseBody(body: Record<string, unknown>): LyricsLine[] {
  if (typeof body.ttml === 'string') {
    const lines = parseTtmlLyrics(body.ttml)
    if (lines.length > 0) return lines
  }
  const parsed = parseBinimumLyricsResponse(body)
  return parsed?.syncedLines ?? []
}

function hasWords(lines: LyricsLine[]): boolean {
  return lines.some((line) => (line.words?.length ?? 0) > 0)
}

function toLineOnly(lines: LyricsLine[]): LyricsLine[] {
  return lines.map((line) => {
    if (!line.words) return line
    const { words: _words, ...rest } = line
    return rest
  })
}

export function resolveBetterLyricsEntry(body: Record<string, unknown>): PoolHitEntry | null {
  const lines = parseBody(body)
  if (lines.length === 0) return null
  const family = resolveFamily(body)
  const keys = FAMILY_KEYS[family]
  const rich = hasWords(lines)

  let key: LyricsPoolSourceKey | null
  let usable = lines
  if (rich && keys.rich) {
    key = keys.rich
  } else if (keys.line) {
    key = keys.line
    usable = toLineOnly(lines)
  } else {
    key = null
  }
  if (!key) return null

  const payload: LyricsPayload | null = buildSyncedPayload(keys.source, keys.provider, key, usable)
  return payload ? { key, lyrics: payload } : null
}

function buildUrl(baseUrl: string, query: Parameters<LyricsPoolFetcher['fetch']>[0]): string {
  const params = new URLSearchParams()
  params.set('s', query.title)
  params.set('a', query.artist)
  if (typeof query.durationSeconds === 'number' && query.durationSeconds > 0) {
    params.set('d', String(Math.round(query.durationSeconds)))
  }
  if (query.album) params.set('al', query.album)
  return `${baseUrl.replace(/\/+$/, '')}/getLyrics?${params.toString()}`
}

export function createBetterLyricsFetcher(options: BetterLyricsFetcherOptions = {}): LyricsPoolFetcher {
  const fetchImpl = options.fetch ?? defaultPoolFetch
  const baseUrl = options.baseUrl ?? BETTER_LYRICS_API_BASE_URL
  const tokens = options.tokens ?? new BetterLyricsTokenManager({ fetch: fetchImpl })

  const request = async (
    url: string,
    signal: AbortSignal,
    token: string | null
  ) => {
    const headers: Record<string, string> = { Accept: 'application/json' }
    if (token) headers[BETTER_LYRICS_TOKEN_HEADER] = `Bearer ${token}`
    return requestJson(fetchImpl, url, { signal, headers })
  }

  return {
    id: 'better-lyrics',
    async fetch(query, context) {
      const url = buildUrl(baseUrl, query)
      const peekedToken = context.forceRefresh ? null : tokens.peek()
      let response = await request(url, context.signal, peekedToken?.kind === 'token' ? peekedToken.value : null)

      if (response.kind === 'http_error' && (response.status === 401 || response.status === 403)) {
        tokens.invalidate()
        const refreshed = await tokens.get(true)
        if (refreshed.kind !== 'token') {
          return {
            kind: 'unsupported',
            message: refreshed.kind === 'failed'
              ? 'Better Lyrics access token could not be obtained'
              : 'Better Lyrics requires an access token'
          }
        }
        response = await request(url, context.signal, refreshed.value)
        if (response.kind === 'http_error' && (response.status === 401 || response.status === 403)) {
          return { kind: 'unsupported', message: 'Better Lyrics rejected the access token' }
        }
      }

      if (response.kind === 'aborted') return { kind: 'timeout' }
      if (response.kind === 'network_error') return { kind: 'error', message: response.message }
      if (response.kind === 'invalid_payload') return { kind: 'error', message: 'Better Lyrics returned an unreadable response' }
      if (response.kind === 'http_error') {
        return isTransientStatus(response.status)
          ? { kind: 'error', message: `Better Lyrics responded with ${response.status}` }
          : { kind: 'miss' }
      }
      if (!isRecord(response.body)) return { kind: 'miss' }

      const entry = resolveBetterLyricsEntry(response.body)
      return entry ? { kind: 'hit', entries: [entry] } : { kind: 'miss' }
    }
  }
}
