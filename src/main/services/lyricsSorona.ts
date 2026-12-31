import type { LyricsLine, LyricsPayload, LyricsTrackQuery, LyricsWord } from '../../types/lyrics.ts'

export type SoronaSyncType = 'syllable' | 'word' | 'line' | 'unsynced'

export type SoronaSourceKey =
  | 'bLyrics-richsynced'
  | 'unison-richsynced'
  | 'binimum-richsynced'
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

export interface SoronaSourceDefinition {
  key: SoronaSourceKey
  displayName: string
  syncType: SoronaSyncType
  priority: number
}

export const SORONA_LYRICS_SOURCES: readonly SoronaSourceDefinition[] = [
  { key: 'bLyrics-richsynced', displayName: 'Better Lyrics', syncType: 'syllable', priority: 0 },
  { key: 'unison-richsynced', displayName: 'Unison', syncType: 'syllable', priority: 1 },
  { key: 'binimum-richsynced', displayName: 'BiniLyrics', syncType: 'syllable', priority: 2 },
  { key: 'unison-wordsynced', displayName: 'Unison', syncType: 'word', priority: 3 },
  { key: 'portato-richsynced', displayName: 'Better Lyrics Portato', syncType: 'word', priority: 4 },
  { key: 'musixmatch-richsync', displayName: 'Musixmatch', syncType: 'word', priority: 5 },
  { key: 'bLyrics-synced', displayName: 'Better Lyrics', syncType: 'line', priority: 6 },
  { key: 'unison-synced', displayName: 'Unison', syncType: 'line', priority: 7 },
  { key: 'yt-captions', displayName: 'YouTube', syncType: 'line', priority: 8 },
  { key: 'binimum-synced', displayName: 'BiniLyrics', syncType: 'line', priority: 9 },
  { key: 'lrclib-synced', displayName: 'LRCLib', syncType: 'line', priority: 10 },
  { key: 'legato-synced', displayName: 'Better Lyrics Legato', syncType: 'line', priority: 11 },
  { key: 'musixmatch-synced', displayName: 'Musixmatch', syncType: 'line', priority: 12 },
  { key: 'yt-lyrics', displayName: 'YouTube', syncType: 'unsynced', priority: 13 },
  { key: 'unison-plain', displayName: 'Unison', syncType: 'unsynced', priority: 14 },
  { key: 'lrclib-plain', displayName: 'LRCLib', syncType: 'unsynced', priority: 15 }
] as const

export const BINIMUM_DEFAULT_MIRRORS = [
  'https://lyricsplus.binimum.org',
  'https://lyricsplus.prjktla.my.id'
] as const

export const UNISON_DEFAULT_BASE_URL = 'https://unison.betterlyrics.org'
export const SORONA_REQUEST_TIMEOUT_MS = 8_000

export interface SoronaFetchResponse {
  ok: boolean
  status: number
  json: () => Promise<unknown>
}

export type SoronaFetch = (
  url: string,
  init: { signal?: AbortSignal; headers?: Record<string, string> }
) => Promise<SoronaFetchResponse>

const defaultFetch: SoronaFetch = (url, init) => fetch(url, init) as unknown as Promise<SoronaFetchResponse>

export type SoronaLookupResult =
  | {
    status: 'hit'
    lyrics: LyricsPayload
    sourceKey: SoronaSourceKey
    syncType: SoronaSyncType
    filledSourceKeys: SoronaSourceKey[]
  }
  | { status: 'not_found' }
  | { status: 'transient_error'; message: string }

type ProviderOutcome =
  | { kind: 'hit'; lyrics: LyricsPayload }
  | { kind: 'not_found' }
  | { kind: 'transient_error'; message: string }

export type SoronaSourceName = 'binimum' | 'unison'

export type SoronaSourceResult =
  | {
    source: SoronaSourceName
    status: 'hit'
    lyrics: LyricsPayload
    sourceKey: SoronaSourceKey
    syncType: SoronaSyncType
    filledSourceKeys: SoronaSourceKey[]
  }
  | { source: SoronaSourceName; status: 'not_found' }
  | { source: SoronaSourceName; status: 'transient_error'; message: string }

export interface BinimumLyricsClientOptions {
  mirrors?: readonly string[]
  requestTimeoutMs?: number
  fetch?: SoronaFetch
}

