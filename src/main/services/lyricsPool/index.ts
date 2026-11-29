import { LrclibLookupCoordinator, createLrclibClientConfig } from '../lyricsLrclib'
import { createBetterLyricsFetcher } from './betterLyricsFetcher'
import { BetterLyricsTokenManager } from './betterLyricsToken'
import { createBinimumFetcher } from './binimumFetcher'
import { createLrclibFetcher } from './lrclibFetcher'
import type { LrclibFetcherLookup } from './lrclibFetcher'
import { LyricsSourcePool } from './pool'
import { createUnisonFetcher } from './unisonFetcher'
import { createYoutubeCaptionsFetcher, createYoutubeLyricsFetcher } from './youtubeFetchers'
import type { PoolFetch } from './types'

export interface DefaultLyricsSourcePoolOptions {
  appVersion: string
  lrclibBaseUrl?: string
  lrclib?: LrclibFetcherLookup
  fetch?: PoolFetch
  unisonKeyId?: string
  betterLyricsToken?: string | null
  betterLyricsTokenEndpoint?: string
  now?: () => number
}

export function createDefaultLyricsSourcePool(options: DefaultLyricsSourcePoolOptions): LyricsSourcePool {
  const lrclib = options.lrclib ?? new LrclibLookupCoordinator(createLrclibClientConfig({
    appVersion: options.appVersion,
    baseUrl: options.lrclibBaseUrl,
    requestTimeoutMs: 5_000,
    now: options.now
  }))
  const tokens = new BetterLyricsTokenManager({
    fetch: options.fetch,
    staticToken: options.betterLyricsToken,
    endpoint: options.betterLyricsTokenEndpoint,
    now: options.now
  })

  return new LyricsSourcePool({
    now: options.now,
    fetchers: [
      createBetterLyricsFetcher({ fetch: options.fetch, tokens }),
      createUnisonFetcher({ fetch: options.fetch, keyId: options.unisonKeyId }),
      createBinimumFetcher({ fetch: options.fetch }),
      createYoutubeCaptionsFetcher({ fetch: options.fetch }),
      createLrclibFetcher(lrclib),
      createYoutubeLyricsFetcher({ fetch: options.fetch })
    ]
  })
}

export { LyricsSourcePool } from './pool'
export { isLyricsDurationPlausible } from './durationGuard'
export type { PoolResolveResult } from './pool'
