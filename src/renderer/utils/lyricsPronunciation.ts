import type { LyricsLine } from '../../types/lyrics'

// Kana to Romaji mapping for Japanese pronunciation fallback
export const KANA_MAP: Record<string, string> = {
  '\u304d\u3083': 'kya', '\u304d\u3085': 'kyu', '\u304d\u3087': 'kyo',
  '\u3057\u3083': 'sha', '\u3057\u3085': 'shu', '\u3057\u3087': 'sho',
  '\u3061\u3083': 'cha', '\u3061\u3085': 'chu', '\u3061\u3087': 'cho',
  '\u306b\u3083': 'nya', '\u306b\u3085': 'nyu', '\u306b\u3087': 'nyo',
  '\u3072\u3083': 'hya', '\u3072\u3085': 'hyu', '\u3072\u3087': 'hyo',
  '\u307f\u3083': 'mya', '\u307f\u3085': 'myu', '\u307f\u3087': 'myo',
  '\u308a\u3083': 'rya', '\u308a\u3085': 'ryu', '\u308a\u3087': 'ryo',
  '\u304e\u3083': 'gya', '\u304e\u3085': 'gyu', '\u304e\u3087': 'gyo',
  '\u3058\u3083': 'ja', '\u3058\u3085': 'ju', '\u3058\u3087': 'jo',
  '\u3073\u3083': 'bya', '\u3073\u3085': 'byu', '\u3073\u3087': 'byo',
  '\u3074\u3083': 'pya', '\u3074\u3085': 'pyu', '\u3074\u3087': 'pyo',
  // Extended foreign-word digraphs (katakana converted to hiragana before lookup)
  '\u3067\u3043': 'di', '\u3067\u3085': 'dyu', '\u3066\u3043': 'ti', '\u3066\u3085': 'tyu',
  '\u3068\u3045': 'tu', '\u3069\u3045': 'du',
  '\u3057\u3047': 'she', '\u3058\u3047': 'je', '\u3061\u3047': 'che',
  '\u3064\u3041': 'tsa', '\u3064\u3043': 'tsi', '\u3064\u3047': 'tse', '\u3064\u3049': 'tso',
  '\u3075\u3041': 'fa', '\u3075\u3043': 'fi', '\u3075\u3047': 'fe', '\u3075\u3049': 'fo', '\u3075\u3085': 'fyu',
  '\u3046\u3043': 'wi', '\u3046\u3047': 'we', '\u3046\u3049': 'wo',
  '\u3094\u3041': 'va', '\u3094\u3043': 'vi', '\u3094\u3047': 've', '\u3094\u3049': 'vo', '\u3094': 'vu',
  '\u3042': 'a', '\u3044': 'i', '\u3046': 'u', '\u3048': 'e', '\u304a': 'o',
  '\u304b': 'ka', '\u304d': 'ki', '\u304f': 'ku', '\u3051': 'ke', '\u3053': 'ko',
  '\u3055': 'sa', '\u3057': 'shi', '\u3059': 'su', '\u305b': 'se', '\u305d': 'so',
  '\u305f': 'ta', '\u3061': 'chi', '\u3064': 'tsu', '\u3066': 'te', '\u3068': 'to',
  '\u306a': 'na', '\u306b': 'ni', '\u306c': 'nu', '\u306d': 'ne', '\u306e': 'no',
  '\u306f': 'ha', '\u3072': 'hi', '\u3075': 'fu', '\u3078': 'he', '\u307b': 'ho',
  '\u307e': 'ma', '\u307f': 'mi', '\u3080': 'mu', '\u3081': 'me', '\u3082': 'mo',
  '\u3084': 'ya', '\u3086': 'yu', '\u3088': 'yo',
  '\u3089': 'ra', '\u308a': 'ri', '\u308b': 'ru', '\u308c': 're', '\u308d': 'ro',
  '\u308f': 'wa', '\u3092': 'wo', '\u3093': 'n',
  '\u304c': 'ga', '\u304e': 'gi', '\u3050': 'gu', '\u3052': 'ge', '\u3054': 'go',
  '\u3056': 'za', '\u3058': 'ji', '\u305a': 'zu', '\u305c': 'ze', '\u305e': 'zo',
  '\u3060': 'da', '\u3062': 'ji', '\u3065': 'zu', '\u3067': 'de', '\u3069': 'do',
  '\u3070': 'ba', '\u3073': 'bi', '\u3076': 'bu', '\u3079': 'be', '\u307c': 'bo',
  '\u3071': 'pa', '\u3074': 'pi', '\u3077': 'pu', '\u307a': 'pe', '\u307d': 'po',
}