export interface UnisonLyricsClientOptions {
  baseUrl?: string
  requestTimeoutMs?: number
  fetch?: SoronaFetch
  keyId?: string
}

function normalizeBaseUrl(value: string): string {
  return value.trim().replace(/\/+$/, '')
}

function normalizeTimestampMs(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0, Math.floor(value))
    : null
}

function normalizeDurationSeconds(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.round(value)
    : null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function formatTimestamp(ms: number): string {
  const safeMs = Math.max(0, Math.floor(ms))
  const minutes = Math.floor(safeMs / 60_000)
  const seconds = Math.floor((safeMs % 60_000) / 1_000)
  const millis = safeMs % 1_000
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(millis).padStart(3, '0')}`
}

export function createEnhancedLrc(lines: LyricsLine[]): string | null {
  const rendered: string[] = []
  for (const line of lines) {
    if (line.kind === 'silence') continue
    const text = line.text.trim()
    if (!text) continue
    const lineStamp = `[${formatTimestamp(line.timestampMs)}]`
    if (line.words && line.words.length > 0) {
      const words = line.words
        .map((word) => `<${formatTimestamp(word.timestampMs)}>${word.text}`)
        .join('')
      rendered.push(`${lineStamp}${words}`)
    } else {
      rendered.push(`${lineStamp}${text}`)
    }
  }
  return rendered.length > 0 ? rendered.join('\n') : null
}

function toPlainText(lines: LyricsLine[]): string | null {
  const text = lines
    .filter((line) => line.kind !== 'silence' && line.text.trim().length > 0)
    .map((line) => line.text.trim())
    .join('\n')
  return text.length > 0 ? text : null
}

function createSyncedPayload(source: 'binimum' | 'unison', lines: LyricsLine[]): LyricsPayload | null {
  if (lines.length === 0) return null
  return {
    source,
    provider: source,
    format: 'lrc',
    plainLyrics: toPlainText(lines),
    syncedLyrics: createEnhancedLrc(lines),
    syncedLines: lines
  }
}

function parseSyllabusWords(raw: unknown, lineText: string): LyricsWord[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined

  const words: LyricsWord[] = []
  for (const entry of raw) {
    if (!isRecord(entry)) continue
    const text = typeof entry.text === 'string' ? entry.text : null
    const timestampMs = normalizeTimestampMs(entry.time)
    const durationMs = normalizeTimestampMs(entry.duration)
    if (text === null || timestampMs === null) continue
    if (text.length === 0) continue
    words.push({
      timestampMs,
      text,
      ...(durationMs !== null && durationMs > 0 ? { durationMs } : {})
    })
  }
  if (words.length === 0) return undefined

  const joined = words.map((word) => word.text).join('')
  if (joined.trim() !== lineText.trim()) return undefined
  return words
}

export function parseBinimumLyricsResponse(raw: unknown): LyricsPayload | null {
  if (!isRecord(raw)) return null
  const lyrics = raw.lyrics
  if (!Array.isArray(lyrics) || lyrics.length === 0) return null

  const lines: LyricsLine[] = []
  for (const entry of lyrics) {
    if (!isRecord(entry)) continue
    const text = typeof entry.text === 'string' ? entry.text.trim() : ''
    const timestampMs = normalizeTimestampMs(entry.time)
    if (timestampMs === null) continue
    if (!text) {
      lines.push({ timestampMs, text: '', kind: 'silence' })
      continue
    }
    const words = parseSyllabusWords(entry.syllabus, text)
    const lineDurationMs = normalizeTimestampMs(entry.duration)
    lines.push({
      timestampMs,
      ...(lineDurationMs !== null && lineDurationMs > 0
        ? { endTimestampMs: timestampMs + lineDurationMs }
        : {}),
      text,
      ...(words ? { words } : {})
    })
  }

  if (lines.length === 0) return null
  lines.sort((left, right) => left.timestampMs - right.timestampMs)
  return createSyncedPayload('binimum', lines)
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, code: string) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&amp;/g, '&')
}

function parseTtmlTime(value: string | undefined): number | null {
  if (!value) return null
  const trimmed = value.trim()
  if (!trimmed) return null

  const clockMatch = trimmed.match(/^(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:\.(\d{1,3}))?$/)
  if (clockMatch) {
    const hours = clockMatch[1] ? Number(clockMatch[1]) : 0
    const minutes = Number(clockMatch[2])
    const seconds = Number(clockMatch[3])
    const millis = clockMatch[4] ? Number(clockMatch[4].padEnd(3, '0')) : 0
    return ((hours * 60 + minutes) * 60 + seconds) * 1_000 + millis
  }

  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    return Math.round(Number(trimmed) * 1_000)
  }

  const offsetMatch = trimmed.match(/^(\d+(?:\.\d+)?)(ms|s|m)$/)
  if (offsetMatch) {
    const amount = Number(offsetMatch[1])
    if (offsetMatch[2] === 'ms') return Math.round(amount)
    if (offsetMatch[2] === 'm') return Math.round(amount * 60_000)
    return Math.round(amount * 1_000)
  }

  return null
}

function readAttribute(attributes: string, name: string): string | undefined {
  const pattern = new RegExp(`(?:^|\\s)${name}\\s*=\\s*"([^"]*)"`, 'i')
  const match = attributes.match(pattern)
  return match?.[1]
}

