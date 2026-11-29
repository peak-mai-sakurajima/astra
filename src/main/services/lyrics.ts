import { createHash } from 'crypto'
import * as mm from 'music-metadata'
import type { IAudioMetadata } from 'music-metadata'
import * as library from './library'
import { lookupSidecarLyrics } from './lyricsSidecar'
import {
  createLyricsPayload,
  normalizeLyricsText,
  parseLyricsText,
  sanitizeSyncLines,
  toPlainLyricsFromLines
} from './lyricsParsing'
import {
  LrclibLookupCoordinator,
  createLrclibClientConfig,
  normalizeLrclibMetadataText
} from './lyricsLrclib'
import type { LrclibLookupResult } from './lyricsLrclib'
import {
  XlrcdbLookupCoordinator,
  createXlrcdbClientConfig,
  type XlrcdbLookupResult
} from './lyricsXlrcdb'
import { createDefaultLyricsSourcePool, type LyricsSourcePool } from './lyricsPool/index'
import type {
  LyricsFormat,
  LyricsLine,
  LyricsManualClearResult,
  LyricsManualImportResult,
  LyricsLookupResult,
  LyricsOffsetSetResult,
  LyricsPayload,
  LyricsSourceCandidate,
  LyricsSourceId,
  LyricsSourceReport,
  LyricsStatus,
  LyricsSyncType,
  LyricsTrackOverride,
  LyricsTrackQuery,
} from '../../types/lyrics'
import {
  DEFAULT_LYRICS_SOURCE_PRIORITY,
  LYRICS_SOURCE_LABELS,
  LRCLIB_OFFICIAL_BASE_URL,
  normalizeLrclibBaseUrl,
  normalizeLyricsSourcePriority,
  toLyricsSourceCandidate
} from '../../types/lyrics'

const ENHANCED_LRC_WORD_TIMESTAMP_PATTERN = /<\d{2,}:\d{2}\.\d{2,3}>/
const RAW_NATIVE_LYRICS_TAG_IDS = new Set(['LYRICS', 'USLT', 'WM/LYRICS', '©LYR'])

export interface LyricsServiceLibraryApi {
  getLyricsTrackOverride: typeof library.getLyricsTrackOverride
  upsertLyricsTrackManual: typeof library.upsertLyricsTrackManual
  clearLyricsTrackManual: typeof library.clearLyricsTrackManual
  setLyricsTrackSyncOffset: typeof library.setLyricsTrackSyncOffset
  getLyricsCache: typeof library.getLyricsCache
  upsertLyricsCache: typeof library.upsertLyricsCache
}

type LyricsOnlineLookupResult = LrclibLookupResult | XlrcdbLookupResult

export type SoronaOnlineLookupResult =
  | {
    status: 'hit'
    lyrics: LyricsPayload
    sourceKey: string
    syncType: string
    filledSourceKeys: string[]
  }
  | { status: 'not_found' }
  | { status: 'transient_error'; message: string }

export interface SoronaOnlineLookupProvider {
  lookup: (query: LyricsTrackQuery) => Promise<SoronaOnlineLookupResult>
  lookupSource?: (source: 'binimum' | 'unison', query: LyricsTrackQuery) => Promise<SoronaSourceLookupResult>
  lookupAll?: (query: LyricsTrackQuery) => Promise<SoronaSourceLookupResult[]>
}

export type SoronaSourceLookupResult =
  | {
    source: 'binimum' | 'unison'
    status: 'hit'
    lyrics: LyricsPayload
    sourceKey: string
    syncType: string
    filledSourceKeys: string[]
  }
  | { source: 'binimum' | 'unison'; status: 'not_found' }
  | { source: 'binimum' | 'unison'; status: 'transient_error'; message: string }

type OnlineSourceOutcome =
  | { source: LyricsSourceId; status: 'hit'; lyrics: LyricsPayload; syncType: LyricsSyncType }
  | { source: LyricsSourceId; status: 'not_found' }
  | { source: LyricsSourceId; status: 'skipped' }
  | { source: LyricsSourceId; status: 'provider_unavailable' }
  | { source: LyricsSourceId; status: 'transient_error'; message: string; code?: string }

export interface LyricsOnlineLookupProvider {
  lookup: (
    query: LyricsTrackQuery,
    lookupKey: string,
    options?: { forceRefresh?: boolean }
  ) => Promise<LyricsOnlineLookupResult>
  setBaseUrl?: (baseUrl: string) => void
}

