import type { LyricsTrackQuery } from '../../../types/lyrics'
import { isTransientStatus } from './http'
import { callInnertube } from './innertube'
import { extractPoolVideoId } from './types'
import type { PoolFetch } from './types'

const YT_MUSIC_SONGS_FILTER_PARAMS = 'EgWKAQIIAWoKEAMQBBAJEAoQBQ%3D%3D'
const MAX_CACHE_ENTRIES = 256
const HIT_TTL_MS = 60 * 60_000
const MISS_TTL_MS = 5 * 60_000

interface CacheEntry {
  videoId: string | null
  expiresAt: number
}

const resolvedCache = new Map<string, CacheEntry>()
const inFlight = new Map<string, Promise<string | null>>()

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function normalizeTokenText(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function parseDurationToSeconds(text: string): number | null {
  const match = text.trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{2})$/)
  if (!match) return null
  const hours = match[1] ? Number(match[1]) : 0
  const minutes = Number(match[2])
  const seconds = Number(match[3])
  return hours * 3600 + minutes * 60 + seconds
}

function readRunsText(column: unknown): string {
  if (!isRecord(column)) return ''
  const renderer = column.musicResponsiveListItemFlexColumnRenderer
  if (!isRecord(renderer) || !isRecord(renderer.text) || !Array.isArray(renderer.text.runs)) {
    return ''
  }
  return renderer.text.runs
    .map((run) => (isRecord(run) && typeof run.text === 'string' ? run.text : ''))
    .join('')
    .trim()
}

function makeCacheKey(query: LyricsTrackQuery): string {
  return [
    normalizeTokenText(query.title),
    normalizeTokenText(query.artist),
    typeof query.durationSeconds === 'number' && Number.isFinite(query.durationSeconds)
      ? Math.round(query.durationSeconds)
      : ''
  ].join('\u0000')
}

function tokenOverlapScore(target: string, candidate: string): number {
  const normTarget = normalizeTokenText(target)
  const normCandidate = normalizeTokenText(candidate)
  if (!normTarget || !normCandidate) return 0
  if (normTarget === normCandidate) return 100
  if (normCandidate.includes(normTarget) || normTarget.includes(normCandidate)) return 65
  const targetTokens = new Set(normTarget.split(' ').filter(Boolean))
  const candidateTokens = new Set(normCandidate.split(' ').filter(Boolean))
  if (targetTokens.size === 0 || candidateTokens.size === 0) return 0
  let hits = 0
  for (const token of targetTokens) {
    if (candidateTokens.has(token)) hits += 1
  }
  return hits === 0 ? 0 : Math.round((hits / targetTokens.size) * 50)
}

function extractSearchCandidates(body: unknown): Array<{
  videoId: string
  title: string
  subtitle: string
  durationSeconds: number | null
}> {
  if (!isRecord(body)) return []
  const contents = body.contents
  if (!isRecord(contents)) return []
  const tabbed = contents.tabbedSearchResultsRenderer
  if (!isRecord(tabbed) || !Array.isArray(tabbed.tabs)) return []

  const results: Array<{
    videoId: string
    title: string
    subtitle: string
    durationSeconds: number | null
  }> = []

  for (const tab of tabbed.tabs) {
    if (!isRecord(tab) || !isRecord(tab.tabRenderer)) continue
    const content = tab.tabRenderer.content
    if (!isRecord(content) || !isRecord(content.sectionListRenderer)) continue
    const sections = content.sectionListRenderer.contents
    if (!Array.isArray(sections)) continue
    for (const section of sections) {
      if (!isRecord(section) || !isRecord(section.musicShelfRenderer)) continue
      const items = section.musicShelfRenderer.contents
      if (!Array.isArray(items)) continue
      for (const item of items) {
        if (!isRecord(item) || !isRecord(item.musicResponsiveListItemRenderer)) continue
        const renderer = item.musicResponsiveListItemRenderer
        const videoId = isRecord(renderer.playlistItemData) && typeof renderer.playlistItemData.videoId === 'string'
          ? renderer.playlistItemData.videoId
          : null
        if (!videoId || !/^[A-Za-z0-9_-]{6,}$/.test(videoId)) continue
        const cols = Array.isArray(renderer.flexColumns) ? renderer.flexColumns : []
        const title = readRunsText(cols[0])
        const subtitle = readRunsText(cols[1])
        let durationSeconds: number | null = null
        for (const segment of subtitle.split(/\s*\u2022\s*/)) {
          const parsed = parseDurationToSeconds(segment)
          if (parsed !== null) durationSeconds = parsed
        }
        results.push({ videoId, title, subtitle, durationSeconds })
      }
    }
  }
  return results
}