function stripTags(value: string): string {
  return value.replace(/<[^>]*>/g, '')
}

function extractSpanLineText(rawInner: string): string {
  const parts: string[] = []
  const spanPattern = /<span\b[^>]*>([\s\S]*?)<\/span>/gi
  let lastIndex = 0
  let span: RegExpExecArray | null
  while ((span = spanPattern.exec(rawInner)) !== null) {
    const between = rawInner.slice(lastIndex, span.index)
    if (between && /\s/.test(between) && parts.length > 0 && !/\s$/.test(parts[parts.length - 1])) {
      parts.push(' ')
    }
    const text = decodeXmlEntities(stripTags(span[1] ?? ''))
    if (text) parts.push(text)
    lastIndex = spanPattern.lastIndex
  }
  const result = parts.length > 0
    ? parts.join('')
    : decodeXmlEntities(stripTags(rawInner))
  return result.replace(/\s+/g, ' ').trim()
}

function parseItunesMetadataMaps(ttml: string): {
  translationsByKey: Map<string, Array<{ lang: string; text: string }>>
  romanizationsByKey: Map<string, string>
} {
  const translationsByKey = new Map<string, Array<{ lang: string; text: string }>>()
  const romanizationsByKey = new Map<string, string>()

  const translationsBlock = ttml.match(/<translations\b[^>]*>([\s\S]*?)<\/translations>/i)
  if (translationsBlock) {
    const groupPattern = /<translation\b([^>]*)>([\s\S]*?)<\/translation>/gi
    let group: RegExpExecArray | null
    while ((group = groupPattern.exec(translationsBlock[1])) !== null) {
      const lang = readAttribute(group[1] ?? '', 'xml:lang') ?? readAttribute(group[1] ?? '', 'lang') ?? ''
      if (!lang.trim()) continue
      const textPattern = /<text\b([^>]*)>([\s\S]*?)<\/text>/gi
      let textMatch: RegExpExecArray | null
      while ((textMatch = textPattern.exec(group[2])) !== null) {
        const key = readAttribute(textMatch[1] ?? '', 'for')
        const value = extractSpanLineText(textMatch[2] ?? '')
        if (!key || !value) continue
        const existing = translationsByKey.get(key) ?? []
        existing.push({ lang: lang.trim(), text: value })
        translationsByKey.set(key, existing)
      }
    }
  }

  const translitBlock = ttml.match(/<transliterations\b[^>]*>([\s\S]*?)<\/transliterations>/i)
  if (translitBlock) {
    const groupPattern = /<transliteration\b([^>]*)>([\s\S]*?)<\/transliteration>/gi
    let group: RegExpExecArray | null
    while ((group = groupPattern.exec(translitBlock[1])) !== null) {
      const textPattern = /<text\b([^>]*)>([\s\S]*?)<\/text>/gi
      let textMatch: RegExpExecArray | null
      while ((textMatch = textPattern.exec(group[2])) !== null) {
        const key = readAttribute(textMatch[1] ?? '', 'for')
        const value = extractSpanLineText(textMatch[2] ?? '')
        if (!key || !value || romanizationsByKey.has(key)) continue
        romanizationsByKey.set(key, value)
      }
    }
  }

  return { translationsByKey, romanizationsByKey }
}

