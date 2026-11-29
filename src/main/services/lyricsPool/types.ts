import type {
  LyricsPayload,
  LyricsPoolFetcherId,
  LyricsPoolSourceKey,
  LyricsTrackQuery
} from '../../../types/lyrics'

export interface PoolFetchResponse {
  ok: boolean
  status: number
  json: () => Promise<unknown>
  text: () => Promise<string>
}

export interface PoolFetchInit {
  method?: 'GET' | 'POST'
  signal?: AbortSignal
  headers?: Record<string, string>
  body?: string
}

export type PoolFetch = (url: string, init: PoolFetchInit) => Promise<PoolFetchResponse>

export const defaultPoolFetch: PoolFetch = (url, init) =>
  fetch(url, init) as unknown as Promise<PoolFetchResponse>

export interface PoolFetchContext {
  signal: AbortSignal
  timeoutMs: number
  forceRefresh: boolean
}

export interface PoolHitEntry {
  key: LyricsPoolSourceKey
  lyrics: LyricsPayload
}

export type PoolFetchResult =
  | { kind: 'hit'; entries: PoolHitEntry[] }
  | { kind: 'miss'; message?: string }
  | { kind: 'unsupported'; message: string }
  | { kind: 'error'; message: string }
  | { kind: 'timeout' }

export interface LyricsPoolFetcher {
  id: LyricsPoolFetcherId
  fetch: (query: LyricsTrackQuery, context: PoolFetchContext) => Promise<PoolFetchResult>
}

export function extractPoolVideoId(query: Pick<LyricsTrackQuery, 'path' | 'videoId'>): string | null {
  const explicit = query.videoId?.trim()
  if (explicit && /^[A-Za-z0-9_-]{6,}$/.test(explicit)) return explicit
  const match = query.path.match(/^(?:(?:youtube_music|youtube|ytmusic):\/\/+|ytm-)([A-Za-z0-9_-]{6,})/)
  return match?.[1] ?? null
}

export function isAbortError(error: unknown): boolean {
  return error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')
}

export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function hasWordTiming(lyrics: LyricsPayload): boolean {
  return lyrics.syncedLines.some((line) => (line.words?.length ?? 0) > 0)
}

export function stripWordTiming(lyrics: LyricsPayload): LyricsPayload {
  return {
    ...lyrics,
    syncedLines: lyrics.syncedLines.map((line) => {
      if (!line.words) return line
      const { words: _words, ...rest } = line
      return rest
    })
  }
}
