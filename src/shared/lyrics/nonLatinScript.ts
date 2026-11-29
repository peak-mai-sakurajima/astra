// Script detection and non-Latin language classification shared between main and renderer.
// Preserves stylized Latin words that borrow occasional Cyrillic or Greek lookalike glyphs.

const LATIN_LETTERS = /\p{Script=Latin}/gu
const LATIN_LOOKALIKE_LETTERS = /[\p{Script=Cyrillic}\p{Script=Greek}]/gu
const NON_LETTERS = /[^\p{L}\p{M}]+/u
const NON_LATIN_REGEX = /[^\p{Script_Extensions=Latin}\p{Script_Extensions=Common}]/u
const JAPANESE_KANA_REGEX = /[\p{Script=Hiragana}\p{Script=Katakana}]/u

const SCRIPT_TO_LANG: ReadonlyArray<readonly [RegExp, string]> = [
  [/\p{Script=Hiragana}|\p{Script=Katakana}/u, 'ja'],
  [/\p{Script=Hangul}/u, 'ko'],
  [/\p{Script=Han}/u, 'zh'],
  [/\p{Script=Cyrillic}/u, 'ru'],
  [/\p{Script=Devanagari}/u, 'hi'],
  [/\p{Script=Arabic}/u, 'ar'],
  [/\p{Script=Thai}/u, 'th'],
  [/\p{Script=Greek}/u, 'el'],
  [/\p{Script=Hebrew}/u, 'he'],
  [/\p{Script=Bengali}/u, 'bn'],
  [/\p{Script=Tamil}/u, 'ta'],
  [/\p{Script=Telugu}/u, 'te'],
  [/\p{Script=Malayalam}/u, 'ml'],
  [/\p{Script=Kannada}/u, 'kn'],
  [/\p{Script=Gujarati}/u, 'gu'],
  [/\p{Script=Gurmukhi}/u, 'pa'],
  [/\p{Script=Sinhala}/u, 'si'],
  [/\p{Script=Myanmar}/u, 'my'],
  [/\p{Script=Georgian}/u, 'ka'],
  [/\p{Script=Khmer}/u, 'km'],
  [/\p{Script=Lao}/u, 'lo']
]

export function containsNonLatin(text: string): boolean {
  return NON_LATIN_REGEX.test(text)
}

export function detectNonLatinLanguage(text: string): string | null {
  for (const [regex, lang] of SCRIPT_TO_LANG) {
    if (regex.test(text)) return lang
  }
  return null
}

export interface ScriptClassifier {
  hasNonLatinScript: (text: string) => boolean
  detectScriptLanguage: (text: string) => string | null
  songHasJapaneseKana: boolean
}

interface ScriptBalance {
  latin: number
  lookalikes: number
}

function scriptBalance(text: string): ScriptBalance {
  return {
    latin: text.match(LATIN_LETTERS)?.length ?? 0,
    lookalikes: text.match(LATIN_LOOKALIKE_LETTERS)?.length ?? 0
  }
}

function leansLatin({ latin, lookalikes }: ScriptBalance): boolean | null {
  return latin === lookalikes ? null : latin > lookalikes
}

export function createScriptClassifier(songLines: readonly string[]): ScriptClassifier {
  const joinedSong = songLines.join('\n')
  const song = scriptBalance(joinedSong)
  const songHasJapaneseKana = JAPANESE_KANA_REGEX.test(joinedSong)

  const isStylizedLatinWord = (word: string, line: ScriptBalance): boolean => {
    const balance = scriptBalance(word)
    if (balance.lookalikes === 0) return false
    return leansLatin(balance) ?? leansLatin(line) ?? leansLatin(song) ?? false
  }

  const hasNonLatinScript = (text: string): boolean => {
    const line = scriptBalance(text)
    return text.split(NON_LETTERS).some((word) => containsNonLatin(word) && !isStylizedLatinWord(word, line))
  }

  const detectScriptLanguage = (text: string): string | null => {
    if (!hasNonLatinScript(text)) return null
    const lang = detectNonLatinLanguage(text)
    // Pure Han lines inside a song that uses Hiragana/Katakana should romanize as Japanese, not Mandarin
    if (lang === 'zh' && songHasJapaneseKana) {
      return 'ja'
    }
    return lang
  }

  return {
    hasNonLatinScript,
    detectScriptLanguage,
    songHasJapaneseKana
  }
}
