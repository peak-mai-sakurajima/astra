import type { LyricsPoolSourceKey } from '../../../types/lyrics'
import type { LrclibLookupResult } from '../lyricsLrclib'
import { buildPlainPayload } from './lrcText'
import { hasWordTiming, stripWordTiming } from './types'
import type { LyricsPoolFetcher, PoolHitEntry } from './types'

export interface LrclibFetcherLookup {
  lookup: (
    query: Parameters<LyricsPoolFetcher['fetch']>[0],
    lookupKey: string,
    options?: { forceRefresh?: boolean }
  ) => Promise<LrclibLookupResult>
}

function lookupKeyFor(query: Parameters<LyricsPoolFetcher['fetch']>[0]): string {
  return [query.title, query.artist, query.album ?? '', query.durationSeconds ?? ''].join('\u0000')
}

export function createLrclibFetcher(coordinator: LrclibFetcherLookup): LyricsPoolFetcher {
  return {
    id: 'lrclib',
    async fetch(query, context) {
      const result = await coordinator.lookup(query, lookupKeyFor(query), { forceRefresh: context.forceRefresh })
      if (result.status === 'not_found') return { kind: 'miss' }
      if (result.status === 'provider_unavailable') return { kind: 'error', message: 'LRCLIB is temporarily unavailable' }
      if (result.status === 'transient_error') return { kind: 'error', message: result.message }

      const entries: PoolHitEntry[] = []
      if (result.lyrics.syncedLines.length > 0) {
        if (hasWordTiming(result.lyrics)) {
          const richKey: LyricsPoolSourceKey = 'lrclib-richsynced'
          entries.push({
            key: richKey,
            lyrics: { ...result.lyrics, source: 'lrclib', provider: 'lrclib', sourceKey: richKey }
          })
        }
        const key: LyricsPoolSourceKey = 'lrclib-synced'
        entries.push({
          key,
          lyrics: { ...stripWordTiming(result.lyrics), source: 'lrclib', provider: 'lrclib', sourceKey: key }
        })
      }
      const plainText = result.lyrics.plainLyrics
      if (plainText) {
        const plain = buildPlainPayload('lrclib', 'lrclib', 'lrclib-plain', plainText)
        if (plain) entries.push({ key: 'lrclib-plain', lyrics: plain })
      }
      return entries.length > 0 ? { kind: 'hit', entries } : { kind: 'miss' }
    }
  }
}