export function katakanaToHiragana(text: string): string {
  return text.replace(/[\u30a1-\u30f6]/g, (ch) =>
    String.fromCharCode(ch.charCodeAt(0) - 0x60)
  )
}

const PUNCTUATION_MAP: Record<string, string> = {
  '\u3001': ', ',
  '\u3002': '.',
  '\uff01': '!',
  '\uff1f': '?',
  '\uff1a': ':',
  '\uff1b': ';',
  '\uff08': ' (',
  '\uff09': ') ',
  '\u300c': ' "',
  '\u300d': '" ',
  '\u300e': ' "',
  '\u300f': '" ',
  '\u30fb': ' ',
}

const VOWELS = new Set(['a', 'e', 'i', 'o', 'u'])

function trailingVowel(romaji: string): string | null {
  for (let i = romaji.length - 1; i >= 0; i -= 1) {
    const char = romaji[i]
    if (VOWELS.has(char)) return char
    if (/[a-z]/.test(char)) return null
  }
  return null
}

export function transliterateKana(text: string): string {
  const hira = katakanaToHiragana(text)
  let out = ''
  let i = 0
  let isSmallTsu = false
  let lastVowel = ''

  while (i < hira.length) {
    const char = hira[i]
    if (char === '\u3063') {
      isSmallTsu = true
      i++
      continue
    }
    if (char === '\u30fc') {
      out += lastVowel
      i++
      continue
    }
    if (PUNCTUATION_MAP[char]) {
      const mapped = PUNCTUATION_MAP[char]
      if (mapped.endsWith(' ') && out.endsWith(' ')) {
        out += mapped.trimStart()
      } else {
        out += mapped
      }
      lastVowel = ''
      isSmallTsu = false
      i++
      continue
    }

    const pair = hira.slice(i, i + 2)
    let romaji = KANA_MAP[pair]
    let consumed = 2
    if (!romaji) {
      romaji = KANA_MAP[char]
      consumed = 1
    }
    if (romaji) {
      if (isSmallTsu) {
        romaji = romaji[0] + romaji
        isSmallTsu = false
      }
      out += romaji
      lastVowel = trailingVowel(romaji) ?? lastVowel
      i += consumed
      continue
    }

    isSmallTsu = false
    if (/\s/.test(char)) lastVowel = ''
    out += char
    i++
  }

  return out.replace(/\s+/g, ' ').trim()
}

function normalizeForComparison(text: string): string {
  return text.toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '')
}

const HANGUL_INITIALS = [
  'g', 'kk', 'n', 'd', 'tt', 'r', 'm', 'b', 'pp', 's',
  'ss', '', 'j', 'jj', 'ch', 'k', 't', 'p', 'h',
]

const HANGUL_MEDIALS = [
  'a', 'ae', 'ya', 'yae', 'eo', 'e', 'yeo', 'ye', 'o',
  'wa', 'wae', 'oe', 'yo', 'u', 'wo', 'we', 'wi', 'yu',
  'eu', 'ui', 'i',
]

const HANGUL_FINALS = [
  '', 'k', 'k', 'ks', 'n', 'nj', 'nh', 't', 'l', 'lk',
  'lm', 'lb', 'ls', 'lt', 'lp', 'lh', 'm', 'p', 'ps', 't',
  't', 'ng', 't', 't', 'k', 't', 'p', 't',
]

const HANGUL_PATTERN = /[\uac00-\ud7a3]/
const CYRILLIC_PATTERN = /[\u0400-\u04ff]/
const GREEK_PATTERN = /[\u0370-\u03ff\u1f00-\u1fff]/

const CYRILLIC_MAP: Record<string, string> = {
  '\u0430': 'a', '\u0431': 'b', '\u0432': 'v', '\u0433': 'g', '\u0434': 'd',
  '\u0435': 'e', '\u0451': 'yo', '\u0436': 'zh', '\u0437': 'z', '\u0438': 'i',
  '\u0439': 'y', '\u043a': 'k', '\u043b': 'l', '\u043c': 'm', '\u043d': 'n',
  '\u043e': 'o', '\u043f': 'p', '\u0440': 'r', '\u0441': 's', '\u0442': 't',
  '\u0443': 'u', '\u0444': 'f', '\u0445': 'kh', '\u0446': 'ts', '\u0447': 'ch',
  '\u0448': 'sh', '\u0449': 'shch', '\u044a': '', '\u044b': 'y', '\u044c': '',
  '\u044d': 'e', '\u044e': 'yu', '\u044f': 'ya',
  '\u0456': 'i', '\u0457': 'yi', '\u0454': 'ye', '\u0491': 'g',
  '\u045e': 'u', '\u0455': 'dz', '\u0452': 'dj', '\u0459': 'lj', '\u045a': 'nj',
  '\u045b': 'c', '\u045f': 'dz',
}