interface LyricsServiceOptions {
  enabled: boolean
  appVersion: string
  lrclibBaseUrl?: string
  requestTimeoutMs?: number
  now?: () => number
  onStatusChange?: (status: LyricsStatus) => void
  libraryApi?: LyricsServiceLibraryApi
  sidecarLookup?: typeof lookupSidecarLyrics
  embeddedResolver?: typeof resolveEmbeddedLyrics
  xlrcdbProvider?: LyricsOnlineLookupProvider
  lrclibProvider?: LyricsOnlineLookupProvider
  soronaProvider?: SoronaOnlineLookupProvider
  sourcePool?: LyricsSourcePool
}

function normalizeText(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const normalized = value.replace(/\s+/g, ' ').trim()
  return normalized.length > 0 ? normalized : null
}

function normalizeMatchKey(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function normalizeDurationSeconds(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return Math.round(value)
  }
  if (typeof value === 'string') {
    const parsed = Number(value)
    if (Number.isFinite(parsed) && parsed >= 0) {
      return Math.round(parsed)
    }
  }
  return null
}

function normalizeTrackPathList(trackPaths: string[]): string[] {
  const normalized = trackPaths
    .map((trackPath) => trackPath.trim())
    .filter((trackPath) => trackPath.length > 0)
  return Array.from(new Set(normalized))
}

function deriveLyricsSyncType(lyrics: LyricsPayload): LyricsSyncType {
  if (lyrics.syncedLines.some((line) => (line.words?.length ?? 0) > 0)) return 'syllable'
  if (lyrics.syncedLines.length > 0) return 'line'
  return 'unsynced'
}

function normalizeOnlineTrackQuery(query: LyricsTrackQuery): LyricsTrackQuery | null {
  const path = normalizeText(query.path)
  const title = normalizeLrclibMetadataText(query.title)
  const artist = normalizeLrclibMetadataText(query.artist)
  const album = normalizeLrclibMetadataText(query.album)
  const durationSeconds = normalizeDurationSeconds(query.durationSeconds) ?? undefined
  if (!path || !title || !artist) return null
  const videoId = normalizeText(query.videoId) ?? undefined
  return { path, title, artist, album: album ?? undefined, durationSeconds, videoId }
}

function mapSoronaOutcome(
  source: LyricsSourceId,
  result: SoronaSourceLookupResult | SoronaOnlineLookupResult
): OnlineSourceOutcome {
  if (result.status === 'hit') {
    if (result.lyrics.source !== source) return { source, status: 'not_found' }
    return { source, status: 'hit', lyrics: result.lyrics, syncType: deriveLyricsSyncType(result.lyrics) }
  }
  if (result.status === 'transient_error') {
    return { source, status: 'transient_error', message: result.message }
  }
  return { source, status: 'not_found' }
}

function toLyricsCacheSource(lyrics: LyricsPayload): 'binimum' | 'unison' | 'lrclib' | 'xlrcdb' | 'blyrics' | 'youtube' {
  switch (lyrics.provider) {
    case 'binimum':
    case 'unison':
    case 'lrclib':
    case 'xlrcdb':
    case 'youtube':
      return lyrics.provider
    default:
      return 'blyrics'
  }
}

function hasManualLyricsOverride(entry: {
  plainLyrics: string | null
  syncedLyrics: string | null
  syncedLines: LyricsLine[]
}): boolean {
  return (
    entry.plainLyrics !== null
    || entry.syncedLyrics !== null
    || entry.syncedLines.length > 0
  )
}

function applySyncOffsetToLines(lines: LyricsLine[], offsetMs: number): LyricsLine[] {
  if (lines.length === 0 || offsetMs === 0) return lines

  const shifted = lines.map((line): LyricsLine => {
    const timestampMs = Math.max(0, line.timestampMs + offsetMs)
    const endPatch: Pick<LyricsLine, 'endTimestampMs'> = line.endTimestampMs === undefined
      ? {}
      : { endTimestampMs: Math.max(timestampMs, line.endTimestampMs + offsetMs) }
    if (line.kind === 'silence') {
      return { timestampMs, ...endPatch, text: '', kind: 'silence' }
    }

    return {
      ...line,
      timestampMs,
      ...endPatch,
      words: line.words?.map((word) => ({
        ...word,
        timestampMs: Math.max(0, word.timestampMs + offsetMs)
      }))
    }
  })
  shifted.sort((left, right) => left.timestampMs - right.timestampMs)
  return shifted
}

function applyTrackOffsetToPayload(payload: LyricsPayload, offsetMs: number): LyricsPayload {
  if (offsetMs === 0 || payload.syncedLines.length === 0) return payload
  return {
    ...payload,
    syncedLines: applySyncOffsetToLines(payload.syncedLines, offsetMs)
  }
}

function createMetadataSignature(query: LyricsTrackQuery): string {
  const title = normalizeMatchKey(query.title)
  const artist = normalizeMatchKey(query.artist)
  const album = normalizeMatchKey(query.album ?? '')
  const duration = normalizeDurationSeconds(query.durationSeconds) ?? -1
  const hash = createHash('sha1')
  hash.update(`${title}\u0000${artist}\u0000${album}\u0000${duration}`)
  return hash.digest('hex')
}

