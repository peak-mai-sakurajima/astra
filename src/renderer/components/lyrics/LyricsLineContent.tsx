import type { ReactNode } from 'react'
import type { LyricsFurigana } from '../../../types/lyrics'
import type { LyricsDisplaySettings } from '../../stores/lyricsDisplaySettingsStore'
import {
  hasEnabledLyricsLineExtra,
  getPreferredLyricsTranslation,
  getLyricsWordDisplayState,
  getLyricsWordsForDisplay,
  getSyncedLyricsGapProgress,
  resolveLyricsWordTiming,
  type SyncedLyricsDisplayLine
} from '../../utils/lyricsPresentation'
import {
  extractPronunciationText,
  isLyricsWrittenInLatinNonEnglish
} from '../../utils/lyricsPronunciation'

interface LyricsLineContentProps {
  displayLine: SyncedLyricsDisplayLine
  currentTimeSeconds: number
  isActive: boolean
  settings: LyricsDisplaySettings
  seekTimeSeconds?: number | null
  seekTabIndex?: number
  onSeek?: (timeSeconds: number) => void
  isLatinNonEnglish?: boolean
}

function renderTextWithFurigana(
  text: string,
  furigana: LyricsFurigana[] | undefined,
  enabled: boolean
): ReactNode {
  if (!enabled || !furigana || furigana.length === 0) return text

  const parts: ReactNode[] = []
  let cursor = 0
  const sorted = [...furigana].sort((left, right) => left.start - right.start)

  sorted.forEach((entry, index) => {
    if (entry.start < cursor || entry.end > text.length) return
    if (entry.start > cursor) {
      parts.push(text.slice(cursor, entry.start))
    }
    parts.push(
      <ruby key={`ruby-${entry.start}-${entry.end}-${index}`}>
        {text.slice(entry.start, entry.end)}
        <rt>{entry.reading}</rt>
      </ruby>
    )
    cursor = entry.end
  })

  if (cursor < text.length) {
    parts.push(text.slice(cursor))
  }

  return parts.length > 0 ? parts : text
}

export default function LyricsLineContent({
  displayLine,
  currentTimeSeconds,
  isActive,
  settings,
  seekTimeSeconds = null,
  seekTabIndex,
  onSeek,
  isLatinNonEnglish: isLatinNonEnglishProp
}: LyricsLineContentProps) {
  if (displayLine.kind === 'gap') {
    const progress = getSyncedLyricsGapProgress(displayLine, currentTimeSeconds)
    if (progress === null) return null
    return (
      <span className="lyrics-gap-progress">
        <span
          className="lyrics-gap-progress-fill"
          style={{ transform: `scaleX(${progress})` }}
        />
      </span>
    )
  }

  const line = displayLine.line
  const words = getLyricsWordsForDisplay(line, settings.wordTimingEnabled)
  const wordTiming = isActive ? resolveLyricsWordTiming(words, currentTimeSeconds) : null
  const translation = settings.translationsEnabled
    ? getPreferredLyricsTranslation(line, settings.translationLanguagePriority)
    : null
  const isLatinNonEnglish = isLatinNonEnglishProp !== undefined
    ? isLatinNonEnglishProp
    : isLyricsWrittenInLatinNonEnglish([line], settings.translationLanguagePriority[0])
  const pronunciation = !isLatinNonEnglish && (settings.romanizationEnabled || settings.pronunciationLeadEnabled)
    ? extractPronunciationText(line, settings.romanizationEnabled || settings.pronunciationLeadEnabled)
    : null

  const hasRichExtra = hasEnabledLyricsLineExtra(line, settings)
  const contentClassName = [
    'lyrics-line-content',
    hasRichExtra ? 'has-rich-lyrics' : '',
    settings.pronunciationLeadEnabled ? 'has-pronunciation-lead' : '',
    isLatinNonEnglish ? 'is-latin-non-english' : ''
  ].join(' ').trim()
  const normalizedSeekTime = typeof seekTimeSeconds === 'number' && Number.isFinite(seekTimeSeconds)
    ? seekTimeSeconds
    : null

  const nativeTextNode = (
    <span className={settings.pronunciationLeadEnabled && pronunciation ? 'lyrics-line-secondary' : 'lyrics-line-main'}>
      {settings.voiceLabelsEnabled && line.voice && (
        <span className="lyrics-line-voice">{line.voice}</span>
      )}
      {words.length > 0 ? (
        <span className="lyrics-word-sequence">
          {words.map((word, index) => {
            const wordState = getLyricsWordDisplayState(index, wordTiming)
            return (
              <span
                key={`${word.timestampMs}-${index}`}
                className={[
                  'lyrics-word',
                  wordState !== 'idle' ? `is-${wordState}` : ''
                ].join(' ').trim()}
              >
                {renderTextWithFurigana(word.text, word.furigana, settings.furiganaEnabled)}
              </span>
            )
          })}
        </span>
      ) : (
        <span className="lyrics-line-text">
          {renderTextWithFurigana(line.text, line.furigana, settings.furiganaEnabled)}
        </span>
      )}
    </span>
  )

  const pronunciationNode = pronunciation ? (
    <span
      className={
        settings.pronunciationLeadEnabled
          ? 'lyrics-line-main lyrics-line-pronounce is-lead'
          : 'lyrics-line-secondary lyrics-line-pronounce'
      }
    >
      {pronunciation}
    </span>
  ) : null

  const content = (
    <>
      {isLatinNonEnglish ? (
        // Case 3: Available lyrics is not English but written in English
        // Pronounce (main line) is bigger with animations, no original, translation smallest
        <>
          {nativeTextNode}
          {translation && (
            <span className="lyrics-line-translation">{translation.text}</span>
          )}
        </>
      ) : settings.pronunciationLeadEnabled && pronunciation ? (
        // Case 1: Pronounce is lead
        // Pronounce bigger, original slightly smaller, translation smallest
        <>
          {pronunciationNode}
          {nativeTextNode}
          {translation && (
            <span className="lyrics-line-translation">{translation.text}</span>
          )}
        </>
      ) : (
        // Case 2: Original is lead (or no pronunciation available)
        // Original bigger, pronounce slightly smaller, translation smallest
        <>
          {nativeTextNode}
          {pronunciationNode}
          {translation && (
            <span className="lyrics-line-translation">{translation.text}</span>
          )}
        </>
      )}
    </>
  )

  if (normalizedSeekTime !== null && onSeek) {
    return (
      <button
        type="button"
        className={`${contentClassName} lyrics-line-seek-button`}
        onClick={() => onSeek(normalizedSeekTime)}
        tabIndex={seekTabIndex}
      >
        {content}
      </button>
    )
  }

  return (
    <span className={contentClassName}>
      {content}
    </span>
  )
}
