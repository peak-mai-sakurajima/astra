import { createScriptClassifier } from '../../shared/lyrics/nonLatinScript'
import type {
  LyricsEnrichLineResult,
  LyricsEnrichRequest,
  LyricsEnrichResponse
} from '../../types/lyrics'

export const UNISON_TRANSLATE_URL = 'https://unison.betterlyrics.org/translate'
export const GOOGLE_TRANSLATE_URL = 'https://translate.googleapis.com/translate_a/single'

const DEFAULT_TIMEOUT_MS = 6_000
const CACHE_TTL_MS = 30 * 60_000
const MAX_CACHE_ENTRIES = 256
const GOOGLE_BATCH_MAX_CHARS = 1_100
const GOOGLE_TRANSLATE_CLIENT = 'dict-chrome-ex'
const ROMANIZE_CONCURRENCY = 6
const JAPANESE_ROMANIZE_SEPARATOR = ' \u00b6 '
const JAPANESE_ROMANIZE_SPLIT_CHAR = '\u00b6'
const CJK_RADICAL_OR_COMPAT_PATTERN = /[\u2e80-\u2fdf\uf900-\ufaff]/g

// Apple Music / Better Lyrics / BiniLyrics emit Kangxi radicals (e.g. U+2F06/U+2F08)
// in Japanese lines, which Google ja-Latn romanizes as Mandarin pinyin unless NFKC-normalized.
function normalizeCjkRadicalsForGoogle(text: string): string {
  return text.replace(CJK_RADICAL_OR_COMPAT_PATTERN, (char) => char.normalize('NFKC'))
}

type FetchJsonOutcome =
  | { kind: 'ok'; data: unknown }
  | { kind: 'transient_error' }
  | { kind: 'error' }

export type TranslationFetch = (
  input: string | URL,
  init?: RequestInit
) => Promise<Response>

export interface LyricsTranslationServiceOptions {
  fetch?: TranslationFetch
  now?: () => number
  timeoutMs?: number
  unisonTranslateUrl?: string
  googleTranslateUrl?: string
}

interface CacheEntry<T> {
  value: T
  expiresAt: number
}

interface UnisonApiLine {
  translation?: unknown
  romanization?: unknown
  needsTranslation?: unknown
}

interface UnisonApiResponse {
  lines?: unknown
  detectedLang?: unknown
}

function normalizeLanguageCode(lang: string | null | undefined): string {
  const trimmed = typeof lang === 'string' ? lang.trim() : ''
  return trimmed || 'en'
}

function baseLanguageCode(lang: string | null | undefined): string {
  const normalized = normalizeLanguageCode(lang).toLowerCase()
  const hyphen = normalized.indexOf('-')
  return hyphen > 0 ? normalized.slice(0, hyphen) : normalized
}

function normalizeCompareText(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase()
}

function sameText(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false
  return normalizeCompareText(a) === normalizeCompareText(b)
}

function toGoogleRomanizationSourceLang(lang: string | null): string {
  if (!lang) return 'auto'
  const lower = lang.toLowerCase()
  if (lower === 'zh') return 'zh-CN'
  return lang
}

function parseGoogleTranslationChunks(data: unknown): { text: string; detectedLang: string | null } | null {
  if (!Array.isArray(data) || !Array.isArray(data[0])) return null
  const parts: string[] = []
  for (const segment of data[0]) {
    if (Array.isArray(segment) && typeof segment[0] === 'string') {
      parts.push(segment[0])
    }
  }
  const combined = parts.join('')
  if (!combined.trim()) return null
  const detectedLang = typeof data[2] === 'string' && data[2].trim() ? data[2].trim() : null
  return { text: combined, detectedLang }
}

