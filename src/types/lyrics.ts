export type LyricsProvider = 'lrclib' | 'xlrcdb' | 'binimum' | 'unison' | 'qq' | 'kugou' | 'youtube' | 'musixmatch' | 'blyrics'
export type LyricsSource = 'embedded' | 'lrclib' | 'manual' | 'lrc' | 'xlrc' | 'xlrcdb' | 'binimum' | 'unison' | 'qq' | 'kugou' | 'youtube' | 'musixmatch' | 'blyrics'
export type LyricsFormat = 'plain' | 'lrc' | 'xlrc'
export type LyricsLookupStatus = 'hit' | 'not_found' | 'transient_error'

export const LRCLIB_OFFICIAL_BASE_URL = 'https://lrclib.net'

export function parseLrclibBaseUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed) return null

  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    if (!parsed.hostname || parsed.username || parsed.password) return null

    parsed.search = ''
    parsed.hash = ''
    parsed.pathname = parsed.pathname.replace(/\/+$/, '') || '/'
    return parsed.toString().replace(/\/$/, '')
  } catch {
    return null
  }
}

export function normalizeLrclibBaseUrl(value: unknown): string {
  return parseLrclibBaseUrl(value) ?? LRCLIB_OFFICIAL_BASE_URL
}

export interface LyricsFurigana {
  start: number
  end: number
  base: string
  reading: string
}

export interface LyricsWord {
  timestampMs: number
  durationMs?: number
  text: string
  furigana?: LyricsFurigana[]
}

export interface LyricsTranslation {
  lang: string
  text: string
}

export interface LyricsLine {
  timestampMs: number
  endTimestampMs?: number
  text: string
  kind?: 'silence'
  words?: LyricsWord[]
  furigana?: LyricsFurigana[]
  romanization?: string
  translations?: LyricsTranslation[]
  voice?: string | null
}

export type LyricsSourceId = 'binimum' | 'unison' | 'xlrcdb' | 'lrclib'

export const LYRICS_SOURCE_IDS: readonly LyricsSourceId[] = ['binimum', 'unison', 'xlrcdb', 'lrclib']

export const DEFAULT_LYRICS_SOURCE_PRIORITY: readonly LyricsSourceId[] = LYRICS_SOURCE_IDS

export const LYRICS_SOURCE_LABELS: Record<LyricsSourceId, string> = {
  binimum: 'BiniLyrics',
  unison: 'Unison',
  xlrcdb: 'XLRCDB',
  lrclib: 'LRCLIB'
}

export function normalizeLyricsSourceId(value: unknown): LyricsSourceId | null {
  return typeof value === 'string' && (LYRICS_SOURCE_IDS as readonly string[]).includes(value)
    ? (value as LyricsSourceId)
    : null
}

export function normalizeLyricsSourcePriority(value: unknown): LyricsSourceId[] {
  const input = Array.isArray(value) ? value : []
  const normalized: LyricsSourceId[] = []
  for (const entry of input) {
    const source = normalizeLyricsSourceId(entry)
    if (source && !normalized.includes(source)) normalized.push(source)
  }
  for (const source of LYRICS_SOURCE_IDS) {
    if (!normalized.includes(source)) normalized.push(source)
  }
  return normalized
}

export type LyricsSyncType = 'syllable' | 'word' | 'line' | 'unsynced'

export type LyricsCandidateSourceId = LyricsSourceId | string

export interface LyricsSourceCandidate {
  source: LyricsCandidateSourceId
  provider: LyricsProvider | null
  label: string
  syncType: LyricsSyncType
  lyrics: LyricsPayload
}

export interface LyricsTrackQuery {
  path: string
  title: string
  artist: string
  album?: string
  durationSeconds?: number
  videoId?: string
}

export interface LyricsPayload {
  source: LyricsSource
  sourceKey?: string
  provider: LyricsProvider | null
  format: LyricsFormat
  plainLyrics: string | null
  syncedLyrics: string | null
  syncedLines: LyricsLine[]
}

export type LyricsLookupResult =
  | { status: 'hit'; lyrics: LyricsPayload; cached: boolean }
  | { status: 'not_found'; reason: 'embedded-missing' | 'online-disabled' | 'provider-not-found' | 'provider-unavailable' }
  | { status: 'transient_error'; message: string; code?: string }

export interface LyricsStatus {
  enabled: boolean
  provider: LyricsProvider
  lrclibBaseUrl: string
  statusMessage: string
  lastError: string | null
}

export interface LyricsTrackOverride {
  trackPath: string
  hasManualLyrics: boolean
  format: LyricsFormat
  plainLyrics: string | null
  syncedLyrics: string | null
  syncedLines: LyricsLine[]
  syncOffsetMs: number
  updatedAt: number | null
}

export interface LyricsManualImportResult {
  updated: number
  hasPlainLyrics: boolean
  hasSyncedLyrics: boolean
}

export interface LyricsManualClearResult {
  cleared: number
}

export interface LyricsOffsetSetResult {
  updated: number
  offsetMs: number
}

