import {
  LYRICS_POOL_FETCHER_TIMEOUTS_MS,
  LYRICS_POOL_SOURCES
} from '../../../types/lyrics'
import type {
  LyricsPayload,
  LyricsPoolFetcherId,
  LyricsPoolSourceDefinition,
  LyricsPoolSourceKey,
  LyricsSourceReport,
  LyricsTrackQuery
} from '../../../types/lyrics'
import { isLyricsDurationPlausible } from './durationGuard'
import { describeError } from './types'
import type { LyricsPoolFetcher, PoolFetchResult } from './types'

export const POOL_HIT_TTL_MS = 30 * 60_000
export const POOL_MISS_TTL_MS = 5 * 60_000
export const POOL_MAX_CACHE_ENTRIES = 256
export const POOL_HIT_GRACE_MS = 1_200
export const POOL_SYNCED_GRACE_MS = 1_400
export const POOL_UNSYNCED_GRACE_MS = 2_200

export interface LyricsSourcePoolOptions {
  fetchers: LyricsPoolFetcher[]
  now?: () => number
  hitTtlMs?: number
  missTtlMs?: number
  timeouts?: Partial<Record<LyricsPoolFetcherId, number>>
  hitGraceMs?: number
}

export interface PoolRunOptions {
  forceRefresh?: boolean
}

interface FetcherRun {
  result: PoolFetchResult
  cached: boolean
}

interface CacheEntry {
  result: PoolFetchResult
  expiresAt: number
}

export type PoolResolveResult =
  | { status: 'hit'; key: LyricsPoolSourceKey; fetcher: LyricsPoolFetcherId; lyrics: LyricsPayload; cached: boolean }
  | { status: 'not_found' }
  | { status: 'transient_error'; message: string }

function createQueryKey(query: LyricsTrackQuery): string {
  return [
    query.title.trim().toLowerCase(),
    query.artist.trim().toLowerCase(),
    (query.album ?? '').trim().toLowerCase(),
    query.durationSeconds ?? '',
    query.videoId ?? query.path
  ].join('\u0000')
}

function isCacheable(result: PoolFetchResult): boolean {
  return result.kind === 'hit' || result.kind === 'miss' || result.kind === 'unsupported'
}

export class LyricsSourcePool {
  private readonly fetchers = new Map<LyricsPoolFetcherId, LyricsPoolFetcher>()
  private readonly now: () => number
  private readonly hitTtlMs: number
  private readonly missTtlMs: number
  private readonly hitGraceMs: number
  private readonly syncedGraceMs: number
  private readonly unsyncedGraceMs: number
  private readonly timeouts: Record<LyricsPoolFetcherId, number>
  private readonly cache = new Map<string, CacheEntry>()
  private readonly inFlight = new Map<string, Promise<FetcherRun>>()

  constructor(options: LyricsSourcePoolOptions) {
    for (const fetcher of options.fetchers) this.fetchers.set(fetcher.id, fetcher)
    this.now = options.now ?? Date.now
    this.hitTtlMs = options.hitTtlMs ?? POOL_HIT_TTL_MS
    this.missTtlMs = options.missTtlMs ?? POOL_MISS_TTL_MS
    this.hitGraceMs = options.hitGraceMs ?? POOL_HIT_GRACE_MS
    this.syncedGraceMs = options.hitGraceMs ?? POOL_SYNCED_GRACE_MS
    this.unsyncedGraceMs = options.hitGraceMs ?? POOL_UNSYNCED_GRACE_MS
    this.timeouts = { ...LYRICS_POOL_FETCHER_TIMEOUTS_MS, ...options.timeouts }
  }

  clearCache(): void {
    this.cache.clear()
  }

  private fetcherOrder(): LyricsPoolFetcherId[] {
    const order: LyricsPoolFetcherId[] = []
    for (const definition of LYRICS_POOL_SOURCES) {
      if (!order.includes(definition.fetcher)) order.push(definition.fetcher)
    }
    return order
  }

  private readCache(cacheKey: string): PoolFetchResult | null {
    const entry = this.cache.get(cacheKey)
    if (!entry) return null
    if (entry.expiresAt <= this.now()) {
      this.cache.delete(cacheKey)
      return null
    }
    this.cache.delete(cacheKey)
    this.cache.set(cacheKey, entry)
    return entry.result
  }

