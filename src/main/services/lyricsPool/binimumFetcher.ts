import {
  BinimumLyricsClient,
  parseBinimumLyricsResponse,
  type SoronaFetch
} from '../lyricsSorona'
import { isTransientStatus } from './http'
import type { LyricsPoolFetcher, PoolHitEntry } from './types'
import { defaultPoolFetch, hasWordTiming } from './types'

const ACTIVE_BINIMUM_BASE_URL = 'https://lyricsplus.binimum.org'

export interface BinimumFetcherOptions {
  client?: BinimumLyricsClient
  fetch?: SoronaFetch
  mirrors?: readonly string[]
  requestTimeoutMs?: number
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

async function fetchBinimumSource(
  baseUrl: string,
  sourceParam: 'apple' | 'qq',
  query: Parameters<LyricsPoolFetcher['fetch']>[0],
  fetchImpl: SoronaFetch,
  signal: AbortSignal
): Promise<{ status: 'hit'; body: Record<string, unknown> } | { status: 'miss' } | { status: 'error'; message: string }> {
  const params = new URLSearchParams()
  params.set('title', query.title)
  params.set('artist', query.artist)
  if (typeof query.durationSeconds === 'number' && Number.isFinite(query.durationSeconds) && query.durationSeconds > 0) {
    params.set('duration', String(Math.round(query.durationSeconds)))
  }
  params.set('source', sourceParam)
  const url = `${baseUrl.replace(/\/+$/, '')}/v2/lyrics/get?${params.toString()}`
  try {
    const response = await fetchImpl(url, { signal, headers: { Accept: 'application/json' } })
    if (!response.ok) {
      if (isTransientStatus(response.status)) {
        return { status: 'error', message: `BiniLyrics responded with ${response.status}` }
      }
      return { status: 'miss' }
    }
    const body = await response.json()
    return isRecord(body) ? { status: 'hit', body } : { status: 'miss' }
  } catch (error) {
    return { status: 'error', message: error instanceof Error ? error.message : String(error) }
  }
}

export function createBinimumFetcher(options: BinimumFetcherOptions = {}): LyricsPoolFetcher {
  const useCustomClient = Boolean(options.client || (options.mirrors && options.mirrors.length > 0))
  const client = useCustomClient
    ? (options.client ?? new BinimumLyricsClient({
      fetch: options.fetch,
      mirrors: options.mirrors,
      requestTimeoutMs: options.requestTimeoutMs ?? 5_000
    }))
    : null
  const fetchImpl: SoronaFetch = options.fetch ?? (defaultPoolFetch as unknown as SoronaFetch)

  return {
    id: 'binimum',
    async fetch(query, context) {
      if (client) {
        const outcome = await client.lookup(query)
        if (outcome.kind === 'transient_error') return { kind: 'error', message: outcome.message }
        if (outcome.kind === 'not_found') return { kind: 'miss' }
        const key = hasWordTiming(outcome.lyrics) ? 'binimum-richsynced' : 'binimum-synced'
        return {
          kind: 'hit',
          entries: [{
            key,
            lyrics: { ...outcome.lyrics, source: 'binimum', provider: 'binimum', sourceKey: key }
          }]
        }
      }

      if (!query.title.trim() || !query.artist.trim()) return { kind: 'miss' }

      // Query Apple (BiniLyrics) and QQ Music (Portato) in parallel against the live mirror,
      // skipping the retired prjktla.my.id mirror that returns HTTP 530.
      const [appleOutcome, qqOutcome] = await Promise.all([
        fetchBinimumSource(ACTIVE_BINIMUM_BASE_URL, 'apple', query, fetchImpl, context.signal),
        fetchBinimumSource(ACTIVE_BINIMUM_BASE_URL, 'qq', query, fetchImpl, context.signal)
      ])

      const entries: PoolHitEntry[] = []
      const errors: string[] = []

      if (appleOutcome.status === 'hit') {
        const parsed = parseBinimumLyricsResponse(appleOutcome.body)
        if (parsed) {
          const key = hasWordTiming(parsed) ? 'binimum-richsynced' : 'binimum-synced'
          entries.push({
            key,
            lyrics: { ...parsed, source: 'binimum', provider: 'binimum', sourceKey: key }
          })
        }
      } else if (appleOutcome.status === 'error') {
        errors.push(appleOutcome.message)
      }

      if (qqOutcome.status === 'hit') {
        const parsed = parseBinimumLyricsResponse(qqOutcome.body)
        if (parsed && hasWordTiming(parsed)) {
          entries.push({
            key: 'portato-richsynced',
            lyrics: { ...parsed, source: 'qq', provider: 'qq', sourceKey: 'portato-richsynced' }
          })
        }
      } else if (qqOutcome.status === 'error') {
        errors.push(qqOutcome.message)
      }

      if (entries.length > 0) return { kind: 'hit', entries }
      if (context.signal.aborted) return { kind: 'timeout' }
      if (errors.length > 0) return { kind: 'error', message: errors.join('; ') }
      return { kind: 'miss' }
    }
  }
}