export function parseTtmlLyrics(ttml: string): LyricsLine[] {
  if (typeof ttml !== 'string' || !ttml.includes('<p')) return []

  const { translationsByKey, romanizationsByKey } = parseItunesMetadataMaps(ttml)
  const lines: LyricsLine[] = []
  const paragraphPattern = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi
  let paragraph: RegExpExecArray | null
  while ((paragraph = paragraphPattern.exec(ttml)) !== null) {
    const attributes = paragraph[1] ?? ''
    const body = paragraph[2] ?? ''
    const timestampMs = parseTtmlTime(readAttribute(attributes, 'begin'))
    if (timestampMs === null) continue
    const endTimestampMs = parseTtmlTime(readAttribute(attributes, 'end'))
    const itunesKey = readAttribute(attributes, 'itunes:key') ?? readAttribute(attributes, 'xml:id') ?? ''

    const words: LyricsWord[] = []
    const inlineTranslations: Array<{ lang: string; text: string }> = []
    let inlineRomanization: string | null = null
    let lastSpanEnd = 0
    const spanPattern = /<span\b([^>]*)>([\s\S]*?)<\/span>/gi
    let span: RegExpExecArray | null
    while ((span = spanPattern.exec(body)) !== null) {
      const spanAttributes = span[1] ?? ''
      const role = (readAttribute(spanAttributes, 'ttm:role') ?? readAttribute(spanAttributes, 'role') ?? '').toLowerCase()
      const rawText = decodeXmlEntities(stripTags(span[2] ?? '')).replace(/\s+/g, ' ')
      const between = body.slice(lastSpanEnd, span.index)
      lastSpanEnd = spanPattern.lastIndex

      if (role === 'x-translation') {
        const cleaned = rawText.trim()
        if (cleaned) {
          const lang = readAttribute(spanAttributes, 'xml:lang') ?? readAttribute(spanAttributes, 'lang') ?? 'en'
          inlineTranslations.push({ lang: lang.trim(), text: cleaned })
        }
        continue
      }
      if (role === 'x-roman') {
        const cleaned = rawText.trim()
        if (cleaned && !inlineRomanization) inlineRomanization = cleaned
        continue
      }

      if (!rawText.trim()) continue
      // Preserve inter-span whitespace so words separated between tags do not concatenate.
      if (words.length > 0 && between && /\s/.test(between) && !/\s$/.test(words[words.length - 1].text)) {
        words[words.length - 1] = {
          ...words[words.length - 1],
          text: `${words[words.length - 1].text} `
        }
      }
      const spanTime = parseTtmlTime(readAttribute(spanAttributes, 'begin')) ?? timestampMs
      const spanEnd = parseTtmlTime(readAttribute(spanAttributes, 'end'))
      const spanDuration = spanEnd && spanEnd > spanTime ? spanEnd - spanTime : undefined
      words.push({
        timestampMs: spanTime,
        text: rawText,
        ...(spanDuration ? { durationMs: spanDuration } : {})
      })
    }

    const bodyWithoutMeta = body.replace(/<span\b[^>]*(?:ttm:)?role\s*=\s*"(?:x-translation|x-roman)"[^>]*>[\s\S]*?<\/span>/gi, '')
    const lineText = words.length > 0
      ? words.map((word) => word.text).join('').replace(/\s+/g, ' ').trim()
      : decodeXmlEntities(stripTags(bodyWithoutMeta)).replace(/\s+/g, ' ').trim()
    if (!lineText) continue

    const usableWords = words.length > 0 && words.map((word) => word.text).join('').replace(/\s+/g, ' ').trim() === lineText
      ? words
      : undefined

    const metaTranslations = itunesKey ? (translationsByKey.get(itunesKey) ?? []) : []
    const allTranslations = [...metaTranslations, ...inlineTranslations]
    const romanization = (itunesKey ? romanizationsByKey.get(itunesKey) : undefined) ?? inlineRomanization ?? undefined

    lines.push({
      timestampMs,
      ...(endTimestampMs !== null && endTimestampMs > timestampMs ? { endTimestampMs } : {}),
      text: lineText,
      ...(usableWords ? { words: usableWords } : {}),
      ...(romanization ? { romanization } : {}),
      ...(allTranslations.length > 0 ? { translations: allTranslations } : {})
    })
  }

  lines.sort((left, right) => left.timestampMs - right.timestampMs)
  return lines
}