  private writeCache(cacheKey: string, result: PoolFetchResult): void {
    if (!isCacheable(result)) return
    const ttl = result.kind === 'hit' ? this.hitTtlMs : this.missTtlMs
    this.cache.set(cacheKey, { result, expiresAt: this.now() + ttl })
    while (this.cache.size > POOL_MAX_CACHE_ENTRIES) {
      const oldest = this.cache.keys().next().value
      if (oldest === undefined) break
      this.cache.delete(oldest)
    }
  }

  private run(
    id: LyricsPoolFetcherId,
    query: LyricsTrackQuery,
    options: PoolRunOptions
  ): Promise<FetcherRun> {
    const fetcher = this.fetchers.get(id)
    if (!fetcher) {
      return Promise.resolve({ result: { kind: 'unsupported', message: 'Source is not configured' }, cached: false })
    }

    const cacheKey = `${id}\u0001${createQueryKey(query)}`
    const forceRefresh = Boolean(options.forceRefresh)

    if (!forceRefresh) {
      const cached = this.readCache(cacheKey)
      if (cached) return Promise.resolve({ result: cached, cached: true })
      const pending = this.inFlight.get(cacheKey)
      if (pending) return pending
    }

    const timeoutMs = this.timeouts[id]
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | null = null

    const timeout = new Promise<PoolFetchResult>((resolve) => {
      timer = setTimeout(() => {
        controller.abort()
        resolve({ kind: 'timeout' })
      }, timeoutMs)
    })

    const attempt = fetcher
      .fetch(query, { signal: controller.signal, timeoutMs, forceRefresh })
      .catch((error: unknown): PoolFetchResult => (
        controller.signal.aborted ? { kind: 'timeout' } : { kind: 'error', message: describeError(error) }
      ))

    const promise = Promise.race([attempt, timeout])
      .then((result): FetcherRun => {
        this.writeCache(cacheKey, result)
        return { result, cached: false }
      })
      .finally(() => {
        if (timer) clearTimeout(timer)
        if (this.inFlight.get(cacheKey) === promise) this.inFlight.delete(cacheKey)
      })

    this.inFlight.set(cacheKey, promise)
    return promise
  }

  private startAll(
    query: LyricsTrackQuery,
    options: PoolRunOptions
  ): Map<LyricsPoolFetcherId, Promise<FetcherRun>> {
    const runs = new Map<LyricsPoolFetcherId, Promise<FetcherRun>>()
    for (const id of this.fetcherOrder()) runs.set(id, this.run(id, query, options))
    return runs
  }

  private pickEntry(
    definition: LyricsPoolSourceDefinition,
    run: FetcherRun,
    query: LyricsTrackQuery
  ): { lyrics: LyricsPayload } | 'mismatch' | null {
    if (run.result.kind !== 'hit') return null
    const entry = run.result.entries.find((candidate) => candidate.key === definition.key)
    if (!entry) return null
    if (!isLyricsDurationPlausible(entry.lyrics, query)) return 'mismatch'
    return { lyrics: entry.lyrics }
  }

  private buildReport(
    definition: LyricsPoolSourceDefinition,
    run: FetcherRun,
    query: LyricsTrackQuery
  ): LyricsSourceReport {
    const base = {
      source: definition.key,
      provider: definition.provider,
      label: definition.label,
      syncType: definition.syncType,
      cached: run.cached
    }
    const { result } = run
    if (result.kind === 'hit') {
      const picked = this.pickEntry(definition, run, query)
      if (picked === 'mismatch') {
        return {
          ...base,
          availability: 'not_available',
          message: 'Lyrics timing does not match the track duration',
          lyrics: null
        }
      }
      if (picked) {
        return { ...base, availability: 'available', message: null, lyrics: picked.lyrics }
      }
      return { ...base, availability: 'not_available', message: null, lyrics: null }
    }
    if (result.kind === 'unsupported') {
      return { ...base, availability: 'unsupported', message: result.message, lyrics: null }
    }
    if (result.kind === 'error') {
      return { ...base, availability: 'error', message: result.message, lyrics: null }
    }
    if (result.kind === 'timeout') {
      return { ...base, availability: 'timed_out', message: null, lyrics: null }
    }
    return { ...base, availability: 'not_available', message: result.message ?? null, lyrics: null }
  }

