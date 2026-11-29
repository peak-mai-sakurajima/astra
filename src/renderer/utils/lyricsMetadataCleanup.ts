const NOISE_PATTERN = /\b(official|lyrics?|lyric\s+video|music\s+video|audio|video|visuali[sz]er|hd|hq|4k|8k|remaster(?:ed)?|explicit|clean|m\/v|mv|full\s+(?:song|version)|with\s+lyrics|color\s+coded|topic|oficial|officiel|ufficiale|letra|letras|paroles|testo|sub\s+espa(?:n|ñ)ol|video\s+clip|videoclip|clip\s+officiel|audio\s+oficial|video\s+oficial|lyric\s+version)\b/i
const FEATURE_PREFIX_PATTERN = /^(?:feat\.?|ft\.?|featuring|with)\s+/i
const TRAILING_FEATURE_PATTERN = /\s+(?:feat\.?|ft\.?|featuring)\s+.+$/i
const BRACKET_PATTERN = /\s*[([{【［（]([^)\]}】］）]*)[)\]}】］）]/g
const SEGMENT_SEPARATOR_PATTERN = /\s+[-\u2013\u2014|\uFF5C]\s+/
const PLACEHOLDER_TITLES = new Set([
  'youtube music track',
  'unknown track',
  'unknown title',
  'untitled'
])
const PLACEHOLDER_ARTISTS = new Set([
  'youtube music',
  'unknown artist',
  'unknown',
  'various artists'
])

function collapseWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

function normalizeForCompare(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

const NOISE_WORD_PATTERN = new RegExp(NOISE_PATTERN.source, 'gi')

function isNoiseSegment(value: string): boolean {
  if (!NOISE_PATTERN.test(value)) return false
  const remainder = value
    .replace(NOISE_WORD_PATTERN, '')
    .replace(/\b(?:19|20)\d{2}\b/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '')
  return remainder.length === 0
}

function stripNoiseBrackets(value: string): string {
  return value.replace(BRACKET_PATTERN, (match, inner: string) => {
    const content = inner.trim()
    if (FEATURE_PREFIX_PATTERN.test(content)) return ''
    if (isNoiseSegment(content)) return ''
    return match
  })
}

export function cleanLyricsArtist(artist: string): string {
  let value = collapseWhitespace(artist)
  value = value.replace(/\s*[-\u2013\u2014]\s*topic$/i, '')
  value = value.replace(/\s*vevo$/i, '')
  value = value.replace(/\s+official$/i, '')
  value = value.replace(TRAILING_FEATURE_PATTERN, '')
  return collapseWhitespace(stripNoiseBrackets(value))
}

export function cleanLyricsTitle(title: string, artist = ''): string {
  let value = collapseWhitespace(stripNoiseBrackets(title))
  value = value.replace(TRAILING_FEATURE_PATTERN, '')

  const segments = value.split(SEGMENT_SEPARATOR_PATTERN).map((segment) => segment.trim()).filter(Boolean)
  if (segments.length > 1) {
    const kept = segments.filter((segment, index) => index === 0 || !isNoiseSegment(segment))
    const normalizedArtist = normalizeForCompare(artist)
    const head = normalizeForCompare(kept[0])
    const headIsArtist = normalizedArtist.length > 0
      && head.length > 0
      && (head === normalizedArtist || normalizedArtist.includes(head) || head.includes(normalizedArtist))
    value = headIsArtist && kept.length > 1 ? kept.slice(1).join(' - ') : kept.join(' - ')
  }

  return collapseWhitespace(value.replace(/^["'“”‘’]+|["'“”‘’]+$/g, ''))
}

export function extractYoutubeMusicVideoId(path: string): string | null {
  const match = path.match(/^(?:youtube_music:\/\/+|ytm-)([A-Za-z0-9_-]{6,})/)
  return match?.[1] ?? null
}

export function isPlaceholderYoutubeMetadata(title: string, artist: string, videoId: string): boolean {
  const normalizedTitle = normalizeForCompare(title)
  const normalizedArtist = normalizeForCompare(artist)
  if (!normalizedTitle || !normalizedArtist) return true
  if (normalizedTitle === normalizeForCompare(videoId)) return true
  if (/^\d+$/.test(normalizedTitle)) return true
  return PLACEHOLDER_TITLES.has(normalizedTitle) || PLACEHOLDER_ARTISTS.has(normalizedArtist)
}