function hasLeakedEnhancedLrcMarkers(entry: {
  plainLyrics: string | null
  syncedLines: LyricsLine[]
}): boolean {
  if (entry.syncedLines.some((line) => ENHANCED_LRC_WORD_TIMESTAMP_PATTERN.test(line.text))) {
    return true
  }
  return entry.syncedLines.length === 0
    && Boolean(entry.plainLyrics && ENHANCED_LRC_WORD_TIMESTAMP_PATTERN.test(entry.plainLyrics))
}

function normalizeNativeLyricsTagId(value: string): string {
  return value.trim().toLocaleUpperCase()
}

function extractNativeLyricsText(value: unknown): string | null {
  if (typeof value === 'string') return normalizeLyricsText(value)
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return normalizeLyricsText((value as { text?: unknown }).text)
}

function collectNativeLyricsTexts(metadata: Pick<IAudioMetadata, 'native'>): string[] {
  const lyricsTexts: string[] = []
  const seen = new Set<string>()

  for (const nativeTags of Object.values(metadata.native)) {
    if (!Array.isArray(nativeTags)) continue
    for (const nativeTag of nativeTags) {
      if (!nativeTag || typeof nativeTag.id !== 'string') continue
      if (!RAW_NATIVE_LYRICS_TAG_IDS.has(normalizeNativeLyricsTagId(nativeTag.id))) continue
      const lyricsText = extractNativeLyricsText(nativeTag.value)
      if (!lyricsText || seen.has(lyricsText)) continue
      seen.add(lyricsText)
      lyricsTexts.push(lyricsText)
    }
  }

  return lyricsTexts
}