async function fetchJson(
  fetchImpl: SoronaFetch,
  url: string,
  timeoutMs: number,
  headers?: Record<string, string>
): Promise<{ status: number; ok: boolean; body: unknown } | { error: string }> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetchImpl(url, { signal: controller.signal, headers })
    if (!response.ok) {
      return { status: response.status, ok: false, body: null }
    }
    const body = await response.json()
    return { status: response.status, ok: true, body }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { error: message }
  } finally {
    clearTimeout(timer)
  }
}

function buildBinimumUrl(baseUrl: string, query: LyricsTrackQuery): string {
  const params = new URLSearchParams()
  params.set('title', query.title)
  params.set('artist', query.artist)
  const duration = normalizeDurationSeconds(query.durationSeconds)
  if (duration !== null) params.set('duration', String(duration))
  return `${normalizeBaseUrl(baseUrl)}/v2/lyrics/get?${params.toString()}`
}

export class BinimumLyricsClient {
  private readonly mirrors: readonly string[]
  private readonly requestTimeoutMs: number
  private readonly fetchImpl: SoronaFetch

  constructor(options: BinimumLyricsClientOptions = {}) {
    this.mirrors = options.mirrors && options.mirrors.length > 0
      ? options.mirrors
      : BINIMUM_DEFAULT_MIRRORS
    this.requestTimeoutMs = options.requestTimeoutMs ?? SORONA_REQUEST_TIMEOUT_MS
    this.fetchImpl = options.fetch ?? defaultFetch
  }

  async lookup(query: LyricsTrackQuery): Promise<ProviderOutcome> {
    if (!query.title.trim() || !query.artist.trim()) return { kind: 'not_found' }

    const attempts = await Promise.all(this.mirrors.map(async (mirror) => {
      const url = buildBinimumUrl(mirror, query)
      const response = await fetchJson(
        this.fetchImpl,
        url,
        this.requestTimeoutMs,
        { Accept: 'application/json' }
      )
      if ('error' in response) {
        return { outcome: { kind: 'transient_error', message: response.error } as ProviderOutcome }
      }
      if (!response.ok) {
        return { outcome: { kind: 'not_found' } as ProviderOutcome }
      }
      const payload = parseBinimumLyricsResponse(response.body)
      return {
        outcome: payload
          ? ({ kind: 'hit', lyrics: payload } as ProviderOutcome)
          : ({ kind: 'not_found' } as ProviderOutcome),
        rich: Boolean(payload?.syncedLines.some((line) => (line.words?.length ?? 0) > 0))
      }
    }))

    const hits = attempts.filter((attempt) => attempt.outcome.kind === 'hit')
    if (hits.length > 0) {
      const rich = hits.find((attempt) => attempt.rich)
      return (rich ?? hits[0]).outcome
    }

    const failure = attempts.find((attempt) => attempt.outcome.kind === 'transient_error')
    if (failure) return failure.outcome
    return { kind: 'not_found' }
  }
}

function extractVideoId(path: string): string | null {
  const match = path.match(/^(?:youtube_music|youtube):\/\/([A-Za-z0-9_-]{6,})/)
  return match?.[1] ?? null
}

function buildUnisonUrl(baseUrl: string, query: LyricsTrackQuery, videoId: string): string {
  const params = new URLSearchParams()
  params.set('v', videoId)
  params.set('song', query.title)
  params.set('artist', query.artist)
  const duration = normalizeDurationSeconds(query.durationSeconds)
  if (duration !== null) params.set('duration', String(duration))
  if (query.album) params.set('album', query.album)
  return `${normalizeBaseUrl(baseUrl)}/lyrics?${params.toString()}`
}

export class UnisonLyricsClient {
  private readonly baseUrl: string
  private readonly requestTimeoutMs: number
  private readonly fetchImpl: SoronaFetch
  private readonly keyId: string | null

  constructor(options: UnisonLyricsClientOptions = {}) {
    this.baseUrl = options.baseUrl ?? UNISON_DEFAULT_BASE_URL
    this.requestTimeoutMs = options.requestTimeoutMs ?? SORONA_REQUEST_TIMEOUT_MS
    this.fetchImpl = options.fetch ?? defaultFetch
    this.keyId = options.keyId?.trim() || null
  }

