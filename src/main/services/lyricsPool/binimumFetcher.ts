import { BinimumLyricsClient, type SoronaFetch } from '../lyricsSorona'
import type { LyricsPoolFetcher } from './types'
import { hasWordTiming } from './types'

export interface BinimumFetcherOptions {
  client?: BinimumLyricsClient
  fetch?: SoronaFetch
  mirrors?: readonly string[]
  requestTimeoutMs?: number
}

export function createBinimumFetcher(options: BinimumFetcherOptions = {}): LyricsPoolFetcher {
  const client = options.client ?? new BinimumLyricsClient({
    fetch: options.fetch,
    mirrors: options.mirrors,
    requestTimeoutMs: options.requestTimeoutMs ?? 5_000
  })
  return {
    id: 'binimum',
    async fetch(query) {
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
  }
}
