import { useEffect } from 'react'
import { useLyricsDisplaySettingsStore } from '../stores/lyricsDisplaySettingsStore'
import { useLyricsStore } from '../stores/lyricsStore'
import { usePlayerStore } from '../stores/playerStore'
import { buildLyricsQuery } from '../utils/lyricsPresentation'

export function useLyricsEnrichment(): void {
  const currentTrack = usePlayerStore((state) => state.currentTrack)
  const currentTrackPath = useLyricsStore((state) => state.currentTrackPath)
  const currentResult = useLyricsStore((state) => state.currentResult)
  const enrichLyricsForTrack = useLyricsStore((state) => state.enrichLyricsForTrack)

  const translationsEnabled = useLyricsDisplaySettingsStore((state) => state.settings.translationsEnabled)
  const romanizationEnabled = useLyricsDisplaySettingsStore((state) => state.settings.romanizationEnabled)
  const pronunciationLeadEnabled = useLyricsDisplaySettingsStore((state) => state.settings.pronunciationLeadEnabled)
  const translationLanguagePriority = useLyricsDisplaySettingsStore(
    (state) => state.settings.translationLanguagePriority
  )

  const needTranslation = translationsEnabled
  const needRomanization = romanizationEnabled || pronunciationLeadEnabled
  const targetLanguage = translationLanguagePriority.find((entry) => {
    const trimmed = entry.trim()
    return trimmed.length > 0 && !trimmed.toLowerCase().endsWith('-latn')
  }) ?? 'en'

  const trackPath = currentTrack?.path ?? null
  const resultSourceKey = currentResult?.status === 'hit' ? (currentResult.lyrics.sourceKey ?? currentResult.lyrics.source) : null
  const resultLineCount = currentResult?.status === 'hit' ? currentResult.lyrics.syncedLines.length : 0

  useEffect(() => {
    if (!trackPath || (!needTranslation && !needRomanization)) return
    if (currentTrackPath !== trackPath || currentResult?.status !== 'hit' || resultLineCount === 0) return

    const query = buildLyricsQuery(currentTrack)
    void enrichLyricsForTrack(trackPath, {
      targetLanguage,
      needTranslation,
      needRomanization,
      videoId: query?.videoId
    })
  }, [
    currentTrack,
    currentTrackPath,
    currentResult?.status,
    enrichLyricsForTrack,
    needRomanization,
    needTranslation,
    resultLineCount,
    resultSourceKey,
    targetLanguage,
    trackPath
  ])
}