  async lookup(query: LyricsTrackQuery): Promise<ProviderOutcome> {
    const videoId = extractVideoId(query.path)
    if (!videoId || !query.title.trim() || !query.artist.trim()) return { kind: 'not_found' }

    const headers: Record<string, string> = { Accept: 'application/json' }
    if (this.keyId) headers['x-key-id'] = this.keyId

    const response = await fetchJson(
      this.fetchImpl,
      buildUnisonUrl(this.baseUrl, query, videoId),
      this.requestTimeoutMs,
      headers
    )
    if ('error' in response) return { kind: 'transient_error', message: response.error }
    if (!response.ok) return { kind: 'not_found' }

    if (!isRecord(response.body)) return { kind: 'not_found' }
    const data = response.body.data
    if (!isRecord(data)) return { kind: 'not_found' }
    const ttml = typeof data.lyrics === 'string' ? data.lyrics : null
    if (!ttml) return { kind: 'not_found' }

    const lines = parseTtmlLyrics(ttml)
    const payload = createSyncedPayload('unison', lines)
    return payload ? { kind: 'hit', lyrics: payload } : { kind: 'not_found' }
  }
}

export interface SoronaLyricsChainOptions {
  binimum?: BinimumLyricsClient
  unison?: UnisonLyricsClient
  fetch?: SoronaFetch
  unisonEnabled?: boolean
  unisonKeyId?: string
}

export class SoronaLyricsChain {
  private readonly binimum: BinimumLyricsClient
  private readonly unison: UnisonLyricsClient | null

  constructor(options: SoronaLyricsChainOptions = {}) {
    const fetchImpl = options.fetch
    this.binimum = options.binimum ?? new BinimumLyricsClient({ fetch: fetchImpl })
    const unisonEnabled = options.unisonEnabled ?? true
    this.unison = options.unison
      ?? (unisonEnabled
        ? new UnisonLyricsClient({ fetch: fetchImpl, keyId: options.unisonKeyId })
        : null)
  }

  async lookup(query: LyricsTrackQuery): Promise<SoronaLookupResult> {
    const failures: string[] = []

    const binimumResult = await this.lookupSource('binimum', query)
    if (binimumResult.status === 'hit') {
      return {
        status: 'hit',
        lyrics: binimumResult.lyrics,
        sourceKey: binimumResult.sourceKey,
        syncType: binimumResult.syncType,
        filledSourceKeys: binimumResult.filledSourceKeys
      }
    }
    if (binimumResult.status === 'transient_error') failures.push(binimumResult.message)

    const unisonResult = await this.lookupSource('unison', query)
    if (unisonResult.status === 'hit') {
      return {
        status: 'hit',
        lyrics: unisonResult.lyrics,
        sourceKey: unisonResult.sourceKey,
        syncType: unisonResult.syncType,
        filledSourceKeys: unisonResult.filledSourceKeys
      }
    }
    if (unisonResult.status === 'transient_error') failures.push(unisonResult.message)

    if (failures.length > 0) {
      return { status: 'transient_error', message: failures.join('; ') }
    }
    return { status: 'not_found' }
  }

  async lookupSource(source: SoronaSourceName, query: LyricsTrackQuery): Promise<SoronaSourceResult> {
    if (source === 'binimum') {
      return this.toSourceResult('binimum', await this.binimum.lookup(query))
    }
    if (!this.unison) return { source: 'unison', status: 'not_found' }
    return this.toSourceResult('unison', await this.unison.lookup(query))
  }

  async lookupAll(query: LyricsTrackQuery): Promise<SoronaSourceResult[]> {
    const [binimum, unison] = await Promise.all([
      this.lookupSource('binimum', query),
      this.lookupSource('unison', query)
    ])
    return [binimum, unison]
  }

  private toSourceResult(source: SoronaSourceName, outcome: ProviderOutcome): SoronaSourceResult {
    if (outcome.kind === 'hit') {
      const rich = outcome.lyrics.syncedLines.some((line) => (line.words?.length ?? 0) > 0)
      const sourceKey: SoronaSourceKey = source === 'binimum'
        ? (rich ? 'binimum-richsynced' : 'binimum-synced')
        : (rich ? 'unison-richsynced' : 'unison-synced')
      return {
        source,
        status: 'hit',
        lyrics: outcome.lyrics,
        sourceKey,
        syncType: rich ? 'syllable' : 'line',
        filledSourceKeys: [sourceKey]
      }
    }
    if (outcome.kind === 'transient_error') {
      return { source, status: 'transient_error', message: outcome.message }
    }
    return { source, status: 'not_found' }
  }
}