const GREEK_MAP: Record<string, string> = {
  '\u03b1': 'a', '\u03b2': 'v', '\u03b3': 'g', '\u03b4': 'd', '\u03b5': 'e',
  '\u03b6': 'z', '\u03b7': 'i', '\u03b8': 'th', '\u03b9': 'i', '\u03ba': 'k',
  '\u03bb': 'l', '\u03bc': 'm', '\u03bd': 'n', '\u03be': 'x', '\u03bf': 'o',
  '\u03c0': 'p', '\u03c1': 'r', '\u03c3': 's', '\u03c2': 's', '\u03c4': 't',
  '\u03c5': 'y', '\u03c6': 'f', '\u03c7': 'ch', '\u03c8': 'ps', '\u03c9': 'o',
  '\u03ac': 'a', '\u03ad': 'e', '\u03ae': 'i', '\u03af': 'i', '\u03cc': 'o',
  '\u03cd': 'y', '\u03ce': 'o', '\u03ca': 'i', '\u03cb': 'y', '\u0390': 'i',
  '\u03b0': 'y',
}

function applyCaseMap(text: string, map: Record<string, string>): string {
  let out = ''
  for (const char of text) {
    const lower = char.toLowerCase()
    const mapped = map[lower]
    if (mapped === undefined) {
      out += char
      continue
    }
    if (char !== lower && mapped.length > 0) {
      out += mapped[0].toUpperCase() + mapped.slice(1)
    } else {
      out += mapped
    }
  }
  return out
}

export function transliterateHangul(text: string): string {
  let out = ''
  for (const char of text) {
    const code = char.charCodeAt(0)
    if (code >= 0xac00 && code <= 0xd7a3) {
      const offset = code - 0xac00
      const initial = HANGUL_INITIALS[Math.floor(offset / 588)]
      const medial = HANGUL_MEDIALS[Math.floor((offset % 588) / 28)]
      const final = HANGUL_FINALS[offset % 28]
      out += initial + medial + final
    } else {
      out += char
    }
  }
  return out
}

export function transliterateText(text: string): string {
  if (typeof text !== 'string' || !text) return text
  let result = text
  if (hasJapaneseKana(result)) result = transliterateKana(result)
  if (HANGUL_PATTERN.test(result)) result = transliterateHangul(result)
  if (CYRILLIC_PATTERN.test(result)) result = applyCaseMap(result, CYRILLIC_MAP)
  if (GREEK_PATTERN.test(result)) result = applyCaseMap(result, GREEK_MAP)
  return result
}

export function hasJapaneseKana(text: string): boolean {
  return /[\u3040-\u309f\u30a0-\u30ff]/.test(text)
}

export function extractPronunciationText(line: LyricsLine, romanizationEnabled: boolean): string | null {
  if (line.furigana && line.furigana.length > 0) {
    let result = line.text
    const sorted = [...line.furigana].sort((a, b) => b.start - a.start)
    for (const entry of sorted) {
      if (entry.start >= 0 && entry.end <= result.length) {
        result = result.slice(0, entry.start) + entry.reading + result.slice(entry.end)
      }
    }
    if (result !== line.text) {
      if (!romanizationEnabled) return result
      const romaji = transliterateKana(result)
      if (romaji && normalizeForComparison(romaji) !== normalizeForComparison(line.text)) {
        return romaji
      }
      return null
    }
  }
  if (romanizationEnabled && typeof line.romanization === 'string') {
    const rom = line.romanization.trim()
    if (rom && normalizeForComparison(rom) !== normalizeForComparison(line.text)) {
      return rom
    }
  }
  if (romanizationEnabled && hasJapaneseKana(line.text)) {
    const rom = transliterateKana(line.text)
    if (rom && normalizeForComparison(rom) !== normalizeForComparison(line.text)) {
      return rom
    }
  }
  if (
    romanizationEnabled &&
    (HANGUL_PATTERN.test(line.text) || CYRILLIC_PATTERN.test(line.text) || GREEK_PATTERN.test(line.text))
  ) {
    const rom = transliterateText(line.text)
    if (rom && normalizeForComparison(rom) !== normalizeForComparison(line.text)) {
      return rom
    }
  }
  return null
}

const NON_LATIN_SCRIPT_PATTERN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Devanagari}\p{Script=Thai}]/u

