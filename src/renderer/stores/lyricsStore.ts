import { create } from 'zustand'
import { containsNonLatin } from '../../shared/lyrics/nonLatinScript'
import {
  DEFAULT_LYRICS_SOURCE_PRIORITY,
  normalizeLyricsSourcePriority,
  toLyricsSourceCandidate
} from '../../types/lyrics'
import type {
  LyricsEnrichLineInput,
  LyricsLine,
  LyricsLookupResult,
  LyricsPayload,
  LyricsSourceCandidate,
  LyricsSourceId,
  LyricsSourceReport,
  LyricsStatus,
  LyricsTrackQuery,
  LyricsTranslation
} from '../../types/lyrics'

export interface LyricsEnrichOptions {
  targetLanguage: string
  needTranslation: boolean
  needRomanization: boolean
  videoId?: string
}

interface LyricsStore {
  status: LyricsStatus | null
  resultByTrackPath: Record<string, LyricsLookupResult>
  currentTrackPath: string | null
  currentResult: LyricsLookupResult | null
  lastQuery: LyricsTrackQuery | null
  isLoading: boolean
  isInitialized: boolean
  errorMessage: string
  sourcePriority: LyricsSourceId[]
  discoveredSources: LyricsSourceCandidate[]
  sourceReports: LyricsSourceReport[]
  discoveredTrackPath: string | null
  isDiscoveringSources: boolean
  init: () => Promise<void>
  refresh: () => Promise<void>
  setEnabled: (enabled: boolean) => Promise<LyricsStatus | null>
  setLrclibBaseUrl: (baseUrl: string) => Promise<LyricsStatus | null>
  loadSourcePriority: () => Promise<LyricsSourceId[]>
  setSourcePriority: (priority: LyricsSourceId[]) => Promise<LyricsSourceId[] | null>
  discoverSources: (query: LyricsTrackQuery | null) => Promise<LyricsSourceCandidate[]>
  applyDiscoveredSource: (trackPath: string, candidate: LyricsSourceCandidate) => void
  loadForTrack: (query: LyricsTrackQuery | null) => Promise<LyricsLookupResult | null>
  refreshForTrack: (query: LyricsTrackQuery | null) => Promise<LyricsLookupResult | null>
  enrichLyricsForTrack: (trackPath: string | null, options: LyricsEnrichOptions) => Promise<void>
  resetToDefaults: () => Promise<LyricsStatus | null>
}

let statusUnsubscribe: (() => void) | null = null
let activeRequestId = 0
let activeDiscoverId = 0
const inFlightEnrichRequests = new Map<string, Promise<void>>()
const attemptedEnrichSignatures = new Set<string>()
const MAX_ATTEMPTED_ENRICH_SIGNATURES = 128

export const LYRICS_RESULT_CACHE_LIMIT = 64

function toErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return error.message
  return 'Failed to update lyrics settings.'
}

function normalizeTrackPath(path: string | undefined | null): string | null {
  if (!path) return null
  const normalized = path.trim()
  return normalized.length > 0 ? normalized : null
}

function normalizeTargetLanguage(targetLanguage: string): string {
  const trimmed = targetLanguage.trim()
  if (!trimmed || trimmed.toLowerCase().endsWith('-latn')) return 'en'
  return trimmed
}

function baseLanguageCode(language: string): string {
  const lower = language.trim().toLowerCase()
  const idx = lower.indexOf('-')
  return idx > 0 ? lower.slice(0, idx) : lower
}

function lineHasTranslationForLanguage(line: LyricsLine, targetLanguage: string): boolean {
  const entries = line.translations
  if (!entries || entries.length === 0) return false
  const targetBase = baseLanguageCode(targetLanguage)
  return entries.some((entry) => {
    const lang = entry.lang.trim()
    return Boolean(entry.text.trim()) && (
      lang.toLowerCase() === targetLanguage.toLowerCase()
      || baseLanguageCode(lang) === targetBase
    )
  })
}

function getLyricsSnapshotKey(lyrics: LyricsPayload): string {
  const firstMs = lyrics.syncedLines[0]?.timestampMs ?? -1
  const lastMs = lyrics.syncedLines[lyrics.syncedLines.length - 1]?.timestampMs ?? -1
  return `${lyrics.source}:${lyrics.sourceKey ?? ''}:${lyrics.syncedLines.length}:${firstMs}:${lastMs}`
}