  async discover(query: LyricsTrackQuery, options: PoolRunOptions = {}): Promise<LyricsSourceReport[]> {
    const runs = this.startAll(query, options)
    const settled = new Map<LyricsPoolFetcherId, FetcherRun>()
    await Promise.all(
      Array.from(runs.entries()).map(async ([id, promise]) => {
        settled.set(id, await promise)
      })
    )
    return LYRICS_POOL_SOURCES.map((definition) => {
      const run = settled.get(definition.fetcher) ?? {
        result: { kind: 'unsupported', message: 'Source is not configured' } as PoolFetchResult,
        cached: false
      }
      return this.buildReport(definition, run, query)
    })
  }

  resolve(query: LyricsTrackQuery, options: PoolRunOptions = {}): Promise<PoolResolveResult> {
    const runs = this.startAll(query, options)
    const total = runs.size

    return new Promise<PoolResolveResult>((resolve) => {
      const settled = new Map<LyricsPoolFetcherId, FetcherRun>()
      let finished = false
      let graceTimer: ReturnType<typeof setTimeout> | null = null
      let graceDeadline = Number.POSITIVE_INFINITY

      const finish = (result: PoolResolveResult): void => {
        if (finished) return
        finished = true
        if (graceTimer) clearTimeout(graceTimer)
        resolve(result)
      }

      const collectFailures = (): string[] => {
        const failures: string[] = []
        const seen = new Set<LyricsPoolFetcherId>()
        for (const definition of LYRICS_POOL_SOURCES) {
          const run = settled.get(definition.fetcher)
          if (run?.result.kind === 'error' && !seen.has(definition.fetcher)) {
            seen.add(definition.fetcher)
            failures.push(run.result.message)
          }
        }
        return failures
      }

      const evaluate = (final: boolean): void => {
        if (finished) return
        for (const definition of LYRICS_POOL_SOURCES) {
          const run = settled.get(definition.fetcher)
          if (!run) {
            if (final) continue
            return
          }
          const picked = this.pickEntry(definition, run, query)
          if (picked && picked !== 'mismatch') {
            finish({
              status: 'hit',
              key: definition.key,
              fetcher: definition.fetcher,
              lyrics: picked.lyrics,
              cached: run.cached
            })
            return
          }
        }
        if (final || settled.size >= total) {
          const failures = collectFailures()
          finish(
            failures.length > 0
              ? { status: 'transient_error', message: failures.join('; ') }
              : { status: 'not_found' }
          )
        }
      }

      const bestHitGraceMs = (): number | null => {
        let bestSync: LyricsPoolSourceDefinition['syncType'] | null = null
        for (const definition of LYRICS_POOL_SOURCES) {
          const run = settled.get(definition.fetcher)
          if (!run) continue
          const picked = this.pickEntry(definition, run, query)
          if (!picked || picked === 'mismatch') continue
          if (definition.syncType === 'syllable' || definition.syncType === 'word') {
            return this.hitGraceMs
          }
          if (definition.syncType === 'line') {
            bestSync = 'line'
          } else if (bestSync === null) {
            bestSync = 'unsynced'
          }
        }
        if (bestSync === 'line') return this.syncedGraceMs
        if (bestSync === 'unsynced') return this.unsyncedGraceMs
        return null
      }

      const scheduleGrace = (graceMs: number): void => {
        const nextDeadline = this.now() + graceMs
        if (graceTimer && nextDeadline >= graceDeadline) return
        if (graceTimer) clearTimeout(graceTimer)
        graceDeadline = nextDeadline
        graceTimer = setTimeout(() => evaluate(true), graceMs)
      }

      for (const [id, promise] of runs) {
        void promise.then((run) => {
          settled.set(id, run)
          evaluate(false)
          if (!finished) {
            const graceMs = bestHitGraceMs()
            if (graceMs !== null) scheduleGrace(graceMs)
          }
        })
      }
    })
  }
}