const ROMAJI_MARKER_WORDS = new Set([
  'watashi', 'boku', 'ore', 'kimi', 'anata', 'sore', 'kore', 'dare', 'doko', 'nani', 'demo', 'kara', 'made',
  'kono', 'sono', 'ano', 'koto', 'mono', 'nai', 'shite', 'suru', 'iru', 'aru', 'desu', 'da', 'kedo', 'dakedo',
  'motto', 'zutto', 'ima', 'toki', 'kokoro', 'ai', 'koi', 'yume', 'sekai', 'hitori', 'futari', 'suki', 'daisuki',
  'kirai', 'namida', 'egao', 'koe', 'hana', 'sora', 'umi', 'yoru', 'asa', 'kaze', 'ame', 'michi',
  'uta', 'oto', 'mirai', 'kako', 'kibou', 'hikari', 'kage', 'ikiru', 'shinu', 'omou', 'wakaru', 'shiru',
  'kanashii', 'ureshii', 'yasashii', 'towa', 'kiseki', 'deai', 'sayonara', 'arigatou', 'gomen', 'gomennasai',
  'aishiteru', 'shiawase', 'dame', 'dakara', 'sou', 'janai',
  'sarang', 'saranghae', 'saranghaeyo', 'oppa', 'unnie', 'jebal', 'hajima', 'chingu', 'yeppuda', 'kkeut', 'gaseum', 'nunmul',
  'que', 'para', 'pero', 'como', 'esta', 'este', 'todo', 'nada', 'vida', 'amor', 'corazon', 'siempre',
  'avec', 'pour', 'dans', 'cette', 'tout', 'faire', 'meme', 'comme', 'aussi', 'temps', 'monde', 'coeur'
])

const ENGLISH_COMMON_WORDS = new Set([
  'the', 'and', 'you', 'that', 'was', 'for', 'are', 'with', 'his', 'they', 'have', 'this', 'from',
  'one', 'had', 'word', 'but', 'not', 'what', 'all', 'were', 'when', 'your', 'can', 'said', 'there',
  'use', 'each', 'which', 'she', 'how', 'their', 'will', 'about', 'then', 'them', 'would', 'write',
  'like', 'these', 'her', 'long', 'make', 'thing', 'see', 'look', 'more', 'could', 'come', 'did',
  'sound', 'most', 'who', 'over', 'know', 'water', 'than', 'call', 'first', 'people', 'down', 'been',
  'now', 'find', 'any', 'new', 'work', 'part', 'take', 'get', 'place', 'made', 'live', 'where', 'after',
  'back', 'little', 'only', 'round', 'came', 'show', 'every', 'good', 'give', 'under', 'very', 'through',
  'just', 'great', 'think', 'say', 'help', 'much', 'before', 'move', 'right', 'same', 'tell', 'does',
  'want', 'well', 'also', 'play', 'small', 'here', 'must', 'such', 'why', 'ask', 'went', 'light', 'kind'
])

export function isLyricsWrittenInLatinNonEnglish(
  lines: LyricsLine[],
  preferredTranslationLanguage = 'en'
): boolean {
  if (!lines || lines.length === 0) return false

  // If any line contains native non-Latin script, it is not purely Latin-written
  const hasNonLatin = lines.some((line) => line.text && NON_LATIN_SCRIPT_PATTERN.test(line.text))
  if (hasNonLatin) return false

  // Count Romaji/foreign vocabulary vs common English stopwords first so paraphrased
  // English translations cannot misclassify English songs as Latinized non-English.
  let romajiCount = 0
  let englishCount = 0

  for (const line of lines) {
    const tokens = line.text.toLowerCase().match(/[a-z]{2,}/g) ?? []
    for (const token of tokens) {
      if (ROMAJI_MARKER_WORDS.has(token)) romajiCount += 1
      if (ENGLISH_COMMON_WORDS.has(token)) englishCount += 1
    }
  }

  // Signal 1: Distinct English translation only applies when the preferred language is English
  // (or translation is explicitly English) and the source text is not predominantly English words.
  const prefLower = preferredTranslationLanguage.trim().toLowerCase()
  const checkEnglishTranslation = prefLower.startsWith('en')
  if (checkEnglishTranslation && !(englishCount >= 3 && englishCount > romajiCount * 2)) {
    let translatedCount = 0
    let distinctCount = 0
    for (const line of lines) {
      if (!line.translations || line.translations.length === 0) continue
      const enTranslation = line.translations.find((t) => t.lang.trim().toLowerCase().startsWith('en'))
      if (!enTranslation || !enTranslation.text.trim()) continue
      translatedCount += 1
      if (normalizeForComparison(enTranslation.text) !== normalizeForComparison(line.text)) {
        distinctCount += 1
      }
    }
    if (distinctCount >= 1 && (translatedCount <= 2 || distinctCount / translatedCount >= 0.5)) {
      return true
    }
  }

  // Signal 2: Token frequency heuristic
  return (romajiCount >= 1 && englishCount === 0) || (romajiCount >= 2 && romajiCount > englishCount)
}