function rememberEnrichSignature(signature: string): void {
  attemptedEnrichSignatures.add(signature)
  while (attemptedEnrichSignatures.size > MAX_ATTEMPTED_ENRICH_SIGNATURES) {
    const oldest = attemptedEnrichSignatures.values().next().value
    if (oldest === undefined) break
    attemptedEnrichSignatures.delete(oldest)
  }
}

function mergeTranslations(
  existing: LyricsTranslation[] | undefined,
  lang: string,
  text: string
): LyricsTranslation[] {
  const cleaned = text.trim()
  const baseTarget = baseLanguageCode(lang)
  const current = existing ?? []
  const matchIdx = current.findIndex((entry) => baseLanguageCode(entry.lang) === baseTarget)
  if (matchIdx >= 0) {
    if (current[matchIdx].text.trim().length > 0) return current
    const replaced = [...current]
    replaced[matchIdx] = { lang, text: cleaned }
    return replaced
  }
  return [...current, { lang, text: cleaned }]
}

export function putLyricsResultInCache(
  cache: Record<string, LyricsLookupResult>,
  trackPath: string,
  result: LyricsLookupResult,
  currentTrackPath: string | null,
  limit = LYRICS_RESULT_CACHE_LIMIT
): Record<string, LyricsLookupResult> {
  const maxEntries = Math.max(1, Math.floor(limit))
  const entries = Object.entries(cache).filter(([path]) => path !== trackPath)
  entries.push([trackPath, result])

  if (entries.length <= maxEntries) {
    return Object.fromEntries(entries)
  }

  const bounded = new Map(entries)
  while (bounded.size > maxEntries) {
    const oldestPath = bounded.keys().next().value as string | undefined
    if (oldestPath === undefined) break

    if (oldestPath === currentTrackPath) {
      const currentResult = bounded.get(oldestPath)
      if (currentResult === undefined) break
      bounded.delete(oldestPath)
      bounded.set(oldestPath, currentResult)
      continue
    }

    bounded.delete(oldestPath)
  }

  return Object.fromEntries(bounded)
}

function touchLyricsResultCacheEntry(
  cache: Record<string, LyricsLookupResult>,
  trackPath: string,
  currentTrackPath: string | null
): Record<string, LyricsLookupResult> {
  const result = cache[trackPath]
  if (result === undefined) return cache
  return putLyricsResultInCache(cache, trackPath, result, currentTrackPath)
}

function isProviderUnavailableResult(result: LyricsLookupResult): boolean {
  return result.status === 'not_found' && result.reason === 'provider-unavailable'
}