function formatLrcTimestamp(timestampMs: number): string {
  const normalizedTimestampMs = Math.max(0, Math.floor(timestampMs))
  const minutes = Math.floor(normalizedTimestampMs / 60_000)
  const seconds = Math.floor((normalizedTimestampMs % 60_000) / 1_000)
  const milliseconds = normalizedTimestampMs % 1_000
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(milliseconds).padStart(3, '0')}`
}

function reconstructEnhancedLrcFromSyncText(raw: unknown): string | null {
  if (!Array.isArray(raw)) return null

  const rows: string[] = []
  let hasWordTimestamps = false
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
    const record = entry as { timestamp?: unknown; text?: unknown }
    if (typeof record.timestamp !== 'number' || !Number.isFinite(record.timestamp)) continue
    if (typeof record.text !== 'string') continue
    if (ENHANCED_LRC_WORD_TIMESTAMP_PATTERN.test(record.text)) {
      hasWordTimestamps = true
    }
    rows.push(`[${formatLrcTimestamp(record.timestamp)}]${record.text}`)
  }

  return hasWordTimestamps && rows.length > 0 ? rows.join('\n') : null
}

function selectEmbeddedLyricsCandidate(
  current: LyricsPayload | null,
  candidate: LyricsPayload | null
): LyricsPayload | null {
  if (!candidate) return current
  if (!current || candidate.syncedLines.length > current.syncedLines.length) return candidate
  return current
}

function parseCommonEmbeddedLyrics(raw: unknown): LyricsPayload | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const lyricTag = raw as { text?: unknown; syncText?: unknown }

  const reconstructedLrc = reconstructEnhancedLrcFromSyncText(lyricTag.syncText)
  if (reconstructedLrc) {
    const parsed = parseLyricsText(reconstructedLrc, 'embedded', 'lrc')
    if (parsed?.syncedLines.length) return parsed
  }

  const plainLyrics = normalizeLyricsText(lyricTag.text)
  const syncedLines = sanitizeSyncLines(lyricTag.syncText)
  if (syncedLines.length > 0) {
    return createLyricsPayload(
      'embedded',
      null,
      'lrc',
      plainLyrics,
      toPlainLyricsFromLines(syncedLines),
      syncedLines
    )
  }

  return plainLyrics ? parseLyricsText(plainLyrics, 'embedded', 'lrc') : null
}

export function resolveEmbeddedLyricsMetadata(
  metadata: Pick<IAudioMetadata, 'native' | 'common'>
): LyricsPayload | null {
  let bestCandidate: LyricsPayload | null = null

  for (const lyricsText of collectNativeLyricsTexts(metadata)) {
    bestCandidate = selectEmbeddedLyricsCandidate(
      bestCandidate,
      parseLyricsText(lyricsText, 'embedded', 'lrc')
    )
  }

  const lyricTags = Array.isArray(metadata.common.lyrics) ? metadata.common.lyrics : []
  for (const lyricTag of lyricTags) {
    bestCandidate = selectEmbeddedLyricsCandidate(
      bestCandidate,
      parseCommonEmbeddedLyrics(lyricTag)
    )
  }

  return bestCandidate
}

export async function resolveEmbeddedLyrics(trackPath: string): Promise<LyricsPayload | null> {
  try {
    const metadata = await mm.parseFile(trackPath, { skipCovers: true })
    return resolveEmbeddedLyricsMetadata(metadata)
  } catch {
    return null
  }
}

export class LyricsService {
  private enabled: boolean
  private lrclibBaseUrl: string
  private lastError: string | null = null
  private readonly libraryApi: LyricsServiceLibraryApi
  private readonly sidecarLookup: typeof lookupSidecarLyrics
  private readonly embeddedResolver: typeof resolveEmbeddedLyrics
  private readonly xlrcdb: LyricsOnlineLookupProvider
  private readonly lrclib: LyricsOnlineLookupProvider
  private readonly sorona: SoronaOnlineLookupProvider | null
  private readonly pool: LyricsSourcePool | null
  private readonly onStatusChange?: (status: LyricsStatus) => void
  private sourcePriority: LyricsSourceId[] = [...DEFAULT_LYRICS_SOURCE_PRIORITY]

  constructor(options: LyricsServiceOptions) {
    this.enabled = Boolean(options.enabled)
    this.lrclibBaseUrl = normalizeLrclibBaseUrl(options.lrclibBaseUrl ?? LRCLIB_OFFICIAL_BASE_URL)
    this.libraryApi = options.libraryApi ?? library
    this.sidecarLookup = options.sidecarLookup ?? lookupSidecarLyrics
    this.embeddedResolver = options.embeddedResolver ?? resolveEmbeddedLyrics
    this.xlrcdb = options.xlrcdbProvider ?? new XlrcdbLookupCoordinator(createXlrcdbClientConfig({
      requestTimeoutMs: options.requestTimeoutMs,
      now: options.now
    }))
    const defaultLrclib = options.lrclibProvider
      ? null
      : new LrclibLookupCoordinator(createLrclibClientConfig({
        appVersion: options.appVersion,
        baseUrl: this.lrclibBaseUrl,
        requestTimeoutMs: options.requestTimeoutMs,
        now: options.now
      }))
    this.lrclib = options.lrclibProvider ?? defaultLrclib!
    const usePool = Boolean(options.sourcePool)
      || (!options.xlrcdbProvider && !options.lrclibProvider && !options.soronaProvider)
    this.pool = usePool
      ? options.sourcePool ?? createDefaultLyricsSourcePool({
        appVersion: options.appVersion,
        lrclibBaseUrl: this.lrclibBaseUrl,
        lrclib: defaultLrclib ?? undefined,
        now: options.now
      })
      : null
    this.sorona = options.soronaProvider ?? null
    this.onStatusChange = options.onStatusChange
  }

  getStatus(): LyricsStatus {
    if (!this.enabled) {
      return {
        enabled: false,
        provider: 'xlrcdb',
        lrclibBaseUrl: this.lrclibBaseUrl,
        statusMessage: 'Online lyrics lookup is disabled. Astra will only use local lyrics and embedded lyrics.',
        lastError: this.lastError
      }
    }

    if (this.lastError) {
      return {
        enabled: true,
        provider: 'xlrcdb',
        lrclibBaseUrl: this.lrclibBaseUrl,
        statusMessage: 'Online lyrics lookup is enabled with XLRCDB and LRCLIB fallback, but the last request failed.',
        lastError: this.lastError
      }
    }

    return {
      enabled: true,
      provider: 'xlrcdb',
      lrclibBaseUrl: this.lrclibBaseUrl,
      statusMessage: 'Online lyrics lookup is enabled with XLRCDB and LRCLIB fallback.',
      lastError: null
    }
  }

  applyConfig(enabled: boolean, lrclibBaseUrl: string = this.lrclibBaseUrl): LyricsStatus {
    this.enabled = Boolean(enabled)
    const normalizedBaseUrl = normalizeLrclibBaseUrl(lrclibBaseUrl)
    if (normalizedBaseUrl !== this.lrclibBaseUrl) {
      this.lrclibBaseUrl = normalizedBaseUrl
      this.lrclib.setBaseUrl?.(normalizedBaseUrl)
      this.pool?.clearCache()
      this.lastError = null
    }
    if (!this.enabled) {
      this.lastError = null
    }
    this.emitStatus()
    return this.getStatus()
  }

  getSourcePriority(): LyricsSourceId[] {
    return [...this.sourcePriority]
  }

  setSourcePriority(priority: unknown): LyricsSourceId[] {
    this.sourcePriority = normalizeLyricsSourcePriority(priority)
    return this.getSourcePriority()
  }

  private emitStatus(): void {
    this.onStatusChange?.(this.getStatus())
  }

  private setLastError(error: string | null): void {
    if (this.lastError === error) return
    this.lastError = error
    this.emitStatus()
  }

  getTrackOverride(trackPath: string): LyricsTrackOverride {
    const normalizedTrackPath = normalizeText(trackPath)
    if (!normalizedTrackPath) {
      return {
        trackPath: '',
        hasManualLyrics: false,
        format: 'plain',
        plainLyrics: null,
        syncedLyrics: null,
        syncedLines: [],
        syncOffsetMs: 0,
        updatedAt: null
      }
    }

    const override = this.libraryApi.getLyricsTrackOverride(normalizedTrackPath)
    if (!override) {
      return {
        trackPath: normalizedTrackPath,
        hasManualLyrics: false,
        format: 'plain',
        plainLyrics: null,
        syncedLyrics: null,
        syncedLines: [],
        syncOffsetMs: 0,
        updatedAt: null
      }
    }

    const hasManualLyrics = hasManualLyricsOverride(override)
    return {
      trackPath: override.trackPath,
      hasManualLyrics,
      format: override.format,
      plainLyrics: override.plainLyrics,
      syncedLyrics: override.syncedLyrics,
      syncedLines: override.syncedLines,
      syncOffsetMs: override.syncOffsetMs,
      updatedAt: override.updatedAt
    }
  }

  async importManualLyrics(
    trackPaths: string[],
    lyricsText: string,
    format: LyricsFormat = 'lrc'
  ): Promise<LyricsManualImportResult> {
    const normalizedTrackPaths = normalizeTrackPathList(trackPaths)
    if (normalizedTrackPaths.length === 0) {
      throw new Error('Select at least one track before importing lyrics.')
    }

    const payload = parseLyricsText(lyricsText, 'manual', format)
    if (!payload) {
      throw new Error('Selected lyrics file is empty or could not be parsed.')
    }

    const updated = await this.libraryApi.upsertLyricsTrackManual(normalizedTrackPaths, {
      format: payload.format,
      plainLyrics: payload.plainLyrics,
      syncedLyrics: payload.syncedLyrics,
      syncedLines: payload.syncedLines
    })

    return {
      updated,
      hasPlainLyrics: payload.plainLyrics !== null,
      hasSyncedLyrics: payload.syncedLines.length > 0
    }
  }

  async clearManualLyrics(trackPaths: string[]): Promise<LyricsManualClearResult> {
    const normalizedTrackPaths = normalizeTrackPathList(trackPaths)
    if (normalizedTrackPaths.length === 0) {
      return { cleared: 0 }
    }

    const cleared = await this.libraryApi.clearLyricsTrackManual(normalizedTrackPaths)
    return { cleared }
  }

  async setTrackOffset(trackPaths: string[], offsetMs: number): Promise<LyricsOffsetSetResult> {
    const normalizedTrackPaths = normalizeTrackPathList(trackPaths)
    if (normalizedTrackPaths.length === 0) {
      return { updated: 0, offsetMs: 0 }
    }

    if (!Number.isFinite(offsetMs)) {
      throw new Error('Sync offset must be a finite integer value.')
    }

    const truncated = Math.trunc(offsetMs)
    const normalizedOffset = Object.is(truncated, -0) ? 0 : truncated

    const updated = await this.libraryApi.setLyricsTrackSyncOffset(normalizedTrackPaths, normalizedOffset)
    return {
      updated,
      offsetMs: normalizedOffset
    }
  }

  async getForTrack(
    query: LyricsTrackQuery,
    options: { forceRefresh?: boolean } = {}
  ): Promise<LyricsLookupResult> {
    const path = normalizeText(query.path)
    const title = normalizeLrclibMetadataText(query.title)
    const artist = normalizeLrclibMetadataText(query.artist)
    const album = normalizeLrclibMetadataText(query.album)
    const durationSeconds = normalizeDurationSeconds(query.durationSeconds) ?? undefined

    if (!path || !title || !artist) {
      return {
        status: 'not_found',
        reason: 'embedded-missing'
      }
    }

    const normalizedQuery: LyricsTrackQuery = {
      path,
      title,
      artist,
      album: album ?? undefined,
      durationSeconds,
      videoId: normalizeText(query.videoId) ?? undefined
    }
    const metadataSignature = createMetadataSignature(normalizedQuery)
    const trackOverride = this.libraryApi.getLyricsTrackOverride(path)
    const trackOffsetMs = trackOverride?.syncOffsetMs ?? 0
    let lrclibCached: library.LyricsCacheEntry | null = null

    if (trackOverride && hasManualLyricsOverride(trackOverride)) {
      const manualPayload = createLyricsPayload(
        'manual',
        null,
        trackOverride.format,
        trackOverride.plainLyrics,
        trackOverride.syncedLyrics,
        trackOverride.syncedLines
      )

      if (manualPayload) {
        return {
          status: 'hit',
          lyrics: applyTrackOffsetToPayload(manualPayload, trackOffsetMs),
          cached: false
        }
      }
    }

    const sidecarLyrics = await this.sidecarLookup(path)
    if (sidecarLyrics) {
      this.setLastError(null)
      return {
        ...sidecarLyrics,
        lyrics: applyTrackOffsetToPayload(sidecarLyrics.lyrics, trackOffsetMs)
      }
    }

    if (!options.forceRefresh) {
      const cached = this.libraryApi.getLyricsCache(path, metadataSignature)
      if (cached) {
        const shouldRefreshEmbedded = cached.source === 'embedded'
          && hasLeakedEnhancedLrcMarkers(cached)
        if (!shouldRefreshEmbedded) {
          if (cached.source === 'lrclib' && this.enabled && !this.pool) {
            lrclibCached = cached
          } else {
            const cachedResult = this.createLookupResultFromCache(cached, trackOffsetMs)
            if (cachedResult) return cachedResult
          }
        }
      }
    }

    const embedded = await this.embeddedResolver(path)
    if (embedded) {
      this.setLastError(null)
      await this.libraryApi.upsertLyricsCache({
        trackPath: path,
        metadataSignature,
        status: 'hit',
        source: 'embedded',
        provider: embedded.provider,
        plainLyrics: embedded.plainLyrics,
        syncedLyrics: embedded.syncedLyrics,
        syncedLines: embedded.syncedLines
      })
      return {
        status: 'hit',
        lyrics: applyTrackOffsetToPayload(embedded, trackOffsetMs),
        cached: false
      }
    }

    if (!this.enabled) {
      return {
        status: 'not_found',
        reason: 'online-disabled'
      }
    }

    if (this.pool) {
      return this.lookupOnlineWithPool(normalizedQuery, metadataSignature, trackOffsetMs, options)
    }

    const soronaAggregate: { promise: Promise<SoronaOnlineLookupResult> | null } = { promise: null }
    const outcomes = new Map<LyricsSourceId, OnlineSourceOutcome>()

    for (const source of this.sourcePriority) {
      if (source === 'lrclib' && lrclibCached) {
        if (lrclibCached.status === 'not_found' && outcomes.get('xlrcdb')?.status === 'not_found') {
          await this.cacheOnlineNotFound(path, metadataSignature)
        }
        const cachedResult = this.createLookupResultFromCache(lrclibCached, trackOffsetMs)
        if (cachedResult) {
          this.setLastError(null)
          return cachedResult
        }
      }

      const outcome = await this.lookupOnlineSource(
        source,
        normalizedQuery,
        metadataSignature,
        options,
        soronaAggregate
      )
      outcomes.set(source, outcome)

      if (outcome.status === 'hit') {
        this.setLastError(null)
        const cacheEntry = this.resolveCacheEntry(outcome)
        await this.libraryApi.upsertLyricsCache({
          trackPath: path,
          metadataSignature,
          status: 'hit',
          source: cacheEntry.source,
          provider: cacheEntry.provider,
          plainLyrics: outcome.lyrics.plainLyrics,
          syncedLyrics: outcome.lyrics.syncedLyrics,
          syncedLines: outcome.lyrics.syncedLines
        })
        return {
          status: 'hit',
          lyrics: applyTrackOffsetToPayload(outcome.lyrics, trackOffsetMs),
          cached: false
        }
      }
    }

    const lrclibOutcome = outcomes.get('lrclib')
    if (lrclibOutcome?.status === 'provider_unavailable') {
      this.setLastError(null)
      return {
        status: 'not_found',
        reason: 'provider-unavailable'
      }
    }

    if (lrclibOutcome?.status === 'transient_error') {
      this.setLastError(lrclibOutcome.message)
      return {
        status: 'transient_error',
        message: lrclibOutcome.message,
        code: lrclibOutcome.code
      }
    }

    this.setLastError(null)
    const xlrcdbOutcome = outcomes.get('xlrcdb')
    if (xlrcdbOutcome?.status === 'not_found' && lrclibOutcome?.status === 'not_found') {
      await this.cacheOnlineNotFound(path, metadataSignature)
    }
    return {
      status: 'not_found',
      reason: 'provider-not-found'
    }
  }

  private async lookupOnlineWithPool(
    query: LyricsTrackQuery,
    metadataSignature: string,
    trackOffsetMs: number,
    options: { forceRefresh?: boolean }
  ): Promise<LyricsLookupResult> {
    const pool = this.pool!
    const resolved = await pool.resolve(query, { forceRefresh: options.forceRefresh })

    if (resolved.status === 'hit') {
      this.setLastError(null)
      await this.persistOnlineHit(query.path, metadataSignature, resolved.lyrics, resolved.key)
      return {
        status: 'hit',
        lyrics: applyTrackOffsetToPayload(resolved.lyrics, trackOffsetMs),
        cached: resolved.cached
      }
    }

    const xlrcdb = await this.lookupOnlineSource(
      'xlrcdb',
      query,
      metadataSignature,
      options,
      { promise: null }
    )
    if (xlrcdb.status === 'hit') {
      this.setLastError(null)
      await this.persistOnlineHit(query.path, metadataSignature, xlrcdb.lyrics)
      return {
        status: 'hit',
        lyrics: applyTrackOffsetToPayload(xlrcdb.lyrics, trackOffsetMs),
        cached: false
      }
    }

    const failure = resolved.status === 'transient_error'
      ? resolved.message
      : xlrcdb.status === 'transient_error'
        ? xlrcdb.message
        : null
    if (failure) {
      this.setLastError(failure)
      return {
        status: 'transient_error',
        message: failure,
        code: xlrcdb.status === 'transient_error' ? xlrcdb.code : undefined
      }
    }

    this.setLastError(null)
    await this.cacheOnlineNotFound(query.path, metadataSignature)
    return { status: 'not_found', reason: 'provider-not-found' }
  }

  private async persistOnlineHit(
    trackPath: string,
    metadataSignature: string,
    lyrics: LyricsPayload,
    sourceKey: string | null = lyrics.sourceKey ?? null
  ): Promise<void> {
    await this.libraryApi.upsertLyricsCache({
      trackPath,
      metadataSignature,
      status: 'hit',
      source: toLyricsCacheSource(lyrics),
      provider: lyrics.provider,
      sourceKey,
      plainLyrics: lyrics.plainLyrics,
      syncedLyrics: lyrics.syncedLyrics,
      syncedLines: lyrics.syncedLines
    })
  }

  async discoverSourceReports(
    query: LyricsTrackQuery,
    options: { forceRefresh?: boolean } = {}
  ): Promise<LyricsSourceReport[]> {
    const normalizedQuery = normalizeOnlineTrackQuery(query)
    if (!normalizedQuery || !this.enabled) return []

    const metadataSignature = createMetadataSignature(normalizedQuery)
    const trackOverride = this.libraryApi.getLyricsTrackOverride(normalizedQuery.path)
    const trackOffsetMs = trackOverride?.syncOffsetMs ?? 0

    if (this.pool) {
      const [reports, xlrcdbOutcome] = await Promise.all([
        this.pool.discover(normalizedQuery, { forceRefresh: options.forceRefresh }),
        this.xlrcdb
          ? this.lookupOnlineSource('xlrcdb', normalizedQuery, metadataSignature, options, { promise: null })
              .catch((): OnlineSourceOutcome => ({ source: 'xlrcdb', status: 'not_found' }))
          : Promise.resolve<OnlineSourceOutcome>({ source: 'xlrcdb', status: 'not_found' })
      ])
      const mapped = reports.map((report) => (
        report.lyrics ? { ...report, lyrics: applyTrackOffsetToPayload(report.lyrics, trackOffsetMs) } : report
      ))
      if (xlrcdbOutcome.status === 'hit') {
        mapped.push({
          source: 'xlrcdb',
          provider: 'xlrcdb',
          label: LYRICS_SOURCE_LABELS.xlrcdb,
          syncType: xlrcdbOutcome.syncType,
          availability: 'available',
          message: null,
          cached: false,
          lyrics: applyTrackOffsetToPayload(xlrcdbOutcome.lyrics, trackOffsetMs)
        })
      }
      return mapped
    }

    const soronaAggregate: { promise: Promise<SoronaOnlineLookupResult> | null } = { promise: null }
    const soronaOutcomes = this.sorona?.lookupAll
      ? new Map((await this.sorona.lookupAll(normalizedQuery)).map(
        (result) => [result.source, mapSoronaOutcome(result.source, result)]
      ))
      : null

    const outcomes = await Promise.all(
      this.sourcePriority.map((source) => {
        if ((source === 'binimum' || source === 'unison') && soronaOutcomes) {
          return Promise.resolve(soronaOutcomes.get(source) ?? { source, status: 'not_found' as const })
        }
        return this.lookupOnlineSource(
          source,
          normalizedQuery,
          metadataSignature,
          options,
          soronaAggregate
        )
      })
    )

    return outcomes.map((outcome): LyricsSourceReport => {
      const base = {
        source: outcome.source,
        provider: outcome.status === 'hit' ? outcome.lyrics.provider : outcome.source,
        label: LYRICS_SOURCE_LABELS[outcome.source],
        cached: false
      }
      if (outcome.status === 'hit') {
        return {
          ...base,
          syncType: outcome.syncType,
          availability: 'available',
          message: null,
          lyrics: applyTrackOffsetToPayload(outcome.lyrics, trackOffsetMs)
        }
      }
      return {
        ...base,
        syncType: 'unsynced',
        availability: outcome.status === 'transient_error' || outcome.status === 'provider_unavailable'
          ? 'error'
          : outcome.status === 'skipped'
            ? 'unsupported'
            : 'not_available',
        message: outcome.status === 'transient_error' ? outcome.message : null,
        lyrics: null
      }
    })
  }

  async discoverSources(
    query: LyricsTrackQuery,
    options: { forceRefresh?: boolean } = {}
  ): Promise<LyricsSourceCandidate[]> {
    const reports = await this.discoverSourceReports(query, options)
    return reports
      .map(toLyricsSourceCandidate)
      .filter((candidate): candidate is LyricsSourceCandidate => candidate !== null)
  }

  private resolveCacheEntry(outcome: Extract<OnlineSourceOutcome, { status: 'hit' }>): {
    source: 'binimum' | 'unison' | 'xlrcdb' | 'lrclib'
    provider: 'binimum' | 'unison' | 'xlrcdb' | 'lrclib'
  } {
    if (outcome.source === 'binimum' || outcome.source === 'unison') {
      const resolved = outcome.lyrics.source === 'unison' ? 'unison' : 'binimum'
      return { source: resolved, provider: resolved }
    }
    return { source: outcome.source, provider: outcome.source }
  }

  private async lookupOnlineSource(
    source: LyricsSourceId,
    query: LyricsTrackQuery,
    metadataSignature: string,
    options: { forceRefresh?: boolean },
    soronaAggregate: { promise: Promise<SoronaOnlineLookupResult> | null }
  ): Promise<OnlineSourceOutcome> {
    if (source === 'binimum' || source === 'unison') {
      if (!this.sorona) return { source, status: 'not_found' }

      if (this.sorona.lookupSource) {
        const result = await this.sorona.lookupSource(source, query)
        return mapSoronaOutcome(source, result)
      }

      soronaAggregate.promise ??= this.sorona.lookup(query)
      const aggregate = await soronaAggregate.promise
      return mapSoronaOutcome(source, aggregate)
    }

    if (source === 'xlrcdb') {
      const result = await this.xlrcdb.lookup(query, metadataSignature, {
        forceRefresh: options.forceRefresh
      })
      if (result.status === 'hit') {
        return { source, status: 'hit', lyrics: result.lyrics, syncType: deriveLyricsSyncType(result.lyrics) }
      }
      if (result.status === 'skipped') return { source, status: 'skipped' }
      if (result.status === 'provider_unavailable') return { source, status: 'provider_unavailable' }
      if (result.status === 'transient_error') {
        return { source, status: 'transient_error', message: result.message, code: result.code }
      }
      return { source, status: 'not_found' }
    }

    const result = await this.lrclib.lookup(query, metadataSignature, {
      forceRefresh: options.forceRefresh
    })
    if (result.status === 'hit') {
      return { source, status: 'hit', lyrics: result.lyrics, syncType: deriveLyricsSyncType(result.lyrics) }
    }
    if (result.status === 'provider_unavailable') return { source, status: 'provider_unavailable' }
    if (result.status === 'transient_error') {
      return { source, status: 'transient_error', message: result.message, code: result.code }
    }
    return { source, status: 'not_found' }
  }

  private createLookupResultFromCache(
    cached: library.LyricsCacheEntry,
    trackOffsetMs: number
  ): LyricsLookupResult | null {
    if (cached.status === 'hit') {
      const payload = createLyricsPayload(
        cached.source,
        cached.provider,
        cached.format,
        cached.plainLyrics,
        cached.syncedLyrics,
        cached.syncedLines
      )
      if (!payload) return null
      const keyed: LyricsPayload = cached.sourceKey ? { ...payload, sourceKey: cached.sourceKey } : payload
      return {
        status: 'hit',
        lyrics: applyTrackOffsetToPayload(keyed, trackOffsetMs),
        cached: true
      }
    }

    return {
      status: 'not_found',
      reason: cached.source === 'embedded' ? 'embedded-missing' : 'provider-not-found'
    }
  }

  private async cacheOnlineNotFound(trackPath: string, metadataSignature: string): Promise<void> {
    await this.libraryApi.upsertLyricsCache({
      trackPath,
      metadataSignature,
      status: 'not_found',
      source: 'xlrcdb',
      provider: 'xlrcdb',
      plainLyrics: null,
      syncedLyrics: null,
      syncedLines: []
    })
  }
}