export type LyricsPoolSourceKey =
  | 'bLyrics-richsynced'
  | 'unison-richsynced'
  | 'binimum-richsynced'
  | 'lrclib-richsynced'
  | 'unison-wordsynced'
  | 'portato-richsynced'
  | 'musixmatch-richsync'
  | 'bLyrics-synced'
  | 'unison-synced'
  | 'yt-captions'
  | 'binimum-synced'
  | 'lrclib-synced'
  | 'legato-synced'
  | 'musixmatch-synced'
  | 'yt-lyrics'
  | 'unison-plain'
  | 'lrclib-plain'

export type LyricsPoolFetcherId =
  | 'better-lyrics'
  | 'unison'
  | 'binimum'
  | 'lrclib'
  | 'youtube-captions'
  | 'youtube-lyrics'

export interface LyricsPoolSourceDefinition {
  key: LyricsPoolSourceKey
  label: string
  syncType: LyricsSyncType
  provider: LyricsProvider
  fetcher: LyricsPoolFetcherId
}

export const LYRICS_POOL_SOURCES: readonly LyricsPoolSourceDefinition[] = [
  { key: 'bLyrics-richsynced', label: 'Better Lyrics', syncType: 'syllable', provider: 'blyrics', fetcher: 'better-lyrics' },
  { key: 'unison-richsynced', label: 'Unison', syncType: 'syllable', provider: 'unison', fetcher: 'unison' },
  { key: 'binimum-richsynced', label: 'BiniLyrics', syncType: 'syllable', provider: 'binimum', fetcher: 'binimum' },
  { key: 'lrclib-richsynced', label: 'LRCLib', syncType: 'syllable', provider: 'lrclib', fetcher: 'lrclib' },
  { key: 'unison-wordsynced', label: 'Unison', syncType: 'word', provider: 'unison', fetcher: 'unison' },
  { key: 'portato-richsynced', label: 'Better Lyrics Portato', syncType: 'word', provider: 'qq', fetcher: 'binimum' },
  { key: 'musixmatch-richsync', label: 'Musixmatch', syncType: 'word', provider: 'musixmatch', fetcher: 'better-lyrics' },
  { key: 'bLyrics-synced', label: 'Better Lyrics', syncType: 'line', provider: 'blyrics', fetcher: 'better-lyrics' },
  { key: 'unison-synced', label: 'Unison', syncType: 'line', provider: 'unison', fetcher: 'unison' },
  { key: 'yt-captions', label: 'YouTube Captions', syncType: 'line', provider: 'youtube', fetcher: 'youtube-captions' },
  { key: 'binimum-synced', label: 'BiniLyrics', syncType: 'line', provider: 'binimum', fetcher: 'binimum' },
  { key: 'lrclib-synced', label: 'LRCLib', syncType: 'line', provider: 'lrclib', fetcher: 'lrclib' },
  { key: 'legato-synced', label: 'Better Lyrics Legato', syncType: 'line', provider: 'kugou', fetcher: 'better-lyrics' },
  { key: 'musixmatch-synced', label: 'Musixmatch', syncType: 'line', provider: 'musixmatch', fetcher: 'better-lyrics' },
  { key: 'yt-lyrics', label: 'YouTube Lyrics', syncType: 'unsynced', provider: 'youtube', fetcher: 'youtube-lyrics' },
  { key: 'unison-plain', label: 'Unison', syncType: 'unsynced', provider: 'unison', fetcher: 'unison' },
  { key: 'lrclib-plain', label: 'LRCLib', syncType: 'unsynced', provider: 'lrclib', fetcher: 'lrclib' }
] as const

export const LYRICS_POOL_FETCHER_TIMEOUTS_MS: Record<LyricsPoolFetcherId, number> = {
  'better-lyrics': 5_000,
  unison: 6_000,
  binimum: 5_000,
  lrclib: 5_000,
  'youtube-captions': 5_000,
  'youtube-lyrics': 5_000
}

export type LyricsSourceAvailability = 'available' | 'not_available' | 'unsupported' | 'error' | 'timed_out'

export interface LyricsSourceReport {
  source: string
  provider: LyricsProvider | null
  label: string
  syncType: LyricsSyncType
  availability: LyricsSourceAvailability
  message: string | null
  cached: boolean
  lyrics: LyricsPayload | null
}

export function toLyricsSourceCandidate(report: LyricsSourceReport): LyricsSourceCandidate | null {
  if (report.availability !== 'available' || !report.lyrics) return null
  return {
    source: report.source,
    provider: report.provider,
    label: report.label,
    syncType: report.syncType,
    lyrics: report.lyrics
  }
}

export function describeLyricsAvailability(report: Pick<LyricsSourceReport, 'availability' | 'message'>): string {
  if (report.availability === 'available') return 'Available'
  if (report.message) return report.message
  if (report.availability === 'unsupported') return 'Not supported for this track'
  if (report.availability === 'error') return 'Request failed'
  if (report.availability === 'timed_out') return 'Timed out'
  return 'Not available'
}

export interface LyricsEnrichLineInput {
  index: number
  text: string
  hasTranslation?: boolean
  hasRomanization?: boolean
}

export interface LyricsEnrichRequest {
  lines: LyricsEnrichLineInput[]
  targetLanguage: string
  needTranslation: boolean
  needRomanization: boolean
  videoId?: string
}

export interface LyricsEnrichLineResult {
  index: number
  translation?: string | null
  romanization?: string | null
}

export interface LyricsEnrichResponse {
  lines: LyricsEnrichLineResult[]
  detectedLanguage?: string | null
}