function parseGoogleRomanizationChunks(
  data: unknown,
  allowTargetSlotFallback = true
): { romanization: string | null; detectedLang: string | null } {
  if (!Array.isArray(data) || !Array.isArray(data[0])) {
    return { romanization: null, detectedLang: null }
  }
  const chunks: string[] = []
  for (const segment of data[0]) {
    if (!Array.isArray(segment)) continue
    // segment[3] is the source-text romanization; segment[2] is the target-text romanization
    // which can contain translated words when tl=en-Latn and sl=auto.
    const rom = typeof segment[3] === 'string' && segment[3].trim()
      ? segment[3].trim()
      : allowTargetSlotFallback && typeof segment[2] === 'string' && segment[2].trim()
        ? segment[2].trim()
        : null
    if (rom) chunks.push(rom)
  }
  const romanization = chunks.length > 0 ? chunks.join(' ').replace(/\s+/g, ' ').trim() : null
  const detectedLang = typeof data[2] === 'string' && data[2].trim() ? data[2].trim() : null
  return { romanization, detectedLang }
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return []
  const results = new Array<R>(items.length)
  let cursor = 0

  const run = async (): Promise<void> => {
    while (cursor < items.length) {
      const index = cursor
      cursor += 1
      results[index] = await worker(items[index], index)
    }
  }

  const workerCount = Math.min(Math.max(1, limit), items.length)
  await Promise.all(Array.from({ length: workerCount }, () => run()))
  return results
}

export class LyricsTranslationService {
  private readonly fetchImpl: TranslationFetch
  private readonly now: () => number
  private readonly timeoutMs: number
  private readonly unisonTranslateUrl: string
  private readonly googleTranslateUrl: string
  private readonly cache = new Map<string, CacheEntry<LyricsEnrichResponse>>()
  private readonly inFlight = new Map<string, Promise<LyricsEnrichResponse>>()
  private readonly romanizeLineCache = new Map<string, CacheEntry<string | null>>()
  private readonly translateLineCache = new Map<string, CacheEntry<string | null>>()

  constructor(options: LyricsTranslationServiceOptions = {}) {
    this.fetchImpl = options.fetch ?? fetch
    this.now = options.now ?? Date.now
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
    this.unisonTranslateUrl = options.unisonTranslateUrl ?? UNISON_TRANSLATE_URL
    this.googleTranslateUrl = options.googleTranslateUrl ?? GOOGLE_TRANSLATE_URL
  }

  clearCache(): void {
    this.cache.clear()
    this.romanizeLineCache.clear()
    this.translateLineCache.clear()
  }

  private readCache<T>(map: Map<string, CacheEntry<T>>, key: string): T | undefined {
    const entry = map.get(key)
    if (!entry) return undefined
    if (entry.expiresAt <= this.now()) {
      map.delete(key)
      return undefined
    }
    map.delete(key)
    map.set(key, entry)
    return entry.value
  }

  private writeCache<T>(map: Map<string, CacheEntry<T>>, key: string, value: T): void {
    map.set(key, { value, expiresAt: this.now() + CACHE_TTL_MS })
    while (map.size > MAX_CACHE_ENTRIES) {
      const oldest = map.keys().next().value
      if (oldest === undefined) break
      map.delete(oldest)
    }
  }