export const useLyricsStore = create<LyricsStore>((set, get) => {
  const applyStatus = (status: LyricsStatus): LyricsStatus => {
    set({
      status,
      errorMessage: ''
    })
    return status
  }

  const ensureSubscription = (): void => {
    if (statusUnsubscribe) return
    statusUnsubscribe = window.electronAPI.lyrics.onStatus((status) => {
      applyStatus(status)
    })
  }

  const fetchStatus = async (): Promise<LyricsStatus> => {
    const status = await window.electronAPI.lyrics.getStatus()
    ensureSubscription()
    return applyStatus(status)
  }

  const applyTrackResult = (
    requestId: number,
    trackPath: string,
    result: LyricsLookupResult
  ): LyricsLookupResult => {
    if (requestId !== activeRequestId) return result
    set((state) => ({
      resultByTrackPath: isProviderUnavailableResult(result) && state.resultByTrackPath[trackPath]?.status === 'hit'
        ? touchLyricsResultCacheEntry(state.resultByTrackPath, trackPath, trackPath)
        : putLyricsResultInCache(state.resultByTrackPath, trackPath, result, trackPath),
      currentTrackPath: trackPath,
      currentResult: isProviderUnavailableResult(result) && state.resultByTrackPath[trackPath]?.status === 'hit'
        ? state.resultByTrackPath[trackPath]
        : result,
      isLoading: false,
      errorMessage: result.status === 'transient_error' ? result.message : ''
    }))
    return result
  }

  return {
    status: null,
    resultByTrackPath: {},
    currentTrackPath: null,
    currentResult: null,
    lastQuery: null,
    isLoading: false,
    isInitialized: false,
    errorMessage: '',
    sourcePriority: [...DEFAULT_LYRICS_SOURCE_PRIORITY],
    discoveredSources: [],
    sourceReports: [],
    discoveredTrackPath: null,
    isDiscoveringSources: false,

    init: async () => {
      if (get().isInitialized) return
      set({ isLoading: true })
      try {
        await Promise.all([fetchStatus(), get().loadSourcePriority()])
      } catch (error) {
        set({ errorMessage: toErrorMessage(error) })
      } finally {
        set({ isLoading: false, isInitialized: true })
      }
    },

    refresh: async () => {
      set({ isLoading: true })
      try {
        await fetchStatus()
      } catch (error) {
        set({ errorMessage: toErrorMessage(error) })
      } finally {
        set({ isLoading: false })
      }
    },

    setEnabled: async (enabled: boolean) => {
      try {
        const status = await window.electronAPI.lyrics.setEnabled(enabled)
        applyStatus(status)
        const { lastQuery, refreshForTrack } = get()
        if (enabled && status.enabled && lastQuery) await refreshForTrack(lastQuery)
        return status
      } catch (error) {
        set({ errorMessage: toErrorMessage(error) })
        return null
      }
    },

    setLrclibBaseUrl: async (baseUrl: string) => {
      try {
        const status = await window.electronAPI.lyrics.setLrclibBaseUrl(baseUrl)
        return applyStatus(status)
      } catch (error) {
        set({ errorMessage: toErrorMessage(error) })
        return null
      }
    },

    loadSourcePriority: async () => {
      try {
        const priority = normalizeLyricsSourcePriority(await window.electronAPI.lyrics.getSourcePriority())
        set({ sourcePriority: priority })
        return priority
      } catch (error) {
        set({ errorMessage: toErrorMessage(error) })
        return get().sourcePriority
      }
    },

    setSourcePriority: async (priority: LyricsSourceId[]) => {
      const normalized = normalizeLyricsSourcePriority(priority)
      try {
        const status = await window.electronAPI.lyrics.setSourcePriority(normalized)
        applyStatus(status)
        set({ sourcePriority: normalized })
        const { lastQuery, refreshForTrack } = get()
        if (lastQuery) void refreshForTrack(lastQuery)
        return normalized
      } catch (error) {
        set({ errorMessage: toErrorMessage(error) })
        return null
      }
    },

    discoverSources: async (query) => {
      const trackPath = normalizeTrackPath(query?.path)
      if (!query || !trackPath) {
        activeDiscoverId += 1
        set({ discoveredSources: [], sourceReports: [], discoveredTrackPath: null, isDiscoveringSources: false })
        return []
      }
      const existing = get()
      if (
        existing.discoveredTrackPath === trackPath &&
        (existing.isDiscoveringSources || existing.sourceReports.length > 0)
      ) {
        return existing.discoveredSources
      }
      const discoverId = activeDiscoverId + 1
      activeDiscoverId = discoverId
      set({ isDiscoveringSources: true, discoveredTrackPath: trackPath, discoveredSources: [], sourceReports: [] })
      try {
        const lyricsApi = window.electronAPI.lyrics
        let reports: LyricsSourceReport[]
        if (typeof lyricsApi.discoverSourceReports === 'function') {
          reports = await lyricsApi.discoverSourceReports(query)
        } else {
          const candidates = await lyricsApi.discoverSources(query)
          reports = candidates.map((candidate) => ({
            source: candidate.source,
            provider: candidate.provider,
            label: candidate.label,
            syncType: candidate.syncType,
            availability: 'available' as const,
            message: null,
            cached: false,
            lyrics: candidate.lyrics
          }))
        }
        const sources = reports
          .map(toLyricsSourceCandidate)
          .filter((candidate): candidate is LyricsSourceCandidate => candidate !== null)
        if (discoverId !== activeDiscoverId) return sources
        set({ discoveredSources: sources, sourceReports: reports })
        return sources
      } catch (error) {
        if (discoverId === activeDiscoverId) {
          set({ discoveredSources: [], sourceReports: [], errorMessage: toErrorMessage(error) })
        }
        return []
      } finally {
        if (discoverId === activeDiscoverId) set({ isDiscoveringSources: false })
      }
    },

    applyDiscoveredSource: (trackPath, candidate) => {
      const normalizedPath = normalizeTrackPath(trackPath)
      if (!normalizedPath) return
      const result: LyricsLookupResult = { status: 'hit', lyrics: candidate.lyrics, cached: false }
      activeRequestId += 1
      set((state) => ({
        resultByTrackPath: putLyricsResultInCache(
          state.resultByTrackPath,
          normalizedPath,
          result,
          normalizedPath
        ),
        currentTrackPath: normalizedPath,
        currentResult: result,
        isLoading: false,
        errorMessage: ''
      }))
    },

    loadForTrack: async (query) => {
      const trackPath = normalizeTrackPath(query?.path)
      if (!query || !trackPath) {
        activeRequestId += 1
        activeDiscoverId += 1
        set({
          discoveredSources: [],
          sourceReports: [],
          discoveredTrackPath: null,
          isDiscoveringSources: false,
          currentTrackPath: null,
          currentResult: null,
          lastQuery: null,
          isLoading: false,
          errorMessage: ''
        })
        return null
      }

      const requestId = activeRequestId + 1
      activeRequestId = requestId
      set((state) => ({
        resultByTrackPath: touchLyricsResultCacheEntry(state.resultByTrackPath, trackPath, trackPath),
        currentTrackPath: trackPath,
        currentResult: state.resultByTrackPath[trackPath] ?? null,
        discoveredSources: state.discoveredTrackPath === trackPath ? state.discoveredSources : [],
        sourceReports: state.discoveredTrackPath === trackPath ? state.sourceReports : [],
        lastQuery: query,
        isLoading: true,
        errorMessage: ''
      }))

      try {
        const result = await window.electronAPI.lyrics.getForTrack(query)
        return applyTrackResult(requestId, trackPath, result)
      } catch (error) {
        if (requestId !== activeRequestId) return null
        set({
          isLoading: false,
          errorMessage: toErrorMessage(error)
        })
        return null
      }
    },

    refreshForTrack: async (query) => {
      const trackPath = normalizeTrackPath(query?.path)
      if (!query || !trackPath) {
        return null
      }

      const requestId = activeRequestId + 1
      activeRequestId = requestId
      set((state) => ({
        resultByTrackPath: touchLyricsResultCacheEntry(state.resultByTrackPath, trackPath, trackPath),
        currentTrackPath: trackPath,
        lastQuery: query,
        isLoading: true,
        errorMessage: ''
      }))

      try {
        for (const key of Array.from(attemptedEnrichSignatures)) {
          if (key.startsWith(`${trackPath}\u0000`)) {
            attemptedEnrichSignatures.delete(key)
          }
        }
        const result = await window.electronAPI.lyrics.refreshForTrack(query)
        const applied = applyTrackResult(requestId, trackPath, result)
        // Re-discover sources on explicit refresh only if this track is still active.
        if (requestId === activeRequestId) {
          set({ discoveredTrackPath: null, sourceReports: [], discoveredSources: [] })
          void get().discoverSources(query)
        }
        return applied
      } catch (error) {
        if (requestId !== activeRequestId) return null
        set({
          isLoading: false,
          errorMessage: toErrorMessage(error)
        })
        return null
      }
    },

    enrichLyricsForTrack: async (trackPath, options) => {
      const normalizedPath = normalizeTrackPath(trackPath)
      if (!normalizedPath) return
      const needTranslation = Boolean(options.needTranslation)
      const needRomanization = Boolean(options.needRomanization)
      if (!needTranslation && !needRomanization) return

      const enrichApi = typeof window !== 'undefined' ? window.electronAPI?.lyrics?.enrich : undefined
      if (typeof enrichApi !== 'function') return

      const state = get()
      const currentEntry = state.resultByTrackPath[normalizedPath]
        ?? (state.currentTrackPath === normalizedPath ? state.currentResult : null)
      if (!currentEntry || currentEntry.status !== 'hit' || currentEntry.lyrics.syncedLines.length === 0) {
        return
      }

      const targetLanguage = normalizeTargetLanguage(options.targetLanguage)
      const lines = currentEntry.lyrics.syncedLines
      const requestLines: LyricsEnrichLineInput[] = []
      let needsAnyWork = false

      for (let index = 0; index < lines.length; index += 1) {
        const line = lines[index]
        if (line.kind === 'silence') continue
        const trimmed = line.text.trim()
        if (!trimmed) continue
        const hasTranslation = lineHasTranslationForLanguage(line, targetLanguage)
        const hasRomanization = Boolean(line.romanization?.trim()) || (line.furigana?.length ?? 0) > 0
        if (needTranslation && !hasTranslation) {
          needsAnyWork = true
        }
        if (needRomanization && !hasRomanization && containsNonLatin(trimmed)) {
          needsAnyWork = true
        }
        requestLines.push({
          index,
          text: trimmed,
          hasTranslation,
          hasRomanization
        })
      }

      if (!needsAnyWork || requestLines.length === 0) return

      const snapshotKey = getLyricsSnapshotKey(currentEntry.lyrics)
      const attemptKey = [
        normalizedPath,
        snapshotKey,
        targetLanguage,
        needTranslation ? 'T1' : 'T0',
        needRomanization ? 'R1' : 'R0'
      ].join('\u0000')

      if (attemptedEnrichSignatures.has(attemptKey)) return
      const pending = inFlightEnrichRequests.get(attemptKey)
      if (pending) return pending

      let work!: Promise<void>
      work = (async () => {
        try {
          const response = await enrichApi({
            lines: requestLines,
            targetLanguage,
            needTranslation,
            needRomanization,
            videoId: options.videoId
          })
          // Only cache completed outcomes so partial or transient offline/rate-limit misses can retry.
          if (response) {
            const updates = Array.isArray(response.lines) ? response.lines : []
            const updatesByIdx = new Map(updates.map((item) => [item.index, item]))
            const detectedBase = typeof response.detectedLanguage === 'string' && response.detectedLanguage.trim().length > 0
              ? baseLanguageCode(response.detectedLanguage)
              : null
            const targetMatchesDetected = detectedBase !== null && detectedBase === baseLanguageCode(targetLanguage)
            const missingTranslation = needTranslation && !targetMatchesDetected && requestLines.some((item) => (
              !item.hasTranslation && !updatesByIdx.get(item.index)?.translation?.trim()
            ))
            const missingRomanization = needRomanization && requestLines.some((item) => (
              !item.hasRomanization
              && containsNonLatin(item.text)
              && !updatesByIdx.get(item.index)?.romanization?.trim()
            ))
            if ((updates.length > 0 || targetMatchesDetected) && !missingTranslation && !missingRomanization) {
              rememberEnrichSignature(attemptKey)
            }
          }
          if (!response || !Array.isArray(response.lines) || response.lines.length === 0) return

          const updatesByIndex = new Map(response.lines.map((item) => [item.index, item]))
          const latestState = get()
          const latestEntry = latestState.resultByTrackPath[normalizedPath]
            ?? (latestState.currentTrackPath === normalizedPath ? latestState.currentResult : null)
          if (!latestEntry || latestEntry.status !== 'hit') return
          if (getLyricsSnapshotKey(latestEntry.lyrics) !== snapshotKey) return

          let didChange = false
          const nextLines = latestEntry.lyrics.syncedLines.map((line, index) => {
            const update = updatesByIndex.get(index)
            if (!update) return line

            let updatedLine = line
            if (update.translation && update.translation.trim()) {
              const merged = mergeTranslations(line.translations, targetLanguage, update.translation)
              if (merged !== line.translations) {
                updatedLine = { ...updatedLine, translations: merged }
                didChange = true
              }
            }
            if (update.romanization && update.romanization.trim() && !line.romanization) {
              updatedLine = { ...updatedLine, romanization: update.romanization.trim() }
              didChange = true
            }
            return updatedLine
          })

          if (!didChange) return

          const enrichedResult: LyricsLookupResult = {
            ...latestEntry,
            lyrics: {
              ...latestEntry.lyrics,
              syncedLines: nextLines
            }
          }

          set((prev) => ({
            resultByTrackPath: putLyricsResultInCache(
              prev.resultByTrackPath,
              normalizedPath,
              enrichedResult,
              prev.currentTrackPath
            ),
            currentResult: prev.currentTrackPath === normalizedPath ? enrichedResult : prev.currentResult
          }))
        } catch {
          // Best-effort online enrichment; fail quietly without overwriting base lyrics
        } finally {
          if (inFlightEnrichRequests.get(attemptKey) === work) {
            inFlightEnrichRequests.delete(attemptKey)
          }
        }
      })()

      inFlightEnrichRequests.set(attemptKey, work)
      return work
    },

    resetToDefaults: async () => {
      try {
        inFlightEnrichRequests.clear()
        attemptedEnrichSignatures.clear()
        const status = await window.electronAPI.lyrics.resetToDefaults()
        applyStatus(status)
        set({
          resultByTrackPath: {},
          currentTrackPath: null,
          currentResult: null,
          lastQuery: null,
          isLoading: false,
          errorMessage: '',
          sourcePriority: [...DEFAULT_LYRICS_SOURCE_PRIORITY],
          discoveredSources: [],
          sourceReports: [],
          discoveredTrackPath: null,
          isDiscoveringSources: false
        })
        return status
      } catch (error) {
        set({ errorMessage: toErrorMessage(error) })
        return null
      }
    }
  }
})