const SUBTITLE_TYPE_TOKENS = new Set(['song', 'video', 'episode', 'single', 'album', 'podcast'])

function bestArtistScoreFromSubtitle(artist: string, subtitle: string): number {
  const segments = subtitle
    .split(/\s*\u2022\s*/)
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0 && parseDurationToSeconds(segment) === null)
  let best = 0
  for (const segment of segments) {
    if (SUBTITLE_TYPE_TOKENS.has(segment.toLowerCase())) continue
    const score = tokenOverlapScore(artist, segment)
    if (score > best) best = score
    if (best === 100) break
  }
  return best
}

function awaitWithAbort(promise: Promise<string | null>, signal: AbortSignal): Promise<string | null> {
  if (signal.aborted) return Promise.resolve(null)
  return new Promise<string | null>((resolve) => {
    const onAbort = () => resolve(null)
    signal.addEventListener('abort', onAbort, { once: true })
    void promise.then((value) => {
      signal.removeEventListener('abort', onAbort)
      resolve(value)
    })
  })
}

function pickBestCandidate(
  candidates: ReturnType<typeof extractSearchCandidates>,
  query: LyricsTrackQuery
): string | null {
  let bestId: string | null = null
  let bestScore = 0
  const queryDuration = typeof query.durationSeconds === 'number' && Number.isFinite(query.durationSeconds) && query.durationSeconds > 0
    ? Math.round(query.durationSeconds)
    : null

  for (const candidate of candidates) {
    const titleScore = tokenOverlapScore(query.title, candidate.title)
    if (titleScore < 40) continue
    const artistScore = bestArtistScoreFromSubtitle(query.artist, candidate.subtitle)
    if (artistScore < 35) continue

    let score = titleScore * 2 + artistScore * 2
    if (queryDuration !== null && candidate.durationSeconds !== null) {
      const diff = Math.abs(queryDuration - candidate.durationSeconds)
      if (diff <= 3) score += 80
      else if (diff <= 8) score += 40
      else if (diff > 20) continue
    }
    if (score > bestScore) {
      bestScore = score
      bestId = candidate.videoId
    }
  }

  return bestId
}

function writeCache(key: string, videoId: string | null): void {
  const ttl = videoId ? HIT_TTL_MS : MISS_TTL_MS
  resolvedCache.set(key, { videoId, expiresAt: Date.now() + ttl })
  while (resolvedCache.size > MAX_CACHE_ENTRIES) {
    const oldest = resolvedCache.keys().next().value
    if (oldest === undefined) break
    resolvedCache.delete(oldest)
  }
}

export function clearYoutubeVideoIdCache(): void {
  resolvedCache.clear()
  inFlight.clear()
}

export async function resolvePoolVideoId(
  query: LyricsTrackQuery,
  fetchImpl: PoolFetch,
  signal: AbortSignal,
  options: { allowSearch?: boolean } = {}
): Promise<string | null> {
  const direct = extractPoolVideoId(query)
  if (direct) return direct
  if (options.allowSearch === false) return null
  if (!query.title.trim() || !query.artist.trim()) return null

  const cacheKey = makeCacheKey(query)
  const cached = resolvedCache.get(cacheKey)
  if (cached && cached.expiresAt > Date.now()) {
    return cached.videoId
  }

  const pending = inFlight.get(cacheKey)
  if (pending) return awaitWithAbort(pending, signal)

  const searchTerm = `${query.title} ${query.artist}`.trim()
  // Use an independent timeout signal so one caller aborting cannot cancel shared in-flight discovery.
  const searchController = new AbortController()
  const searchTimer = setTimeout(() => searchController.abort(), 3_500)
  const promise = callInnertube(
    fetchImpl,
    'WEB_REMIX',
    'search',
    { query: searchTerm, params: YT_MUSIC_SONGS_FILTER_PARAMS },
    searchController.signal
  )
    .then((outcome) => {
      if (outcome.kind === 'aborted') return null
      if (outcome.kind !== 'ok') {
        if (outcome.kind === 'http_error' && !isTransientStatus(outcome.status)) {
          writeCache(cacheKey, null)
        }
        return null
      }
      const match = pickBestCandidate(extractSearchCandidates(outcome.body), query)
      writeCache(cacheKey, match)
      return match
    })
    .catch(() => null)
    .finally(() => {
      clearTimeout(searchTimer)
      if (inFlight.get(cacheKey) === promise) inFlight.delete(cacheKey)
    })

  inFlight.set(cacheKey, promise)
  return awaitWithAbort(promise, signal)
}