  private async fetchJsonWithStatus(url: string, init: RequestInit): Promise<FetchJsonOutcome> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.timeoutMs)
    try {
      const response = await this.fetchImpl(url, { ...init, signal: controller.signal })
      if (!response.ok) {
        if (response.status === 408 || response.status === 429 || response.status >= 500) {
          return { kind: 'transient_error' }
        }
        return { kind: 'error' }
      }
      return { kind: 'ok', data: await response.json() }
    } catch {
      return { kind: 'transient_error' }
    } finally {
      clearTimeout(timer)
    }
  }

  private async fetchJson(url: string, init: RequestInit): Promise<unknown | null> {
    const outcome = await this.fetchJsonWithStatus(url, init)
    return outcome.kind === 'ok' ? outcome.data : null
  }

  private async fetchUnisonTranslate(
    texts: readonly string[],
    targetLanguage: string,
    videoId?: string
  ): Promise<{ lines: Array<{ translation: string | null; romanization: string | null; needsTranslation: boolean }>; detectedLang: string | null } | null> {
    if (texts.length === 0) return null

    const body: Record<string, unknown> = {
      lines: texts,
      to: targetLanguage
    }
    if (videoId) {
      body.videoId = videoId
    }

    const raw = await this.fetchJson(this.unisonTranslateUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify(body)
    })

    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
    const record = raw as UnisonApiResponse
    if (!Array.isArray(record.lines) || record.lines.length !== texts.length) return null

    const detectedLang = typeof record.detectedLang === 'string' && record.detectedLang.trim()
      ? record.detectedLang.trim()
      : null

    const lines = record.lines.map((entry, idx) => {
      const item = (entry && typeof entry === 'object' ? entry : {}) as UnisonApiLine
      const sourceText = texts[idx]
      const rawTranslation = typeof item.translation === 'string' && item.translation.trim()
        ? item.translation.trim()
        : null
      const rawRomanization = typeof item.romanization === 'string' && item.romanization.trim()
        ? item.romanization.trim()
        : null
      const needsTranslation = item.needsTranslation === false ? false : true
      const translation = needsTranslation && rawTranslation && !sameText(rawTranslation, sourceText)
        ? rawTranslation
        : null
      const romanization = rawRomanization && !sameText(rawRomanization, sourceText)
        ? rawRomanization
        : null
      return { translation, romanization, needsTranslation }
    })

    return { lines, detectedLang }
  }

  private async fetchGoogleTranslationSingle(
    text: string,
    targetLanguage: string
  ): Promise<{ translation: string | null; detectedLang: string | null; transientError: boolean }> {
    const cacheKey = `${targetLanguage}\u0000${text}`
    const cached = this.readCache(this.translateLineCache, cacheKey)
    if (cached !== undefined) {
      return { translation: cached, detectedLang: null, transientError: false }
    }

    const params = new URLSearchParams({
      client: GOOGLE_TRANSLATE_CLIENT,
      sl: 'auto',
      tl: targetLanguage,
      dt: 't',
      q: normalizeCjkRadicalsForGoogle(text)
    })
    const outcome = await this.fetchJsonWithStatus(`${this.googleTranslateUrl}?${params.toString()}`, {
      method: 'GET',
      headers: { Accept: 'application/json' }
    })
    if (outcome.kind === 'transient_error') {
      return { translation: null, detectedLang: null, transientError: true }
    }
    const parsed = outcome.kind === 'ok' ? parseGoogleTranslationChunks(outcome.data) : null
    if (!parsed) return { translation: null, detectedLang: null, transientError: false }

    const isSameLang = parsed.detectedLang
      ? baseLanguageCode(parsed.detectedLang) === baseLanguageCode(targetLanguage)
      : false
    const cleaned = parsed.text.trim()
    const translation = !isSameLang && cleaned && !sameText(cleaned, text) ? cleaned : null
    if (translation !== null || isSameLang || sameText(cleaned, text)) {
      this.writeCache(this.translateLineCache, cacheKey, translation)
    }
    return { translation, detectedLang: parsed.detectedLang, transientError: false }
  }

  private async translateLinesWithGoogle(
    texts: readonly string[],
    targetLanguage: string
  ): Promise<{ translations: Array<string | null>; detectedLang: string | null; hadTransientError: boolean }> {
    const translations = new Array<string | null>(texts.length).fill(null)
    let detectedLang: string | null = null
    let hadTransientError = false

    // Group uncached lines into URL-safe newline batches
    const batches: number[][] = []
    let currentBatch: number[] = []
    let currentLen = 0

    for (let i = 0; i < texts.length; i += 1) {
      const text = texts[i]
      const cacheKey = `${targetLanguage}\u0000${text}`
      const cached = this.readCache(this.translateLineCache, cacheKey)
      if (cached !== undefined) {
        translations[i] = cached
        continue
      }
      // Replace internal newlines inside a single cue so splitting stays exact
      const singleLineLen = encodeURIComponent(normalizeCjkRadicalsForGoogle(text).replace(/[\r\n]+/g, ' ')).length
      if (currentBatch.length > 0 && currentLen + singleLineLen > GOOGLE_BATCH_MAX_CHARS) {
        batches.push(currentBatch)
        currentBatch = []
        currentLen = 0
      }
      currentBatch.push(i)
      currentLen += singleLineLen + 3
    }
    if (currentBatch.length > 0) batches.push(currentBatch)

    await mapWithConcurrency(batches, 3, async (batch) => {
      const sanitizedBatchTexts = batch.map((idx) => normalizeCjkRadicalsForGoogle(texts[idx]).replace(/[\r\n]+/g, ' '))
      const joined = sanitizedBatchTexts.join('\n')
      const params = new URLSearchParams({
        client: GOOGLE_TRANSLATE_CLIENT,
        sl: 'auto',
        tl: targetLanguage,
        dt: 't',
        q: joined
      })
      const outcome = await this.fetchJsonWithStatus(`${this.googleTranslateUrl}?${params.toString()}`, {
        method: 'GET',
        headers: { Accept: 'application/json' }
      })
      if (outcome.kind === 'transient_error') {
        hadTransientError = true
        return
      }
      if (outcome.kind !== 'ok') {
        return
      }
      const parsed = parseGoogleTranslationChunks(outcome.data)
      if (parsed) {
        if (!detectedLang && parsed.detectedLang) detectedLang = parsed.detectedLang
        const splitLines = parsed.text.split('\n')
        if (splitLines.length === batch.length) {
          const isSameLang = parsed.detectedLang
            ? baseLanguageCode(parsed.detectedLang) === baseLanguageCode(targetLanguage)
            : false
          for (let b = 0; b < batch.length; b += 1) {
            const idx = batch[b]
            const srcText = texts[idx]
            const candidate = splitLines[b].trim()
            const resolved = !isSameLang && candidate && !sameText(candidate, srcText) ? candidate : null
            translations[idx] = resolved
            if (resolved !== null || isSameLang || sameText(candidate, srcText)) {
              this.writeCache(this.translateLineCache, `${targetLanguage}\u0000${srcText}`, resolved)
            }
          }
          return
        }
      }

      // Only fall back per-line when HTTP succeeded with mismatched newline counts.
      await mapWithConcurrency(batch, 4, async (idx) => {
        const single = await this.fetchGoogleTranslationSingle(texts[idx], targetLanguage)
        if (single.transientError) hadTransientError = true
        translations[idx] = single.translation
        if (!detectedLang && single.detectedLang) detectedLang = single.detectedLang
      })
    })

    return { translations, detectedLang, hadTransientError }
  }

  private async romanizeSingleLine(
    text: string,
    scriptLang: string | null
  ): Promise<{ romanization: string | null; transientError: boolean }> {
    const sl = toGoogleRomanizationSourceLang(scriptLang)
    const cacheKey = `${sl}\u0000${text}`
    const cached = this.readCache(this.romanizeLineCache, cacheKey)
    if (cached !== undefined) return { romanization: cached, transientError: false }

    const queryText = normalizeCjkRadicalsForGoogle(text)

    // First ask Google with detected script language (or auto) and `${sl}-Latn`
    const requestRomanize = async (srcLang: string): Promise<{
      romanization: string | null
      detectedLang: string | null
      transientError: boolean
    }> => {
      const target = srcLang === 'auto' ? 'en-Latn' : `${srcLang.split('-')[0]}-Latn`
      const params = new URLSearchParams({
        client: GOOGLE_TRANSLATE_CLIENT,
        sl: srcLang,
        tl: target,
        q: queryText
      })
      params.append('dt', 't')
      params.append('dt', 'rm')
      const outcome = await this.fetchJsonWithStatus(`${this.googleTranslateUrl}?${params.toString()}`, {
        method: 'GET',
        headers: { Accept: 'application/json' }
      })
      if (outcome.kind === 'transient_error') {
        return { romanization: null, detectedLang: null, transientError: true }
      }
      if (outcome.kind !== 'ok') {
        return { romanization: null, detectedLang: null, transientError: false }
      }
      const parsed = parseGoogleRomanizationChunks(outcome.data, srcLang !== 'auto')
      return { ...parsed, transientError: false }
    }

    let resolvedLang = sl
    let parsed = await requestRomanize(resolvedLang)
    if (parsed.transientError) return { romanization: null, transientError: true }

    if (!parsed.romanization && resolvedLang === 'auto' && parsed.detectedLang && parsed.detectedLang !== 'auto') {
      resolvedLang = toGoogleRomanizationSourceLang(parsed.detectedLang)
      parsed = await requestRomanize(resolvedLang)
      if (parsed.transientError) return { romanization: null, transientError: true }
    }

    const isSame = Boolean(parsed.romanization && sameText(parsed.romanization, text))
    const cleaned = parsed.romanization && !isSame ? parsed.romanization : null
    if (cleaned !== null || isSame) {
      this.writeCache(this.romanizeLineCache, cacheKey, cleaned)
    }
    return { romanization: cleaned, transientError: false }
  }

  private async romanizeLinesWithGoogle(
    entries: ReadonlyArray<{ text: string; lang: string | null }>
  ): Promise<{ map: Map<string, string>; hadTransientError: boolean }> {
    const out = new Map<string, string>()
    const byLang = new Map<string, string[]>()
    let hadTransientError = false

    for (const entry of entries) {
      const sl = toGoogleRomanizationSourceLang(entry.lang)
      const cacheKey = `${sl}\u0000${entry.text}`
      const cached = this.readCache(this.romanizeLineCache, cacheKey)
      if (cached !== undefined) {
        if (cached) out.set(entry.text, cached)
        continue
      }
      const list = byLang.get(sl) ?? []
      list.push(entry.text)
      byLang.set(sl, list)
    }

    for (const [sl, texts] of byLang) {
      if (sl === 'auto' || texts.length <= 2) {
        const results = await mapWithConcurrency(texts, ROMANIZE_CONCURRENCY, (text) => (
          this.romanizeSingleLine(text, sl === 'auto' ? null : sl)
        ))
        for (let i = 0; i < texts.length; i += 1) {
          if (results[i].transientError) hadTransientError = true
          if (results[i].romanization) out.set(texts[i], results[i].romanization!)
        }
        continue
      }

      // Google's ja-Latn endpoint strips newlines in romanization output, whereas pilcrow stays intact.
      const usePilcrow = baseLanguageCode(sl) === 'ja'
      const separator = usePilcrow ? JAPANESE_ROMANIZE_SEPARATOR : '\n'
      const batches: string[][] = []
      let current: string[] = []
      let currentLen = 0
      for (const text of texts) {
        const normalized = normalizeCjkRadicalsForGoogle(text)
        const sanitized = usePilcrow
          ? normalized.replace(/[\r\n\u00b6]+/g, ' ')
          : normalized.replace(/[\r\n]+/g, ' ')
        const encodedLen = encodeURIComponent(sanitized).length
        if (current.length > 0 && currentLen + encodedLen > GOOGLE_BATCH_MAX_CHARS) {
          batches.push(current)
          current = []
          currentLen = 0
        }
        current.push(text)
        currentLen += encodedLen + encodeURIComponent(separator).length
      }
      if (current.length > 0) batches.push(current)

      await mapWithConcurrency(batches, 3, async (batch) => {
        const joined = batch
          .map((t) => {
            const normalized = normalizeCjkRadicalsForGoogle(t)
            return usePilcrow ? normalized.replace(/[\r\n\u00b6]+/g, ' ') : normalized.replace(/[\r\n]+/g, ' ')
          })
          .join(separator)
        const target = `${sl.split('-')[0]}-Latn`
        const params = new URLSearchParams({
          client: GOOGLE_TRANSLATE_CLIENT,
          sl,
          tl: target,
          q: joined
        })
        params.append('dt', 't')
        params.append('dt', 'rm')
        const outcome = await this.fetchJsonWithStatus(`${this.googleTranslateUrl}?${params.toString()}`, {
          method: 'GET',
          headers: { Accept: 'application/json' }
        })
        if (outcome.kind === 'transient_error') {
          hadTransientError = true
          return
        }
        if (outcome.kind !== 'ok') {
          return
        }
        const data = outcome.data
        if (Array.isArray(data) && Array.isArray(data[0])) {
          const romParts: string[] = []
          for (const segment of data[0]) {
            if (!Array.isArray(segment)) continue
            // Keep whitespace-only separator segments (e.g. standalone "\n") intact.
            const rom = typeof segment[3] === 'string' && segment[3].length > 0
              ? segment[3]
              : typeof segment[2] === 'string' && segment[2].length > 0
                ? segment[2]
                : null
            if (rom) romParts.push(rom)
          }
          const combined = romParts.join('')
          const split = usePilcrow
            ? combined.split(JAPANESE_ROMANIZE_SPLIT_CHAR)
            : combined.split(/\r?\n/)
          if (split.length === batch.length) {
            for (let i = 0; i < batch.length; i += 1) {
              const candidate = split[i].replace(/\s+/g, ' ').trim()
              const isSame = Boolean(candidate && sameText(candidate, batch[i]))
              if (candidate && !isSame) {
                out.set(batch[i], candidate)
                this.writeCache(this.romanizeLineCache, `${sl}\u0000${batch[i]}`, candidate)
              } else if (isSame) {
                this.writeCache(this.romanizeLineCache, `${sl}\u0000${batch[i]}`, null)
              }
            }
            return
          }
        }

        const fallback = await mapWithConcurrency(batch, ROMANIZE_CONCURRENCY, (text) => (
          this.romanizeSingleLine(text, sl)
        ))
        for (let i = 0; i < batch.length; i += 1) {
          if (fallback[i].transientError) hadTransientError = true
          if (fallback[i].romanization) out.set(batch[i], fallback[i].romanization!)
        }
      })
    }

    return { map: out, hadTransientError }
  }

  async enrich(request: LyricsEnrichRequest): Promise<LyricsEnrichResponse> {
    const targetLanguage = normalizeLanguageCode(request.targetLanguage)
    const needTranslation = Boolean(request.needTranslation)
    const needRomanization = Boolean(request.needRomanization)

    if ((!needTranslation && !needRomanization) || !Array.isArray(request.lines) || request.lines.length === 0) {
      return { lines: [], detectedLanguage: null }
    }

    const cleanedInputs = request.lines
      .filter((line) => Number.isInteger(line.index) && line.index >= 0 && typeof line.text === 'string' && line.text.trim().length > 0)
      .map((line) => ({
        index: line.index,
        text: line.text.trim(),
        hasTranslation: Boolean(line.hasTranslation),
        hasRomanization: Boolean(line.hasRomanization)
      }))

    if (cleanedInputs.length === 0) {
      return { lines: [], detectedLanguage: null }
    }

    const requestKey = [
      targetLanguage,
      needTranslation ? 'T1' : 'T0',
      needRomanization ? 'R1' : 'R0',
      request.videoId ?? '',
      ...cleanedInputs.map((l) => `${l.index}:${l.hasTranslation ? 1 : 0}:${l.hasRomanization ? 1 : 0}:${l.text}`)
    ].join('\u0000')

    const cached = this.readCache(this.cache, requestKey)
    if (cached) return cached

    const pending = this.inFlight.get(requestKey)
    if (pending) return pending

    const work = this.performEnrich(cleanedInputs, targetLanguage, needTranslation, needRomanization, request.videoId)
      .then(({ response, cacheable }) => {
        if (cacheable && response.lines.length > 0) {
          this.writeCache(this.cache, requestKey, response)
        }
        return response
      })
      .finally(() => {
        if (this.inFlight.get(requestKey) === work) {
          this.inFlight.delete(requestKey)
        }
      })

    this.inFlight.set(requestKey, work)
    return work
  }

  private async performEnrich(
    inputs: Array<{ index: number; text: string; hasTranslation: boolean; hasRomanization: boolean }>,
    targetLanguage: string,
    needTranslation: boolean,
    needRomanization: boolean,
    videoId?: string
  ): Promise<{ response: LyricsEnrichResponse; cacheable: boolean }> {
    const classifier = createScriptClassifier(inputs.map((item) => item.text))
    let hadTransientError = false

    // Deduplicate texts so repeated chorus lines are fetched only once
    const uniqueTextMap = new Map<string, number[]>()
    for (let pos = 0; pos < inputs.length; pos += 1) {
      const text = inputs[pos].text
      const bucket = uniqueTextMap.get(text)
      if (bucket) bucket.push(pos)
      else uniqueTextMap.set(text, [pos])
    }
    const uniqueTexts = Array.from(uniqueTextMap.keys())

    const translationsByPos = new Array<string | null>(inputs.length).fill(null)
    const romanizationsByPos = new Array<string | null>(inputs.length).fill(null)
    let detectedLanguage: string | null = null

    const anyNeedsTranslation = needTranslation && inputs.some((item) => !item.hasTranslation)

    // 1) Try Unison batch endpoint when translation is requested (and collect any romanization it includes)
    if (anyNeedsTranslation) {
      const unison = await this.fetchUnisonTranslate(uniqueTexts, targetLanguage, videoId)
      if (unison) {
        if (unison.detectedLang) detectedLanguage = unison.detectedLang
        for (let u = 0; u < uniqueTexts.length; u += 1) {
          const lineRes = unison.lines[u]
          const positions = uniqueTextMap.get(uniqueTexts[u]) ?? []
          for (const pos of positions) {
            if (needTranslation && !inputs[pos].hasTranslation && lineRes.translation) {
              translationsByPos[pos] = lineRes.translation
            }
            if (needRomanization && !inputs[pos].hasRomanization && lineRes.romanization) {
              romanizationsByPos[pos] = lineRes.romanization
            }
          }
        }
      }
    }

    // Determine whether Unison already decided translation is unnecessary because song is in target language
    const songMatchesTarget = Boolean(
      detectedLanguage && baseLanguageCode(detectedLanguage) === baseLanguageCode(targetLanguage)
    )

    // 2) Fallback to Google Translate for any lines still missing translations (unless song is already in target language)
    if (needTranslation && !songMatchesTarget) {
      const missingIndices: number[] = []
      const missingUniqueTexts: string[] = []
      const missingTextToUniqueIdx = new Map<string, number>()

      for (let pos = 0; pos < inputs.length; pos += 1) {
        if (inputs[pos].hasTranslation || translationsByPos[pos]) continue
        missingIndices.push(pos)
        if (!missingTextToUniqueIdx.has(inputs[pos].text)) {
          missingTextToUniqueIdx.set(inputs[pos].text, missingUniqueTexts.length)
          missingUniqueTexts.push(inputs[pos].text)
        }
      }

      if (missingUniqueTexts.length > 0) {
        const google = await this.translateLinesWithGoogle(missingUniqueTexts, targetLanguage)
        if (google.hadTransientError) hadTransientError = true
        if (!detectedLanguage && google.detectedLang) detectedLanguage = google.detectedLang
        for (const pos of missingIndices) {
          const uIdx = missingTextToUniqueIdx.get(inputs[pos].text)
          if (uIdx !== undefined && google.translations[uIdx]) {
            translationsByPos[pos] = google.translations[uIdx]
          }
        }
      }
    }

    // 3) Run Google Romanization for non-Latin lines that still need romanization
    if (needRomanization) {
      const romTargets = new Map<string, { text: string; lang: string | null }>()
      for (let pos = 0; pos < inputs.length; pos += 1) {
        if (inputs[pos].hasRomanization || romanizationsByPos[pos]) continue
        const text = inputs[pos].text
        if (!classifier.hasNonLatinScript(text)) continue
        if (!romTargets.has(text)) {
          const scriptLang = classifier.detectScriptLanguage(text)
          romTargets.set(text, { text, lang: scriptLang })
        }
      }

      const targetList = Array.from(romTargets.values())
      if (targetList.length > 0) {
        const romResult = await this.romanizeLinesWithGoogle(targetList)
        if (romResult.hadTransientError) hadTransientError = true
        for (let pos = 0; pos < inputs.length; pos += 1) {
          if (inputs[pos].hasRomanization || romanizationsByPos[pos]) continue
          const rom = romResult.map.get(inputs[pos].text)
          if (rom) romanizationsByPos[pos] = rom
        }
      }
    }

    const results: LyricsEnrichLineResult[] = []
    for (let pos = 0; pos < inputs.length; pos += 1) {
      const translation = translationsByPos[pos]
      const romanization = romanizationsByPos[pos]
      if (!translation && !romanization) continue
      results.push({
        index: inputs[pos].index,
        ...(translation ? { translation } : {}),
        ...(romanization ? { romanization } : {})
      })
    }

    return {
      response: {
        lines: results,
        detectedLanguage
      },
      cacheable: !hadTransientError
    }
  }
}
