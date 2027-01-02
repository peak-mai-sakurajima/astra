import { createHash, randomBytes } from 'node:crypto'
import { Readable } from 'node:stream'
import { URL } from 'node:url'
import { Ytdl, chooseFormat } from '@distube/ytdl-core'
import { buildChromeUserAgent } from '../../shared/sidra/musicService.ts'
import type {
  YouTubeMusicAccountInfo,
  YouTubeMusicAuthResult,
  YouTubeMusicChipEndpoint,
  YouTubeMusicExploreMood,
  YouTubeMusicFeedChip,
  YouTubeMusicFeedItem,
  YouTubeMusicFeedItemType,
  YouTubeMusicFeedRequest,
  YouTubeMusicFeedResponse,
  YouTubeMusicFeedShelf,
  YouTubeMusicFeedSyncSnapshot,
  YouTubeMusicFeedSyncState,
  YouTubeMusicHistorySection
} from '../../types/remoteStream'

export const YTM_CHROME_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

export const YTM_CLIENT_NAME = '67' // WEB_REMIX client name ID
export const YTM_CLIENT_VERSION = '1.20260213.01.00'

const YTM_ORIGIN = 'https://music.youtube.com'
const YTM_API_BASE = `${YTM_ORIGIN}/youtubei/v1`
const MAX_INLINE_RETRY_WAIT_MS = 15_000
const CHIP_CACHE_MAX_ENTRIES = 8
const CHIP_CACHE_TTL_MS = 10 * 60 * 1000
const AUTO_SYNC_COOLDOWN_MS = 5 * 60 * 1000
const MAX_CONTINUATION_PAGES = 5
const VISITOR_DATA_PATTERN = /^Cg[ts]/
const TYPE_PREFIXES = new Set(['song', 'video', 'single', 'ep', 'album', 'playlist', 'station'])
const DEFAULT_CATEGORIES = [
  'All',
  'Energise',
  'Feel good',
  'Romance',
  'Relax',
  'Work out',
  'Party',
  'Focus',
  'Sleep'
]

export function parseRetryAfterMs(value: string | null | undefined, nowMs = Date.now()): number | null {
  const header = value?.trim()
  if (!header) return null
  if (/^-?\d+$/.test(header)) {
    const seconds = Number(header)
    if (!Number.isFinite(seconds) || seconds < 0) return null
    return Math.min(seconds, Math.floor(Number.MAX_SAFE_INTEGER / 1000)) * 1000
  }
  const parsed = Date.parse(header)
  if (!Number.isFinite(parsed)) return null
  return Math.max(0, parsed - nowMs)
}

export function normalizeDataSyncId(value: string | null | undefined): string | null {
  if (!value || typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed || trimmed === 'null') return null
  const primary = trimmed.split('||')[0]?.trim()
  return primary ? primary : null
}

function normalizeThumbnailUrl(url: unknown): string {
  if (typeof url !== 'string') return ''
  const trimmed = url.trim()
  if (!trimmed) return ''
  return trimmed.startsWith('//') ? `https:${trimmed}` : trimmed
}

function pickLargestThumbnail(thumbnails: any): string {
  if (!Array.isArray(thumbnails) || thumbnails.length === 0) return ''
  const last = thumbnails[thumbnails.length - 1]
  return normalizeThumbnailUrl(last?.url)
}

function parseDurationText(raw: string | null | undefined): number | undefined {
  if (!raw || typeof raw !== 'string') return undefined
  const parts = raw.trim().split(':').map(Number)
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return undefined
  if (parts.length === 2) return parts[0] * 60 + parts[1]
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2]
  if (parts.length === 1 && parts[0] > 0) return parts[0]
  return undefined
}

function extractContinuationToken(continuations: any, contents?: any[]): string | null {
  if (Array.isArray(continuations)) {
    for (const entry of continuations) {
      const token =
        entry?.nextContinuationData?.continuation ||
        entry?.reloadContinuationData?.continuation
      if (typeof token === 'string' && token.trim()) return token.trim()
    }
  }
  if (Array.isArray(contents)) {
    for (const entry of contents) {
      const token =
        entry?.continuationItemRenderer?.continuationEndpoint?.continuationCommand?.token
      if (typeof token === 'string' && token.trim()) return token.trim()
    }
  }
  return null
}

function extractBrowseEndpoint(endpoint: any): YouTubeMusicChipEndpoint | undefined {
  const be = endpoint?.browseEndpoint || endpoint
  if (!be || typeof be.browseId !== 'string' || !be.browseId.trim()) return undefined
  return {
    browseId: be.browseId.trim(),
    ...(typeof be.params === 'string' && be.params.trim() ? { params: be.params.trim() } : {})
  }
}

function inferShelfLayout(title: string, items: YouTubeMusicFeedItem[]): YouTubeMusicFeedShelf['layout'] {
  const lower = title.trim().toLowerCase()
  if (lower === 'listen again' || lower === 'keep listening') return 'compact'
  if (items.length > 0 && items.every((it) => it.itemType === 'video')) return 'video'
  if (items.length > 0 && items.every((it) => it.itemType === 'song')) return 'list'
  if (items.length > 0 && items.every((it) => it.itemType === 'artist')) return 'compact'
  return 'compact'
}

const SUBTITLE_SEPARATOR_RE = /^[\u2022\u00b7|]$|^-$/
const SUBTITLE_INLINE_SEP_RE = /\s+[\u2022\u00b7|]\s+/
const SUBTITLE_STATS_RE = /^\d[\d.,]*\s*[kmb]?\s+(?:views?|plays?|subscribers?|songs?|tracks?|(?:monthly\s+)?(?:listeners?|audience))$/i
const SUBTITLE_DURATION_WORDS_RE = /^(?:(\d+)\s*(?:hr|hrs|hour|hours)\s*)?(?:(\d+)\s*(?:min|mins|minute|minutes)\s*)?(?:(\d+)\s*(?:sec|secs|second|seconds))?$/i
const SUBTITLE_CLOCK_RE = /^\d{1,2}:\d{2}(?::\d{2})?$/

function parseSubtitleDuration(raw: string): number | undefined {
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  if (SUBTITLE_CLOCK_RE.test(trimmed)) return parseDurationText(trimmed)
  const m = SUBTITLE_DURATION_WORDS_RE.exec(trimmed)
  if (!m || (!m[1] && !m[2] && !m[3])) return undefined
  const total = Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3] || 0)
  return total > 0 ? total : undefined
}

function isSubtitleDuration(raw: string): boolean {
  return parseSubtitleDuration(raw) !== undefined
}

function splitSubtitleSegments(runs: any[]): string[] {
  const segments: string[] = []
  let current = ''
  const flush = () => {
    const finalized = current.trim()
    if (finalized && !/^[,&]+$/.test(finalized)) {
      segments.push(finalized)
    }
    current = ''
  }
  for (const run of runs) {
    const raw = typeof run?.text === 'string' ? run.text : ''
    const trimmed = raw.trim()
    if (!trimmed) continue
    if (SUBTITLE_SEPARATOR_RE.test(trimmed)) {
      flush()
      continue
    }
    if (SUBTITLE_INLINE_SEP_RE.test(raw)) {
      const parts = raw.split(SUBTITLE_INLINE_SEP_RE)
      for (let i = 0; i < parts.length; i++) {
        if (i > 0) flush()
        current += parts[i]
      }
      continue
    }
    current += raw
  }
  flush()
  return segments
}

function extractFeedItem(item: any): YouTubeMusicFeedItem | null {
  if (!item || typeof item !== 'object') return null

  const r =
    item.musicResponsiveListItemRenderer ||
    item.musicTwoRowItemRenderer ||
    item.musicMultiRowListItemRenderer ||
    item.compactStationRenderer ||
    item.playlistVideoRenderer ||
    item.compactVideoRenderer ||
    item
  if (!r || typeof r !== 'object') return null

  const col0 = r.flexColumns?.[0]?.musicResponsiveListItemFlexColumnRenderer
  const col1 = r.flexColumns?.[1]?.musicResponsiveListItemFlexColumnRenderer
  const col3 = r.flexColumns?.[3]?.musicResponsiveListItemFlexColumnRenderer

  const browseEndpoint = extractBrowseEndpoint(r.navigationEndpoint)
  const playEndpoint =
    r.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint ||
    r.thumbnailOverlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint

  const rawVideoId =
    r.videoId ||
    r.playlistItemData?.videoId ||
    r.navigationEndpoint?.watchEndpoint?.videoId ||
    playEndpoint?.watchEndpoint?.videoId ||
    r.onTap?.watchEndpoint?.videoId ||
    col0?.navigationEndpoint?.watchEndpoint?.videoId ||
    col0?.text?.runs?.[0]?.navigationEndpoint?.watchEndpoint?.videoId ||
    col0?.title?.runs?.[0]?.navigationEndpoint?.watchEndpoint?.videoId ||
    col0?.title?.navigationEndpoint?.watchEndpoint?.videoId

  const rawPlaylistId =
    r.navigationEndpoint?.watchPlaylistEndpoint?.playlistId ||
    playEndpoint?.watchPlaylistEndpoint?.playlistId ||
    r.onTap?.watchPlaylistEndpoint?.playlistId ||
    (browseEndpoint?.browseId?.startsWith('VL') ? browseEndpoint.browseId.replace(/^VL/, '') : undefined)

  let itemType: YouTubeMusicFeedItemType = 'song'
  const cleanVid = rawVideoId ? extractCleanVideoId(rawVideoId) : null
  const isAlbumBrowse = Boolean(browseEndpoint?.browseId?.startsWith('MPREb_') || browseEndpoint?.browseId?.startsWith('OLAK'))
  const isPlaylistBrowse = Boolean(browseEndpoint?.browseId?.startsWith('VL') || browseEndpoint?.browseId?.startsWith('PL') || browseEndpoint?.browseId?.startsWith('RD'))
  const isArtistBrowse = Boolean(browseEndpoint?.browseId?.startsWith('UC'))

  if (!cleanVid) {
    if (isAlbumBrowse) itemType = 'album'
    else if (isPlaylistBrowse || rawPlaylistId) itemType = 'playlist'
    else if (isArtistBrowse) itemType = 'artist'
    else return null
  } else {
    const videoType =
      r.navigationEndpoint?.watchEndpoint?.watchEndpointMusicSupportedConfigs?.watchEndpointMusicConfig?.musicVideoType ||
      playEndpoint?.watchEndpoint?.watchEndpointMusicSupportedConfigs?.watchEndpointMusicConfig?.musicVideoType
    if (videoType === 'MUSIC_VIDEO_TYPE_OMV' || videoType === 'MUSIC_VIDEO_TYPE_UGC') {
      itemType = 'video'
    }
  }

  const effectiveId =
    cleanVid ||
    rawPlaylistId ||
    browseEndpoint?.browseId ||
    ''
  if (!effectiveId) return null

  const itemTitle =
    col0?.text?.runs?.map((x: any) => x.text).join('') ||
    col0?.text?.simpleText ||
    col0?.title?.runs?.map((x: any) => x.text).join('') ||
    col0?.title?.simpleText ||
    r.title?.runs?.map((x: any) => x.text).join('') ||
    r.title?.simpleText ||
    'Unknown Track'

  const subtitleRuns =
    col1?.text?.runs ||
    col1?.title?.runs ||
    r.subtitle?.runs ||
    r.secondTitle?.runs ||
    []
  const subtitleSegments = splitSubtitleSegments(subtitleRuns)
  let artistIdx = 0
  let subtitleDuration: number | undefined
  while (artistIdx < subtitleSegments.length - 1) {
    const seg = subtitleSegments[artistIdx]
    const lower = seg.toLowerCase()
    if (TYPE_PREFIXES.has(lower)) {
      artistIdx++
      continue
    }
    const parsedDur = parseSubtitleDuration(seg)
    if (parsedDur !== undefined) {
      if (subtitleDuration === undefined) subtitleDuration = parsedDur
      artistIdx++
      continue
    }
    break
  }
  const artist =
    subtitleSegments[artistIdx] ||
    (itemType === 'playlist' ? 'YouTube Music' : 'Unknown Artist')
  const albumFromCol3 = col3?.text?.runs?.[0]?.text?.trim()
  const rawAlbumCandidate = subtitleSegments.length > artistIdx + 1 ? subtitleSegments[artistIdx + 1] : undefined
  const album =
    albumFromCol3 ||
    (rawAlbumCandidate && !SUBTITLE_STATS_RE.test(rawAlbumCandidate) && !isSubtitleDuration(rawAlbumCandidate)
      ? rawAlbumCandidate
      : undefined)

  const durationText =
    r.fixedColumns?.[0]?.musicResponsiveListItemFixedColumnRenderer?.text?.runs?.[0]?.text ||
    r.lengthText?.runs?.[0]?.text ||
    r.lengthText?.simpleText
  const duration = parseDurationText(durationText) ?? subtitleDuration

  const badges = [...(Array.isArray(r.badges) ? r.badges : []), ...(Array.isArray(r.subtitleBadges) ? r.subtitleBadges : [])]
  const explicit = badges.some((b: any) => b?.musicInlineBadgeRenderer?.icon?.iconType === 'MUSIC_EXPLICIT_BADGE')

  const thumbnailUrl =
    pickLargestThumbnail(r.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails) ||
    pickLargestThumbnail(r.thumbnailRenderer?.musicThumbnailRenderer?.thumbnail?.thumbnails) ||
    pickLargestThumbnail(r.thumbnail?.croppedSquareThumbnailRenderer?.thumbnail?.thumbnails) ||
    pickLargestThumbnail(r.thumbnail?.thumbnails)

  return {
    videoId: effectiveId,
    ...(browseEndpoint?.browseId ? { browseId: browseEndpoint.browseId } : {}),
    ...(rawPlaylistId ? { playlistId: rawPlaylistId } : {}),
    itemType,
    title: itemTitle.trim() || 'Unknown Track',
    artist,
    ...(album ? { album } : {}),
    ...(duration !== undefined ? { duration } : {}),
    ...(explicit ? { explicit: true } : {}),
    thumbnailUrl
  }
}

function parseShelvesFromSection(sec: any): YouTubeMusicFeedShelf[] {
  if (!sec || typeof sec !== 'object') return []

  const shelf =
    sec.musicCarouselShelfRenderer ||
    sec.musicShelfRenderer ||
    sec.musicCardShelfRenderer ||
    sec.gridRenderer
  if (!shelf) {
    if (Array.isArray(sec.itemSectionRenderer?.contents)) {
      const nestedShelves: YouTubeMusicFeedShelf[] = []
      for (const inner of sec.itemSectionRenderer.contents) {
        nestedShelves.push(...parseShelvesFromSection(inner))
      }
      return nestedShelves
    }
    return []
  }

  const title =
    shelf.header?.musicCarouselShelfBasicHeaderRenderer?.title?.runs?.map((r: any) => r.text).join('') ||
    shelf.header?.musicCarouselShelfBasicHeaderRenderer?.title?.simpleText ||
    shelf.header?.musicCardShelfHeaderBasicRenderer?.title?.runs?.map((r: any) => r.text).join('') ||
    shelf.header?.gridHeaderRenderer?.title?.runs?.map((r: any) => r.text).join('') ||
    shelf.header?.gridHeaderRenderer?.title?.simpleText ||
    shelf.header?.musicHeaderRenderer?.title?.runs?.map((r: any) => r.text).join('') ||
    shelf.header?.musicHeaderRenderer?.title?.simpleText ||
    shelf.title?.runs?.map((r: any) => r.text).join('') ||
    shelf.title?.simpleText ||
    ''
  if (!title.trim()) return []

  const strapline =
    shelf.header?.musicCarouselShelfBasicHeaderRenderer?.strapline?.runs?.map((r: any) => r.text).join('') ||
    shelf.header?.musicCarouselShelfBasicHeaderRenderer?.strapline?.simpleText ||
    shelf.header?.gridHeaderRenderer?.subtitle?.runs?.map((r: any) => r.text).join('') ||
    shelf.subtitle?.runs?.map((r: any) => r.text).join('') ||
    shelf.strapline?.runs?.map((r: any) => r.text).join('') ||
    shelf.strapline?.simpleText ||
    undefined

  const thumbnailUrl =
    pickLargestThumbnail(shelf.header?.musicCarouselShelfBasicHeaderRenderer?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails) ||
    pickLargestThumbnail(shelf.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails) ||
    undefined

  const endpoint =
    extractBrowseEndpoint(shelf.header?.musicCarouselShelfBasicHeaderRenderer?.moreContentButton?.buttonRenderer?.navigationEndpoint) ||
    extractBrowseEndpoint(shelf.moreContentButton?.buttonRenderer?.navigationEndpoint) ||
    extractBrowseEndpoint(shelf.onTap)

  const rawItems = Array.isArray(shelf.contents)
    ? shelf.contents
    : Array.isArray(shelf.items)
      ? shelf.items
      : []

  const parsedItems: YouTubeMusicFeedItem[] = []
  const seenIds = new Set<string>()
  for (const item of rawItems) {
    const parsed = extractFeedItem(item)
    if (!parsed || seenIds.has(parsed.videoId)) continue
    seenIds.add(parsed.videoId)
    parsedItems.push(parsed)
  }

  if (parsedItems.length === 0) return []

  return [{
    title: title.trim(),
    ...(strapline ? { strapline } : {}),
    ...(thumbnailUrl ? { thumbnailUrl } : {}),
    ...(endpoint ? { endpoint } : {}),
    layout: inferShelfLayout(title, parsedItems),
    items: parsedItems
  }]
}

function parseChipsFromSectionList(sectionList: any): {
  chips: YouTubeMusicFeedChip[]
  categories: string[]
} {
  const rawChips = sectionList?.header?.chipCloudRenderer?.chips
  if (!Array.isArray(rawChips) || rawChips.length === 0) {
    return { chips: [], categories: [...DEFAULT_CATEGORIES] }
  }

  const chips: YouTubeMusicFeedChip[] = []
  const labels: string[] = []
  for (const rc of rawChips) {
    const rcc = rc?.chipCloudChipRenderer
    const title = rcc?.text?.runs?.map((x: any) => x.text).join('') || rcc?.text?.simpleText
    if (!title || !title.trim()) continue
    const cleanTitle = title.trim()
    labels.push(cleanTitle)
    const rawEndpoint = rcc?.navigationEndpoint || rcc?.command || rcc?.onTap
    const rawBrowse = rawEndpoint?.browseEndpoint
    const rawBrowseParams = typeof rawBrowse?.params === 'string' && rawBrowse.params.trim() ? rawBrowse.params.trim() : undefined
    const rawBrowseId = typeof rawBrowse?.browseId === 'string' && rawBrowse.browseId.trim() ? rawBrowse.browseId.trim() : undefined
    const endpoint = rawBrowseId || rawBrowseParams
      ? {
          browseId: rawBrowseId || 'FEmusic_home',
          ...(rawBrowseParams ? { params: rawBrowseParams } : {})
        }
      : extractBrowseEndpoint(rawEndpoint)
    const deselectEndpoint = extractBrowseEndpoint(rcc?.onDeselectedCommand)
    const continuationToken =
      rcc?.navigationEndpoint?.continuationEndpoint?.continuationCommand?.token ||
      rcc?.command?.continuationEndpoint?.continuationCommand?.token
    chips.push({
      title: cleanTitle,
      ...(endpoint ? { endpoint } : (typeof continuationToken === 'string' && continuationToken.trim() ? { endpoint: { browseId: 'FEmusic_home', params: continuationToken.trim() } } : {})),
      ...(deselectEndpoint ? { deselectEndpoint } : {})
    })
  }

  return {
    chips,
    categories: labels.length > 0 ? ['All', ...labels] : [...DEFAULT_CATEGORIES]
  }
}

function parseHomeResponse(data: any): {
  shelves: YouTubeMusicFeedShelf[]
  chips: YouTubeMusicFeedChip[]
  categories: string[]
  continuation: string | null
  backgroundUrl: string | null
} {
  const tab =
    data?.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0] ||
    data?.contents?.twoColumnBrowseResultsRenderer?.tabs?.[0]
  const sectionList = tab?.tabRenderer?.content?.sectionListRenderer
  const rawSections: any[] =
    data?.continuationContents?.sectionListContinuation?.contents ||
    data?.continuationContents?.musicCarouselShelfContinuation?.contents ||
    sectionList?.contents ||
    data?.contents?.sectionListRenderer?.contents ||
    (data?.continuationContents?.musicShelfContinuation
      ? [{ musicShelfRenderer: data.continuationContents.musicShelfContinuation }]
      : []) ||
    []

  const shelves: YouTubeMusicFeedShelf[] = []
  for (const sec of rawSections) {
    shelves.push(...parseShelvesFromSection(sec))
  }

  const { chips, categories } = parseChipsFromSectionList(sectionList)
  const continuation =
    extractContinuationToken(data?.continuationContents?.sectionListContinuation?.continuations, rawSections) ||
    extractContinuationToken(sectionList?.continuations, sectionList?.contents)
  const backgroundUrl = pickLargestThumbnail(data?.background?.musicThumbnailRenderer?.thumbnail?.thumbnails) || null

  return {
    shelves,
    chips,
    categories,
    continuation,
    backgroundUrl
  }
}

function isListenAgainTitle(title: string): boolean {
  const normalized = title.trim().toLowerCase()
  return normalized === 'listen again' || normalized === 'keep listening'
}

interface CachedStream {
  url: string
  expiresAt: number
}

interface CachedSongMetadata {
  videoId: string
  title: string
  artist: string
  album: string
  duration: number
  thumbnailUrl: string
  source: 'youtube_music'
  qualityBadge: string
}

export function extractCleanVideoId(raw: string): string | null {
  if (!raw || typeof raw !== 'string') return null
  let s = raw.trim()
  s = s.replace(/^youtube_music:\/\/+/, '').replace(/^ytm-/, '')
  s = s.replace(/^\/+/, '')

  if (s.includes('youtube.com') || s.includes('youtu.be')) {
    try {
      const urlObj = new URL(s.startsWith('http') ? s : `https://${s}`)
      const v = urlObj.searchParams.get('v')
      if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v
      const parts = urlObj.pathname.split('/').filter(Boolean)
      const last = parts[parts.length - 1]
      if (last && /^[a-zA-Z0-9_-]{11}$/.test(last)) return last
    } catch {}
  }

  s = s.split('?')[0].split('&')[0].split('#')[0]

  if (/^[a-zA-Z0-9_-]+$/.test(s)) {
    return s
  }

  const substringMatch = s.match(/([a-zA-Z0-9_-]{11})/)
  if (substringMatch) return substringMatch[1]

  return s.length > 0 ? s : null
}

const YTM_AUTH_POPUP_HOSTS = new Set([
  'accounts.google.com',
  'accounts.youtube.com',
  'music.youtube.com',
  'www.youtube.com',
  'youtube.com',
  'consent.google.com',
  'consent.youtube.com',
  'myaccount.google.com',
  'gds.google.com'
])

export const YTM_SIGN_IN_WINDOW_TITLE = 'Sign in to YouTube Music'
export const YTM_GOOGLE_BLOCKED_ERROR =
  'Google blocked sign-in in this embedded window. Click "Use Cookie / SAPISID" below to paste your music.youtube.com cookie header or SAPISID instead.'
export const YTM_LOGIN_CLOSED_ERROR =
  'Sign-in window closed before authentication finished. If Google blocked embedded sign-in, click "Use Cookie / SAPISID" to connect instead.'

const GOOGLE_AUTH_HOSTS = new Set([
  'accounts.google.com',
  'accounts.youtube.com'
])

export function isGoogleBlockedSignInUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:' || !GOOGLE_AUTH_HOSTS.has(parsed.hostname)) {
      return false
    }
    const path = parsed.pathname.toLowerCase()
    if (path.includes('/signin/rejected')) {
      return true
    }
    const errorParam = (parsed.searchParams.get('error') || '').toLowerCase()
    return errorParam === 'disallowed_useragent'
  } catch {
    return false
  }
}

export function isGoogleBlockedSignInText(text: string): boolean {
  if (!text) return false
  return /this browser or app may not be secure|try using a different browser|use a different browser|disallowed_useragent/i.test(text)
}

export function isAllowedYouTubeAuthPopupUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' && YTM_AUTH_POPUP_HOSTS.has(parsed.hostname)
  } catch {
    return false
  }
}

export function extractYouTubeAuthCookiesFromList(
  cookies: ReadonlyArray<{ name?: string; value?: string }>
): { cookieHeader: string; sapisid: string } | null {
  const merged = new Map<string, string>()
  for (const c of cookies) {
    if (c.name && c.value) {
      merged.set(c.name, c.value)
    }
  }
  const hasSessionCookie =
    merged.has('SID') ||
    merged.has('__Secure-3PSID') ||
    merged.has('__Secure-1PSID') ||
    merged.has('HSID') ||
    merged.has('SSID') ||
    merged.has('LOGIN_INFO')
  const sapisid =
    merged.get('SAPISID') ||
    merged.get('__Secure-3PAPISID') ||
    merged.get('__Secure-1PAPISID')
  if (!hasSessionCookie || !sapisid) {
    return null
  }
  const cookieHeader = Array.from(merged.entries())
    .map(([name, value]) => `${name}=${value}`)
    .join('; ')
  return { cookieHeader, sapisid }
}

function safeDecodeCookieValue(raw: string): string {
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

export class YouTubeMusicService {
  public connected = false
  public sapisid: string | null = null
  public cookieHeader: string | null = null
  public oauthToken: string | null = null
  public refreshToken: string | null = null
  public visitorData: string | null = null
  public dataSyncId: string | null = null
  public accountInfo: YouTubeMusicAccountInfo | null = null

  private rateLimitUntilMs = 0
  private activeLoginWindow: import('electron').BrowserWindow | null = null
  private activeLoginPromise: Promise<YouTubeMusicAuthResult> | null = null
  private chipCache = new Map<string, { storedAt: number; response: YouTubeMusicFeedResponse }>()
  private cachedFeedSnapshot: YouTubeMusicFeedSyncSnapshot | null = null
  private inFlightSync: Promise<YouTubeMusicFeedSyncSnapshot> | null = null
  private syncState: YouTubeMusicFeedSyncState = {
    overallStatus: 'idle',
    currentOperation: '',
    lastSyncedAt: null,
    authenticated: false,
    account: null,
    shelvesCount: 0,
    historyCount: 0,
    playlistsCount: 0,
    likedSongsCount: 0,
    error: null
  }

  public getAuthStatus(): YouTubeMusicAuthResult {
    return {
      authenticated: this.connected,
      sapisid: this.sapisid,
      oauthToken: this.oauthToken
    }
  }

  public disconnect(): void {
    this.connected = false
    this.sapisid = null
    this.cookieHeader = null
    this.oauthToken = null
    this.refreshToken = null
    this.visitorData = null
    this.dataSyncId = null
    this.accountInfo = null
    this.clearFeedCache()
  }

  public setDataSyncId(value: string | null | undefined): void {
    this.dataSyncId = normalizeDataSyncId(value)
  }

  public setVisitorData(value: string | null | undefined): void {
    this.visitorData = typeof value === 'string' && value.trim() ? value.trim() : null
  }

  public clearFeedCache(): void {
    this.chipCache.clear()
    this.cachedFeedSnapshot = null
    this.syncState = {
      overallStatus: 'idle',
      currentOperation: '',
      lastSyncedAt: null,
      authenticated: this.connected,
      account: this.accountInfo,
      shelvesCount: 0,
      historyCount: 0,
      playlistsCount: 0,
      likedSongsCount: 0,
      error: null
    }
  }

  public hydrateFeedCache(snapshot: YouTubeMusicFeedSyncSnapshot | null | undefined): void {
    if (!snapshot || typeof snapshot !== 'object') return
    if (!snapshot.homeFeed || !Array.isArray(snapshot.homeFeed.shelves)) return
    this.cachedFeedSnapshot = snapshot
    if (this.connected && snapshot.account) {
      this.accountInfo = snapshot.account
      if (snapshot.account.dataSyncId) {
        this.setDataSyncId(snapshot.account.dataSyncId)
      }
    }
    this.syncState = {
      ...(snapshot.syncState || this.syncState),
      overallStatus: snapshot.syncState?.overallStatus === 'syncing' ? 'completed' : (snapshot.syncState?.overallStatus || 'completed'),
      authenticated: this.connected,
      account: this.connected ? (this.accountInfo ?? snapshot.account ?? null) : null,
      lastSyncedAt: typeof snapshot.syncedAt === 'number' ? snapshot.syncedAt : (snapshot.syncState?.lastSyncedAt ?? null),
      shelvesCount: snapshot.homeFeed.shelves.length + (snapshot.listenAgain ? 1 : 0),
      historyCount: this.connected && Array.isArray(snapshot.history) ? snapshot.history.reduce((sum, sec) => sum + sec.songs.length, 0) : 0,
      playlistsCount: this.connected && Array.isArray(snapshot.accountPlaylists) ? snapshot.accountPlaylists.length : 0,
      likedSongsCount: this.connected && Array.isArray(snapshot.likedSongs) ? snapshot.likedSongs.length : 0,
      error: null
    }
  }

  public getCachedFeed(): YouTubeMusicFeedSyncSnapshot | null {
    return this.cachedFeedSnapshot
  }

  public getSyncState(): YouTubeMusicFeedSyncState {
    return {
      ...this.syncState,
      authenticated: this.connected,
      account: this.connected ? this.accountInfo : null
    }
  }

  private buildClientContext(includeLoginUser = true): Record<string, any> {
    const client: Record<string, any> = {
      clientName: 'WEB_REMIX',
      clientVersion: YTM_CLIENT_VERSION,
      gl: 'US',
      hl: 'en'
    }
    if (this.visitorData) {
      client.visitorData = this.visitorData
    }
    const ctx: Record<string, any> = { client }
    if (includeLoginUser && this.dataSyncId && this.connected) {
      ctx.user = { onBehalfOfUser: this.dataSyncId }
    }
    return ctx
  }

  private async fetchWithRetry(
    url: string,
    init: RequestInit,
    options: { maxAttempts?: number; initialDelayMs?: number } = {}
  ): Promise<Response> {
    const maxAttempts = options.maxAttempts ?? 3
    let delayMs = options.initialDelayMs ?? 500
    let attempt = 0

    while (true) {
      const cooldownMs = this.rateLimitUntilMs - Date.now()
      if (cooldownMs > MAX_INLINE_RETRY_WAIT_MS) {
        throw new Error(`YouTube rate limit active; retry after ${cooldownMs} ms`)
      }
      if (cooldownMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, cooldownMs + 1))
        continue
      }

      try {
        const resp = await fetch(url, init)
        if (resp.status === 429 || (resp.status >= 500 && resp.status <= 599)) {
          attempt++
          const retryAfterMs = parseRetryAfterMs(resp.headers?.get?.('retry-after'))
          if (resp.status === 429) {
            const waitMs = retryAfterMs ?? 5_000
            this.rateLimitUntilMs = Math.max(this.rateLimitUntilMs, Date.now() + waitMs)
          }
          if (attempt >= maxAttempts) return resp
          if (retryAfterMs !== null && retryAfterMs > MAX_INLINE_RETRY_WAIT_MS) return resp
          const jitter = Math.floor(delayMs / 2 + Math.random() * (delayMs / 2 + 1))
          await new Promise((resolve) => setTimeout(resolve, Math.max(retryAfterMs ?? 0, jitter)))
          delayMs *= 2
          continue
        }
        return resp
      } catch (err: any) {
        if (err?.name === 'AbortError' || err?.name === 'TimeoutError') {
          throw err
        }
        attempt++
        if (attempt >= maxAttempts) throw err
        const jitter = Math.floor(delayMs / 2 + Math.random() * (delayMs / 2 + 1))
        await new Promise((resolve) => setTimeout(resolve, jitter))
        delayMs *= 2
      }
    }
  }

  private streamCache = new Map<string, CachedStream>()
  private songMetadataCache = new Map<string, CachedSongMetadata>()
  private cacheTtlMs = 2 * 60 * 60 * 1000 // 2 hours
  private ytdlInstance: Ytdl | null = null
  private ytmusicInstance: any = null

  private getYtdl(): Ytdl {
    if (!this.ytdlInstance) {
      this.ytdlInstance = new Ytdl()
    }
    return this.ytdlInstance
  }

  private async getYtMusicApi(): Promise<any> {
    if (!this.ytmusicInstance) {
      const ytmModule = await import('ytmusic-api')
      const YTMusicClass = (ytmModule as any).default || ytmModule
      const instance = new (YTMusicClass as any)()
      await instance.initialize()
      this.ytmusicInstance = instance
    }
    return this.ytmusicInstance
  }

  public authenticateWithSessionCookie(sapisid: string | null | undefined): boolean {
    if (!sapisid || typeof sapisid !== 'string' || !sapisid.trim()) {
      throw new Error('Missing SAPISID cookie')
    }
    this.sapisid = sapisid.trim()
    this.connected = true
    return true
  }

  public authenticateWithFullCookie(cookieStr: string): boolean {
    if (!cookieStr || typeof cookieStr !== 'string' || !cookieStr.trim()) {
      throw new Error('Missing cookie string')
    }

    this.cookieHeader = cookieStr.trim()
    const sapisidMatch = cookieStr.match(/(?:^|;\s*)(?:SAPISID|__Secure-3PAPISID|__Secure-1PAPISID)=([^;]+)/i)
    const sapisid = sapisidMatch ? safeDecodeCookieValue(sapisidMatch[1]) : null

    if (sapisid) {
      return this.authenticateWithSessionCookie(sapisid)
    }

    try {
      const parsed = JSON.parse(cookieStr)
      if (parsed.access_token) {
        return this.authenticateWithOAuth(parsed.access_token, parsed.refresh_token)
      }
      if (parsed.cookie) {
        return this.authenticateWithFullCookie(parsed.cookie)
      }
    } catch {}

    return this.authenticateWithSessionCookie(cookieStr)
  }

  public authenticateWithOAuth(accessToken: string, refreshToken?: string): boolean {
    if (!accessToken || typeof accessToken !== 'string' || !accessToken.trim()) {
      throw new Error('Missing OAuth access token')
    }

    this.oauthToken = accessToken.trim()
    if (refreshToken && typeof refreshToken === 'string') {
      this.refreshToken = refreshToken.trim()
    }
    this.connected = true
    return true
  }

  public async openInteractiveLoginWindow(
    parentWindow?: import('electron').BrowserWindow | null,
    electronOverride?: typeof import('electron')
  ): Promise<YouTubeMusicAuthResult> {
    if (this.activeLoginPromise) {
      if (this.activeLoginWindow && !this.activeLoginWindow.isDestroyed()) {
        if (this.activeLoginWindow.isMinimized()) this.activeLoginWindow.restore()
        this.activeLoginWindow.show()
        this.activeLoginWindow.focus()
      }
      return this.activeLoginPromise
    }

    let electronModule: typeof import('electron') | null = electronOverride ?? null
    if (!electronModule) {
      try {
        electronModule = await import('electron')
      } catch {
        return {
          authenticated: false,
          sapisid: this.sapisid,
          oauthToken: this.oauthToken,
          error: 'Electron environment required for interactive sign-in window.'
        }
      }
    }

    const { BrowserWindow, session, shell } = electronModule
    if (!BrowserWindow) {
      return {
        authenticated: false,
        sapisid: this.sapisid,
        oauthToken: this.oauthToken,
        error: 'BrowserWindow is not available.'
      }
    }

    const loginUa = buildChromeUserAgent(process.platform, process.versions.chrome || '131')

    const extractAuthCookieHeader = async (
      authSession: Electron.Session
    ): Promise<{ cookieHeader: string; sapisid: string } | null> => {
      // Read cookies scoped specifically to music.youtube.com so a partial
      // accounts.google.com sign-in never produces a false-positive session.
      const ytMusicCookies = await authSession.cookies.get({ url: 'https://music.youtube.com/' })
      return extractYouTubeAuthCookiesFromList(ytMusicCookies)
    }

    const loginPromise = new Promise<YouTubeMusicAuthResult>((resolve) => {
      const authSession = session.fromPartition('persist:youtube_music_auth')
      authSession.setUserAgent(loginUa)
      const authWindow = new BrowserWindow({
        width: 1020,
        height: 740,
        parent: parentWindow || undefined,
        title: YTM_SIGN_IN_WINDOW_TITLE,
        autoHideMenuBar: true,
        backgroundColor: '#0f0f12',
        webPreferences: {
          partition: 'persist:youtube_music_auth',
          nodeIntegration: false,
          contextIsolation: true,
          sandbox: true
        }
      })
      this.activeLoginWindow = authWindow

      authWindow.on('page-title-updated', (event) => {
        event.preventDefault()
        if (!authWindow.isDestroyed()) {
          authWindow.setTitle(YTM_SIGN_IN_WINDOW_TITLE)
        }
      })

      let resolved = false
      let checking = false
      let pollTimer: ReturnType<typeof setInterval> | null = null
      const childPopups = new Set<import('electron').BrowserWindow>()

      const closeChildPopups = (): void => {
        for (const popup of childPopups) {
          try {
            if (!popup.isDestroyed()) popup.close()
          } catch {}
        }
        childPopups.clear()
      }

      const finish = (result: YouTubeMusicAuthResult): void => {
        if (resolved) return
        resolved = true
        if (pollTimer) {
          clearInterval(pollTimer)
          pollTimer = null
        }
        closeChildPopups()
        if (this.activeLoginWindow === authWindow) {
          this.activeLoginWindow = null
        }
        resolve(result)
      }

      authWindow.webContents.on('will-navigate', (event, url) => {
        try {
          const parsed = new URL(url)
          if (parsed.protocol !== 'https:') {
            event.preventDefault()
          }
        } catch {
          event.preventDefault()
        }
      })

      authWindow.webContents.on('did-create-window', (childWindow) => {
        childPopups.add(childWindow)
        childWindow.setTitle(YTM_SIGN_IN_WINDOW_TITLE)
        childWindow.on('page-title-updated', (event) => {
          event.preventDefault()
          if (!childWindow.isDestroyed()) {
            childWindow.setTitle(YTM_SIGN_IN_WINDOW_TITLE)
          }
        })
        childWindow.on('closed', () => {
          childPopups.delete(childWindow)
        })
        childWindow.webContents.on('will-navigate', (event, url) => {
          try {
            const parsed = new URL(url)
            if (parsed.protocol !== 'https:') {
              event.preventDefault()
            }
          } catch {
            event.preventDefault()
          }
        })
        const checkChildBlocked = (inspectBody: boolean) => {
          void checkWindowGoogleBlocked(childWindow, inspectBody)
        }
        childWindow.webContents.on('did-navigate', () => checkChildBlocked(false))
        childWindow.webContents.on('did-navigate-in-page', () => checkChildBlocked(true))
        childWindow.webContents.on('did-finish-load', () => checkChildBlocked(true))
      })

      authWindow.webContents.on('will-prevent-unload', (event) => {
        event.preventDefault()
      })

      authWindow.webContents.setWindowOpenHandler(({ url }) => {
        if (isAllowedYouTubeAuthPopupUrl(url)) {
          return {
            action: 'allow',
            overrideBrowserWindowOptions: {
              width: 560,
              height: 680,
              title: YTM_SIGN_IN_WINDOW_TITLE,
              autoHideMenuBar: true,
              backgroundColor: '#0f0f12',
              webPreferences: {
                partition: 'persist:youtube_music_auth',
                nodeIntegration: false,
                contextIsolation: true,
                sandbox: true
              }
            }
          }
        }
        try {
          const parsed = new URL(url)
          if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
            void shell.openExternal(parsed.href)
          }
        } catch {
          // Ignore malformed popup URLs
        }
        return { action: 'deny' }
      })

      const checkAuth = async (requireMusicOrigin: boolean) => {
        if (resolved || checking || authWindow.isDestroyed()) return
        checking = true
        try {
          if (requireMusicOrigin) {
            const currentUrl = authWindow.webContents.getURL()
            let onMusicOrigin = false
            try {
              onMusicOrigin = new URL(currentUrl).hostname === 'music.youtube.com'
            } catch {
              onMusicOrigin = false
            }
            if (!onMusicOrigin) return
          }
          const found = await extractAuthCookieHeader(authSession)
          if (!found) return
          this.authenticateWithFullCookie(found.cookieHeader)
          // Resolve before closing so the synchronous 'closed' event cannot race with finish().
          finish({
            authenticated: true,
            sapisid: this.sapisid,
            oauthToken: this.oauthToken,
            cookieHeader: found.cookieHeader
          })
          try {
            if (!authWindow.isDestroyed()) authWindow.close()
          } catch {}
        } catch {
          // Continue polling until sign-in finishes
        } finally {
          checking = false
        }
      }

      const handleGoogleBlocked = () => {
        if (resolved) return
        finish({
          authenticated: false,
          sapisid: this.sapisid,
          oauthToken: this.oauthToken,
          error: YTM_GOOGLE_BLOCKED_ERROR
        })
        try {
          if (!authWindow.isDestroyed()) authWindow.close()
        } catch {}
      }

      const checkWindowGoogleBlocked = async (
        targetWindow: import('electron').BrowserWindow,
        inspectBody: boolean
      ) => {
        if (resolved || targetWindow.isDestroyed()) return
        const currentUrl = targetWindow.webContents.getURL()
        if (isGoogleBlockedSignInUrl(currentUrl)) {
          handleGoogleBlocked()
          return
        }
        if (!inspectBody) return
        try {
          const parsed = new URL(currentUrl)
          if (!GOOGLE_AUTH_HOSTS.has(parsed.hostname)) return
          const snippet = await targetWindow.webContents.executeJavaScript(
            'String(document.body && document.body.innerText ? document.body.innerText : "").slice(0, 1600)',
            true
          )
          if (typeof snippet === 'string' && isGoogleBlockedSignInText(snippet)) {
            handleGoogleBlocked()
          }
        } catch {
          // Ignore transient navigation/script errors while polling sign-in.
        }
      }

      pollTimer = setInterval(() => {
        void checkAuth(true)
      }, 1200)

      authWindow.webContents.on('did-finish-load', () => {
        void checkAuth(true)
        void checkWindowGoogleBlocked(authWindow, true)
      })
      authWindow.webContents.on('did-navigate', () => {
        void checkAuth(true)
        void checkWindowGoogleBlocked(authWindow, false)
      })
      authWindow.webContents.on('did-navigate-in-page', () => {
        void checkAuth(true)
        void checkWindowGoogleBlocked(authWindow, true)
      })

      authWindow.on('closed', async () => {
        if (pollTimer) {
          clearInterval(pollTimer)
          pollTimer = null
        }
        if (this.activeLoginWindow === authWindow) {
          this.activeLoginWindow = null
        }
        if (!resolved) {
          try {
            const found = await extractAuthCookieHeader(authSession)
            if (found) {
              this.authenticateWithFullCookie(found.cookieHeader)
              finish({
                authenticated: true,
                sapisid: this.sapisid,
                oauthToken: this.oauthToken,
                cookieHeader: found.cookieHeader
              })
              return
            }
          } catch {}
          finish({
            authenticated: this.connected,
            sapisid: this.sapisid,
            oauthToken: this.oauthToken,
            error: this.connected ? undefined : YTM_LOGIN_CLOSED_ERROR
          })
        }
      })

      const loginUrl = 'https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fmusic.youtube.com%2F'
      void authWindow.loadURL(loginUrl, { userAgent: loginUa })
    })

    this.activeLoginPromise = loginPromise
    try {
      return await loginPromise
    } finally {
      if (this.activeLoginPromise === loginPromise) {
        this.activeLoginPromise = null
      }
    }
  }

  public generateSapisidHash(sapisid: string, origin = 'https://music.youtube.com'): string {
    const timestamp = Math.floor(Date.now() / 1000)
    const raw = `${timestamp} ${sapisid} ${origin}`
    const hash = createHash('sha1').update(raw).digest('hex')
    return `SAPISIDHASH ${timestamp}_${hash}`
  }

  public getAuthHeaders(origin = 'https://music.youtube.com'): Record<string, string> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Origin: origin,
      Referer: `${origin}/`,
      'User-Agent': YTM_CHROME_UA,
      'X-Goog-Api-Format-Version': '1',
      'x-origin': origin,
      'x-youtube-client-name': YTM_CLIENT_NAME,
      'x-youtube-client-version': YTM_CLIENT_VERSION
    }

    if (this.visitorData) {
      headers['X-Goog-Visitor-Id'] = this.visitorData
    }

    if (this.sapisid) {
      headers.Authorization = this.generateSapisidHash(this.sapisid, origin)
      headers.Cookie = this.cookieHeader || `SAPISID=${this.sapisid}; __Secure-3PAPISID=${this.sapisid};`
    } else if (this.oauthToken) {
      headers.Authorization = `Bearer ${this.oauthToken}`
    } else if (this.cookieHeader) {
      headers.Cookie = this.cookieHeader
    }

    return headers
  }

  public async resolveYoutubeAudioUrl(videoId: string): Promise<string | null> {
    if (!videoId || typeof videoId !== 'string') return null

    const trimmedId = extractCleanVideoId(videoId)
    if (!trimmedId) return null

    // Check memory cache
    const cached = this.streamCache.get(trimmedId)
    if (cached && cached.expiresAt > Date.now()) {
      return cached.url
    }

    const isDirect11CharId = /^[a-zA-Z0-9_-]{11}$/.test(trimmedId)

    if (isDirect11CharId) {
      try {
        const ytdl = this.getYtdl()
        const info = await ytdl.getInfo(trimmedId)
        const format = chooseFormat(info.formats, { quality: 'highestaudio' })

        if (format && format.url) {
          this.streamCache.set(trimmedId, {
            expiresAt: Date.now() + this.cacheTtlMs,
            url: format.url
          })
          return format.url
        }
      } catch {
        // Fall through to search/player fallback
      }
    }

    // Catalog search fallback for non-11-char IDs or titles
    try {
      const foundId = await this.searchYoutubeVideoId(trimmedId)
      if (foundId && foundId !== trimmedId && /^[a-zA-Z0-9_-]{11}$/.test(foundId)) {
        return await this.resolveYoutubeAudioUrl(foundId)
      }
    } catch {}

    return null
  }

  public clearCachedStream(videoId: string): void {
    const cleanId = extractCleanVideoId(videoId)
    if (cleanId) {
      this.streamCache.delete(cleanId)
    }
  }

  /**
   * Streams YouTube audio bytes using @distube/ytdl-core's chunked ranged delivery.
   * This sends bounded &range= requests with the signing client's User-Agent and
   * automatically resumes across fallback clients when GVS responds with HTTP 403.
   */
  public async openAudioStream(
    videoId: string,
    options: { signal?: AbortSignal; chunkSize?: number } = {}
  ): Promise<{ stream: ReadableStream<Uint8Array>; contentLength: number | null }> {
    const rawId = extractCleanVideoId(videoId)
    if (!rawId) {
      throw new Error(`Invalid YouTube video ID: ${videoId}`)
    }

    let resolvedId = rawId
    if (!/^[a-zA-Z0-9_-]{11}$/.test(resolvedId)) {
      const foundId = await this.searchYoutubeVideoId(resolvedId)
      if (!foundId || !/^[a-zA-Z0-9_-]{11}$/.test(foundId)) {
        throw new Error(`Could not find YouTube video for ${videoId}`)
      }
      resolvedId = foundId
    }

    const chunkSize = options.chunkSize ?? 512 * 1024
    const ytdl = this.getYtdl()
    const info = await ytdl.getInfo(resolvedId, { signal: options.signal })

    const audioFormats = info.formats.filter((f) => f.hasAudio && !f.hasVideo)
    const candidates: typeof audioFormats = []
    const seenItags = new Set<number>()
    try {
      const preferred = chooseFormat(info.formats, { quality: 'highestaudio' })
      if (preferred) {
        candidates.push(preferred)
        seenItags.add(preferred.itag)
      }
    } catch {
      // Fall through to manual audio candidate ordering
    }
    const fallbackOrder = [140, 251, 250, 249, 139]
    for (const itag of fallbackOrder) {
      const match = audioFormats.find((f) => f.itag === itag && !seenItags.has(f.itag))
      if (match) {
        candidates.push(match)
        seenItags.add(match.itag)
      }
    }
    for (const fmt of audioFormats) {
      if (!seenItags.has(fmt.itag)) {
        candidates.push(fmt)
        seenItags.add(fmt.itag)
      }
    }

    if (candidates.length === 0) {
      throw new Error(`No playable audio formats available for YouTube video ${resolvedId}`)
    }

    let lastError: unknown = null
    for (const format of candidates) {
      options.signal?.throwIfAborted()
      let nodeStream: Readable | null = null
      try {
        nodeStream = ytdl.download(resolvedId, {
          format,
          chunkSize,
          signal: options.signal
        })
        const iterator = nodeStream[Symbol.asyncIterator]()
        const first = await iterator.next()
        if (first.done || !first.value) {
          nodeStream.destroy()
          throw new Error(`Empty audio stream for itag ${format.itag}`)
        }

        const firstChunk = first.value instanceof Uint8Array
          ? first.value
          : new Uint8Array(first.value)
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(firstChunk)
          },
          async pull(controller) {
            try {
              const next = await iterator.next()
              if (next.done) {
                controller.close()
                return
              }
              controller.enqueue(
                next.value instanceof Uint8Array ? next.value : new Uint8Array(next.value)
              )
            } catch (error) {
              controller.error(error)
            }
          },
          cancel() {
            try {
              nodeStream?.destroy()
            } catch {
              // Ignore teardown errors
            }
            void iterator.return?.().catch(() => undefined)
          }
        })

        const parsedLength = typeof format.contentLength === 'number' && Number.isFinite(format.contentLength) && format.contentLength > 0
          ? format.contentLength
          : null
        if (format.url) {
          this.streamCache.set(resolvedId, {
            expiresAt: Date.now() + this.cacheTtlMs,
            url: format.url
          })
        }
        return { stream, contentLength: parsedLength }
      } catch (error) {
        lastError = error
        try {
          nodeStream?.destroy()
        } catch {
          // Ignore teardown errors
        }
        if (options.signal?.aborted) {
          throw error
        }
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new Error(`Failed to open YouTube audio stream for ${resolvedId}`)
  }

  public async searchYoutubeVideoId(query: string): Promise<string | null> {
    if (!query || typeof query !== 'string') return null
    try {
      const ytm = await this.getYtMusicApi()
      const songs = await ytm.searchSongs(query)
      if (Array.isArray(songs) && songs.length > 0 && songs[0].videoId) {
        return songs[0].videoId
      }
    } catch {}
    return null
  }

  public async lookupSongMetadata(videoId: string): Promise<CachedSongMetadata | null> {
    const cleanId = extractCleanVideoId(videoId)
    if (!cleanId) return null

    const cached = this.songMetadataCache.get(cleanId)
    if (cached) return cached

    const normalizeArtist = (raw: string | undefined | null): string => {
      if (!raw) return 'Unknown Artist'
      const cleaned = raw
        .replace(/\s*-\s*Topic\s*$/i, '')
        .replace(/\s*VEVO\s*$/i, '')
        .trim()
      return cleaned || 'Unknown Artist'
    }

    try {
      const ytdl = this.getYtdl()
      const info = await ytdl.getInfo(cleanId)
      const details = info.videoDetails
      const thumbnails = details.thumbnails || []
      const metadata: CachedSongMetadata = {
        videoId: cleanId,
        title: details.title || 'Unknown Title',
        artist: normalizeArtist(details.author?.name || (details as { ownerChannelName?: string }).ownerChannelName),
        album: '',
        duration: Number(details.lengthSeconds) || 0,
        thumbnailUrl: thumbnails.length > 0 ? thumbnails[thumbnails.length - 1].url : '',
        source: 'youtube_music',
        qualityBadge: 'Opus 256kbps'
      }
      if (metadata.title !== 'Unknown Title') {
        this.songMetadataCache.set(cleanId, metadata)
        return metadata
      }
    } catch {}

    try {
      const resp = await fetch(
        `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${cleanId}`)}&format=json`,
        { headers: { 'User-Agent': YTM_CHROME_UA } }
      )
      if (resp.ok) {
        const json = await resp.json() as { title?: string; author_name?: string; thumbnail_url?: string }
        const metadata: CachedSongMetadata = {
          videoId: cleanId,
          title: json.title || 'Unknown Title',
          artist: normalizeArtist(json.author_name),
          album: '',
          duration: 0,
          thumbnailUrl: json.thumbnail_url || '',
          source: 'youtube_music',
          qualityBadge: 'Opus 256kbps'
        }
        if (metadata.title !== 'Unknown Title') {
          this.songMetadataCache.set(cleanId, metadata)
          return metadata
        }
      }
    } catch {}

    return null
  }

  public async searchSongs(query: string): Promise<any[]> {
    if (!query || typeof query !== 'string') return []
    try {
      const ytm = await this.getYtMusicApi()
      const searchTasks: Promise<any>[] = [
        typeof ytm.searchSongs === 'function' ? ytm.searchSongs(query) : Promise.resolve([]),
        typeof ytm.searchVideos === 'function' ? ytm.searchVideos(query) : Promise.resolve([]),
        typeof ytm.search === 'function' ? ytm.search(query) : Promise.resolve([])
      ]

      const results = await Promise.allSettled(searchTasks)
      const songs: any[] = []
      const seenIds = new Set<string>()

      for (const res of results) {
        if (res.status === 'fulfilled' && Array.isArray(res.value)) {
          for (const s of res.value) {
            const vid = s.videoId
            if (!vid || seenIds.has(vid)) continue
            seenIds.add(vid)
            songs.push({
              videoId: vid,
              title: s.name || s.title || 'Unknown Title',
              artist: s.artist?.name || s.artists?.[0]?.name || s.author?.name || 'Unknown Artist',
              album: s.album?.name || '',
              duration: s.duration || 180,
              thumbnailUrl: s.thumbnails?.[s.thumbnails.length - 1]?.url || '',
              source: 'youtube_music',
              qualityBadge: 'Opus 256kbps'
            })
          }
        }
      }

      return songs
    } catch {}
    return []
  }

  public async searchCatalog(query: string): Promise<{
    songs: any[]
    albums: any[]
    artists: any[]
  }> {
    if (!query || typeof query !== 'string') return { songs: [], albums: [], artists: [] }
    const songs: any[] = []
    const albums: any[] = []
    const artists: any[] = []

    try {
      const ytm = await this.getYtMusicApi()
      const searchTasks: [
        Promise<any>,
        Promise<any>,
        Promise<any>,
        Promise<any>,
        Promise<any>
      ] = [
        typeof ytm.searchSongs === 'function' ? ytm.searchSongs(query) : Promise.resolve([]),
        typeof ytm.searchVideos === 'function' ? ytm.searchVideos(query) : Promise.resolve([]),
        typeof ytm.search === 'function' ? ytm.search(query) : Promise.resolve([]),
        typeof ytm.searchAlbums === 'function' ? ytm.searchAlbums(query) : Promise.resolve([]),
        typeof ytm.searchArtists === 'function' ? ytm.searchArtists(query) : Promise.resolve([])
      ]

      const [rawSongs, rawVideos, rawGeneral, rawAlbums, rawArtists] = await Promise.allSettled(searchTasks)
      const seenIds = new Set<string>()

      if (rawSongs.status === 'fulfilled' && Array.isArray(rawSongs.value)) {
        for (const s of rawSongs.value) {
          const vid = s.videoId
          if (!vid || seenIds.has(vid)) continue
          seenIds.add(vid)
          songs.push({
            videoId: vid,
            title: s.name || s.title || 'Unknown Title',
            artist: s.artist?.name || s.artists?.[0]?.name || s.author?.name || 'Unknown Artist',
            album: s.album?.name || '',
            duration: s.duration || 180,
            thumbnailUrl: s.thumbnails?.[s.thumbnails.length - 1]?.url || '',
            source: 'youtube_music',
            qualityBadge: 'Opus 256kbps'
          })
        }
      }

      if (rawVideos.status === 'fulfilled' && Array.isArray(rawVideos.value)) {
        for (const v of rawVideos.value) {
          const vid = v.videoId
          if (!vid || seenIds.has(vid)) continue
          seenIds.add(vid)
          songs.push({
            videoId: vid,
            title: v.name || v.title || 'Unknown Title',
            artist: v.artist?.name || v.artists?.[0]?.name || v.author?.name || 'Unknown Artist',
            album: v.album?.name || '',
            duration: v.duration || 180,
            thumbnailUrl: v.thumbnails?.[v.thumbnails.length - 1]?.url || '',
            source: 'youtube_music',
            qualityBadge: 'Opus 256kbps'
          })
        }
      }

      if (rawGeneral.status === 'fulfilled' && Array.isArray(rawGeneral.value)) {
        for (const item of rawGeneral.value) {
          const vid = item.videoId
          if (!vid || seenIds.has(vid)) continue
          seenIds.add(vid)
          songs.push({
            videoId: vid,
            title: item.name || item.title || 'Unknown Title',
            artist: item.artist?.name || item.artists?.[0]?.name || item.author?.name || 'Unknown Artist',
            album: item.album?.name || '',
            duration: item.duration || 180,
            thumbnailUrl: item.thumbnails?.[item.thumbnails.length - 1]?.url || '',
            source: 'youtube_music',
            qualityBadge: 'Opus 256kbps'
          })
        }
      }

      if (rawAlbums.status === 'fulfilled' && Array.isArray(rawAlbums.value)) {
        albums.push(
          ...rawAlbums.value.map((a: any) => ({
            albumId: a.albumId || a.browseId,
            title: a.name || a.title || 'Unknown Album',
            artist: a.artist?.name || a.artists?.[0]?.name || 'Unknown Artist',
            year: a.year || null,
            thumbnailUrl: a.thumbnails?.[a.thumbnails.length - 1]?.url || '',
            source: 'youtube_music',
            qualityBadge: 'Opus 256kbps'
          }))
        )
      }

      if (rawArtists.status === 'fulfilled' && Array.isArray(rawArtists.value)) {
        artists.push(
          ...rawArtists.value.map((ar: any) => ({
            artistId: ar.artistId || ar.browseId,
            name: ar.name || 'Unknown Artist',
            thumbnailUrl: ar.thumbnails?.[ar.thumbnails.length - 1]?.url || '',
            source: 'youtube_music'
          }))
        )
      }
    } catch {}

    return { songs, albums, artists }
  }

  /**
   * Infinite Algorithmic Queue / Radio:
   * Uses YouTube Music /youtubei/v1/next endpoint to fetch similar tracks
   * and auto-populate the queue for continuous radio playback.
   */
  public async getRadioTracks(videoId: string, seedTitle?: string, seedArtist?: string): Promise<any[]> {
    const cleanId = extractCleanVideoId(videoId)
    if (!cleanId) return []

    const tracks: any[] = []
    const authHeaders = this.getAuthHeaders()

    try {
      const resp = await this.fetchWithRetry('https://music.youtube.com/youtubei/v1/next?alt=json', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          videoId: cleanId,
          isAudioOnly: true,
          context: this.buildClientContext(true)
        })
      }, { maxAttempts: 2 })

      if (resp.ok) {
        const data = await resp.json()
        const tabs = data?.contents?.singleColumnMusicWatchNextResultsRenderer?.tabbedRenderer?.watchNextTabbedResultsRenderer?.tabs
        const queueTab =
          tabs?.find((t: any) => t?.tabRenderer?.content?.musicQueueRenderer)?.tabRenderer?.content?.musicQueueRenderer ||
          tabs?.[0]?.tabRenderer?.content?.musicQueueRenderer
        const contents = queueTab?.content?.playlistPanelRenderer?.contents || []

        const TYPE_PREFIXES = new Set(['song', 'video', 'single', 'ep', 'album', 'playlist', 'station'])

        for (const item of contents) {
          const r = item?.playlistPanelVideoRenderer || item?.playlistPanelVideoWrapperRenderer?.primaryRenderer
          if (!r) continue

          const rawVideoId = r.videoId || r.navigationEndpoint?.watchEndpoint?.videoId
          const cleanVid = extractCleanVideoId(rawVideoId)
          if (!cleanVid || cleanVid === cleanId) continue

          const title = r.title?.runs?.map((x: any) => x.text).join('') || r.title?.simpleText || 'Unknown Title'
          const shortRuns = r.shortBylineText?.runs || []
          const longRuns = r.longBylineText?.runs || []
          const fallbackRuns = r.bylineText?.runs || []
          const shortSegments = splitSubtitleSegments(shortRuns)
          const longSegments = splitSubtitleSegments(longRuns)
          const primarySegments = shortSegments.length > 0 ? shortSegments : (longSegments.length > 0 ? longSegments : splitSubtitleSegments(fallbackRuns))

          let artistIdx = 0
          while (artistIdx < primarySegments.length - 1) {
            const seg = primarySegments[artistIdx]
            if (TYPE_PREFIXES.has(seg.toLowerCase()) || isSubtitleDuration(seg)) {
              artistIdx++
              continue
            }
            break
          }
          const artist = primarySegments[artistIdx] || 'Unknown Artist'

          const albumSourceSegments = longSegments.length > shortSegments.length ? longSegments : primarySegments
          let albumArtistIdx = 0
          while (albumArtistIdx < albumSourceSegments.length - 1) {
            const seg = albumSourceSegments[albumArtistIdx]
            if (TYPE_PREFIXES.has(seg.toLowerCase()) || isSubtitleDuration(seg)) {
              albumArtistIdx++
              continue
            }
            break
          }
          const rawAlbum = albumSourceSegments.length > albumArtistIdx + 1 ? albumSourceSegments[albumArtistIdx + 1] : undefined
          const album = rawAlbum && !SUBTITLE_STATS_RE.test(rawAlbum) && !isSubtitleDuration(rawAlbum) ? rawAlbum : undefined
          let thumb = r.thumbnail?.thumbnails?.slice(-1)[0]?.url || r.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails?.slice(-1)[0]?.url || ''
          if (thumb.startsWith('//')) {
            thumb = `https:${thumb}`
          }

          let duration = 180
          const lengthRun = r.lengthText?.runs?.map((x: any) => x.text).join('') || r.lengthText?.simpleText
          if (lengthRun && typeof lengthRun === 'string') {
            const parts = lengthRun.trim().split(':').map(Number)
            if (parts.length === 2 && !isNaN(parts[0]) && !isNaN(parts[1])) {
              duration = parts[0] * 60 + parts[1]
            } else if (parts.length === 3 && !isNaN(parts[0]) && !isNaN(parts[1]) && !isNaN(parts[2])) {
              duration = parts[0] * 3600 + parts[1] * 60 + parts[2]
            } else if (parts.length === 1 && !isNaN(parts[0]) && parts[0] > 0) {
              duration = parts[0]
            }
          }

          tracks.push({
            videoId: cleanVid,
            title,
            artist,
            album: album || title,
            duration,
            thumbnailUrl: thumb,
            source: 'youtube_music',
            qualityBadge: 'Opus 256kbps'
          })
        }
      }
    } catch {}

    // Fallback: search similar songs if next endpoint didn't return enough tracks
    if (tracks.length < 5) {
      try {
        const ytm = await this.getYtMusicApi()
        const fallbackQuery =
          (seedArtist ? `${seedArtist} ${seedTitle || ''}`.trim() : seedTitle) ||
          (tracks.length > 0 && tracks[0].artist ? `${tracks[0].artist} radio` : `${cleanId} radio`)
        const found = await ytm.searchSongs(fallbackQuery)
        if (Array.isArray(found)) {
          for (const s of found) {
            const songCleanId = extractCleanVideoId(s.videoId)
            if (!songCleanId || songCleanId === cleanId || tracks.some((t) => t.videoId === songCleanId)) continue
            let thumb = s.thumbnails?.[s.thumbnails.length - 1]?.url || ''
            if (thumb.startsWith('//')) {
              thumb = `https:${thumb}`
            }
            tracks.push({
              videoId: songCleanId,
              title: s.name || s.title || 'Unknown Title',
              artist: s.artist?.name || s.artists?.[0]?.name || 'Unknown Artist',
              album: s.album?.name || '',
              duration: s.duration || 180,
              thumbnailUrl: thumb,
              source: 'youtube_music',
              qualityBadge: 'Opus 256kbps'
            })
          }
        }
      } catch {}
    }

    return tracks
  }

  public async getPlaylistSongs(playlistId: string): Promise<any[]> {
    if (!playlistId || typeof playlistId !== 'string') return []
    const cleanId = playlistId.trim().replace(/^VL/, '')
    const parsedSongs: any[] = []

    try {
      const browseId = cleanId.startsWith('VL') ? cleanId : `VL${cleanId}`
      const headers = this.getAuthHeaders()
      const resp = await this.fetchWithRetry('https://music.youtube.com/youtubei/v1/browse?alt=json', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          browseId,
          context: this.buildClientContext(true)
        })
      }, { maxAttempts: 2 })

      if (resp.ok) {
        const data = await resp.json()
        const sec =
          data?.contents?.twoColumnBrowseResultsRenderer?.secondaryContents?.sectionListRenderer?.contents ||
          data?.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.contents ||
          []
        const items = sec[0]?.musicPlaylistShelfRenderer?.contents || sec[0]?.musicShelfRenderer?.contents || []
        for (const it of items) {
          const r = it?.musicResponsiveListItemRenderer
          if (!r) continue
          const videoId =
            r.playlistItemData?.videoId ||
            r.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint?.videoId ||
            r.navigationEndpoint?.watchEndpoint?.videoId
          if (!videoId) continue
          const title =
            r.flexColumns?.[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs?.map((x: any) => x.text).join('') ||
            r.flexColumns?.[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.simpleText ||
            'Unknown Title'
          const col1Runs = r.flexColumns?.[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || []
          const col1Segments = splitSubtitleSegments(col1Runs)
          let artistIdx = 0
          while (artistIdx < col1Segments.length - 1) {
            const seg = col1Segments[artistIdx]
            if (TYPE_PREFIXES.has(seg.toLowerCase()) || isSubtitleDuration(seg)) {
              artistIdx++
              continue
            }
            break
          }
          const artist = col1Segments[artistIdx] || 'Unknown Artist'
          const col2Text =
            r.flexColumns?.[2]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs?.map((x: any) => x.text).join('').trim() ||
            r.flexColumns?.[2]?.musicResponsiveListItemFlexColumnRenderer?.text?.simpleText?.trim() ||
            undefined
          const fallbackAlbum = col1Segments.length > artistIdx + 1 ? col1Segments[artistIdx + 1] : undefined
          const rawAlbum = col2Text || fallbackAlbum
          const album = rawAlbum && !SUBTITLE_STATS_RE.test(rawAlbum) && !isSubtitleDuration(rawAlbum) ? rawAlbum : undefined
          const durationText =
            r.fixedColumns?.[0]?.musicResponsiveListItemFixedColumnRenderer?.text?.runs?.map((x: any) => x.text).join('') ||
            r.lengthText?.runs?.map((x: any) => x.text).join('') ||
            r.lengthText?.simpleText
          const duration = parseDurationText(durationText) ?? 180
          const thumb = r.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails?.slice(-1)[0]?.url || ''
          parsedSongs.push({
            videoId,
            title,
            artist,
            album: album || title,
            duration,
            thumbnailUrl: thumb
          })
        }
        if (parsedSongs.length > 0) return parsedSongs
      }
    } catch {}

    // Fallback: ytmusic-api
    try {
      const ytm = await this.getYtMusicApi()
      const pl = await ytm.getPlaylist(cleanId)
      if (pl && Array.isArray(pl.tracks)) {
        return pl.tracks.map((t: any) => ({
          videoId: t.videoId,
          title: t.name,
          artist: t.artist?.name || 'Unknown Artist',
          album: t.album?.name || pl.name,
          duration: t.duration || 180,
          thumbnailUrl: t.thumbnails?.[t.thumbnails.length - 1]?.url || ''
        }))
      }
    } catch {}

    return parsedSongs
  }

  public async getAlbumSongs(browseId: string): Promise<any[]> {
    if (!browseId || typeof browseId !== 'string') return []
    const cleanBrowseId = browseId.trim()
    if (!cleanBrowseId) return []

    try {
      const resp = await this.fetchWithRetry(`${YTM_API_BASE}/browse?alt=json`, {
        method: 'POST',
        headers: this.getAuthHeaders(),
        body: JSON.stringify({
          browseId: cleanBrowseId,
          context: this.buildClientContext(true)
        })
      }, { maxAttempts: 2 })

      if (resp.ok) {
        const data = await resp.json()
        const header =
          data?.header?.musicResponsiveHeaderRenderer ||
          data?.header?.musicDetailHeaderRenderer ||
          data?.contents?.twoColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.contents?.[0]?.musicResponsiveHeaderRenderer
        const albumTitle =
          header?.title?.runs?.map((r: any) => r.text).join('') ||
          header?.title?.simpleText ||
          ''
        const albumArtist =
          header?.straplineTextOne?.runs?.[0]?.text ||
          header?.subtitle?.runs?.find((r: any) => r?.navigationEndpoint?.browseEndpoint)?.text ||
          'Unknown Artist'
        const albumThumb =
          pickLargestThumbnail(header?.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails) ||
          pickLargestThumbnail(header?.thumbnail?.croppedSquareThumbnailRenderer?.thumbnail?.thumbnails) ||
          pickLargestThumbnail(data?.background?.musicThumbnailRenderer?.thumbnail?.thumbnails)

        const sections = [
          ...(data?.contents?.twoColumnBrowseResultsRenderer?.secondaryContents?.sectionListRenderer?.contents || []),
          ...(data?.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.contents || [])
        ]
        const shelf = sections.find((s: any) => s?.musicShelfRenderer || s?.musicPlaylistShelfRenderer)
        const rawItems = shelf?.musicShelfRenderer?.contents || shelf?.musicPlaylistShelfRenderer?.contents || []
        const songs: any[] = []
        const seen = new Set<string>()
        for (const entry of rawItems) {
          const item = extractFeedItem(entry)
          if (!item || item.itemType === 'album' || item.itemType === 'playlist' || item.itemType === 'artist') continue
          if (seen.has(item.videoId)) continue
          seen.add(item.videoId)
          songs.push({
            videoId: item.videoId,
            title: item.title,
            artist: item.artist === 'Unknown Artist' ? albumArtist : item.artist,
            album: item.album || albumTitle,
            duration: item.duration || 180,
            thumbnailUrl: item.thumbnailUrl || albumThumb
          })
        }
        return songs
      }
    } catch {}

    return []
  }

  private getCachedChipFeed(key: string): YouTubeMusicFeedResponse | null {
    const entry = this.chipCache.get(key)
    if (!entry) return null
    if (Date.now() - entry.storedAt > CHIP_CACHE_TTL_MS) {
      this.chipCache.delete(key)
      return null
    }
    this.chipCache.delete(key)
    this.chipCache.set(key, entry)
    return entry.response
  }

  private setCachedChipFeed(key: string, response: YouTubeMusicFeedResponse): void {
    if (this.chipCache.has(key)) this.chipCache.delete(key)
    this.chipCache.set(key, { storedAt: Date.now(), response })
    while (this.chipCache.size > CHIP_CACHE_MAX_ENTRIES) {
      const oldest = this.chipCache.keys().next().value
      if (oldest === undefined) break
      this.chipCache.delete(oldest)
    }
  }

  /**
   * Fetches a fresh visitorData token from sw.js_data (Convx AccountMapper pattern).
   */
  public async fetchVisitorData(): Promise<string | null> {
    try {
      const resp = await this.fetchWithRetry(`${YTM_ORIGIN}/sw.js_data`, {
        method: 'GET',
        headers: {
          'User-Agent': YTM_CHROME_UA,
          Origin: YTM_ORIGIN,
          Referer: `${YTM_ORIGIN}/`
        }
      }, { maxAttempts: 2 })
      if (!resp.ok) return null
      const raw = await resp.text()
      const jsonText = raw.replace(/^\)\]\}'\r?\n?/, '')
      const parsed = JSON.parse(jsonText)
      const candidates = parsed?.[0]?.[2]
      if (!Array.isArray(candidates)) return null
      const token = candidates.find((v: unknown) => typeof v === 'string' && VISITOR_DATA_PATTERN.test(v))
      if (typeof token === 'string') {
        this.visitorData = token
        return token
      }
    } catch {}
    return null
  }

  /**
   * Fetches signed-in account metadata from account/account_menu (Convx AccountMapper pattern).
   */
  public async getAccountInfo(): Promise<YouTubeMusicAccountInfo | null> {
    if (!this.connected) return null
    try {
      const resp = await this.fetchWithRetry(`${YTM_API_BASE}/account/account_menu?prettyPrint=false`, {
        method: 'POST',
        headers: this.getAuthHeaders(),
        body: JSON.stringify({ context: this.buildClientContext(true) })
      }, { maxAttempts: 2 })
      if (!resp.ok) return null
      const data = await resp.json()
      const header =
        data?.actions?.[0]?.openPopupAction?.popup?.multiPageMenuRenderer?.header?.activeAccountHeaderRenderer
      if (!header) return null
      const name = header.accountName?.runs?.map((r: any) => r.text).join('') || header.accountName?.simpleText
      if (!name) return null
      const email = header.email?.runs?.map((r: any) => r.text).join('') || header.email?.simpleText || null
      const channelHandle = header.channelHandle?.runs?.map((r: any) => r.text).join('') || header.channelHandle?.simpleText || null
      const thumbnailUrl = pickLargestThumbnail(header.accountPhoto?.thumbnails) || null
      const info: YouTubeMusicAccountInfo = {
        name,
        email,
        channelHandle,
        thumbnailUrl,
        ...(this.dataSyncId ? { dataSyncId: this.dataSyncId } : {})
      }
      this.accountInfo = info
      return info
    } catch {
      return null
    }
  }

  /**
   * Lists channels available under the active Google cookie and extracts datasyncIdToken.
   */
  public async getAccountChannels(): Promise<YouTubeMusicAccountInfo[]> {
    if (!this.connected) return []
    try {
      const resp = await this.fetchWithRetry(`${YTM_ORIGIN}/getAccountSwitcherEndpoint`, {
        method: 'GET',
        headers: this.getAuthHeaders()
      }, { maxAttempts: 2 })
      if (!resp.ok) return []
      const raw = await resp.text()
      const cleaned = raw.replace(/^\)\]\}'\r?\n?/, '')
      const root = JSON.parse(cleaned)
      if (root?.code !== 'SUCCESS') return []
      const items =
        root?.data?.contents?.[0]?.accountSectionListRenderer?.contents?.[0]?.accountItemSectionRenderer?.contents
      if (!Array.isArray(items)) return []
      const accounts: YouTubeMusicAccountInfo[] = []
      for (const entry of items) {
        const item = entry?.accountItem
        if (!item) continue
        const name = item.accountName?.simpleText || item.accountName?.runs?.map((r: any) => r.text).join('')
        if (!name) continue
        const supportedTokens = item.serviceEndpoint?.selectActiveIdentityEndpoint?.supportedTokens
        let dataSyncId: string | null = null
        if (Array.isArray(supportedTokens)) {
          for (const tok of supportedTokens) {
            const candidate = tok?.datasyncIdToken?.datasyncIdToken
            if (typeof candidate === 'string' && candidate.trim()) {
              dataSyncId = normalizeDataSyncId(candidate)
              break
            }
          }
        }
        accounts.push({
          name,
          email: null,
          channelHandle: item.channelHandle?.simpleText || null,
          thumbnailUrl: pickLargestThumbnail(item.accountPhoto?.thumbnails) || null,
          dataSyncId
        })
      }
      if (!this.dataSyncId && accounts[0]?.dataSyncId) {
        this.setDataSyncId(accounts[0].dataSyncId)
      }
      return accounts
    } catch {
      return []
    }
  }

  /**
   * Background Ingestion: Queries /youtubei/v1/browse (FEmusic_home or chip endpoint/continuation)
   * using Convx HomeMapper parsing, LRU chip caching, and continuation loop protection.
   */
  public async getHomeFeed(
    moodOrOptions?: string | YouTubeMusicFeedRequest,
    internalOptions?: { allowSearchFallback?: boolean }
  ): Promise<YouTubeMusicFeedResponse> {
    const allowSearchFallback = internalOptions?.allowSearchFallback ?? true
    const request: YouTubeMusicFeedRequest = typeof moodOrOptions === 'string'
      ? { mood: moodOrOptions }
      : (moodOrOptions || {})
    const mood = request.mood
    const continuation = request.continuation?.trim() || undefined
    const explicitBrowseId = request.browseId?.trim() || undefined
    const explicitParams = request.params?.trim() || undefined
    const forceRefresh = Boolean(request.forceRefresh)

    const matchesMood = (chipText: string, targetMood: string): boolean => {
      if (!chipText || !targetMood) return false
      const c = chipText.trim().toLowerCase()
      const t = targetMood.trim().toLowerCase()
      if (c === t) return true
      const cNorm = c.replace(/[^a-z0-9]/g, '')
      const tNorm = t.replace(/[^a-z0-9]/g, '')
      if (cNorm === tNorm) return true
      const cStem = cNorm.replace(/ise\b/, 'ize')
      const tStem = tNorm.replace(/ise\b/, 'ize')
      if (cStem === tStem) return true
      if (cStem.startsWith('energ') && tStem.startsWith('energ')) return true
      if (cNorm.includes(tNorm) || tNorm.includes(cNorm)) return true
      return false
    }

    const authHeaders = this.getAuthHeaders()

    // Continuation request (Convx HomeMapper.homeContinuation)
    if (continuation) {
      try {
        const contResp = await this.fetchWithRetry(`${YTM_API_BASE}/browse?alt=json`, {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({
            continuation,
            context: this.buildClientContext(true)
          })
        }, { maxAttempts: 2 })
        if (contResp.ok) {
          const contData = await contResp.json()
          const parsed = parseHomeResponse(contData)
          const nextContinuation =
            parsed.continuation && parsed.continuation !== continuation && parsed.shelves.length > 0
              ? parsed.continuation
              : null
          return {
            shelves: parsed.shelves,
            categories: parsed.categories,
            chips: parsed.chips,
            continuation: nextContinuation,
            backgroundUrl: parsed.backgroundUrl,
            syncedAt: Date.now()
          }
        }
      } catch {}
      return {
        shelves: [],
        categories: [...DEFAULT_CATEGORIES],
        chips: [],
        continuation: null,
        backgroundUrl: null,
        syncedAt: Date.now()
      }
    }

    // Direct chip endpoint request (browseId + params, or params-only targeting FEmusic_home) with LRU cache
    if (explicitBrowseId || explicitParams) {
      const targetBrowseId = explicitBrowseId || 'FEmusic_home'
      const cacheKey = `${targetBrowseId}|${explicitParams || ''}|${mood || ''}`
      if (!forceRefresh) {
        const cached = this.getCachedChipFeed(cacheKey)
        if (cached) {
          return { ...cached, fromCache: true }
        }
      }
      try {
        const payload: Record<string, any> = {
          browseId: targetBrowseId,
          context: this.buildClientContext(true)
        }
        if (explicitParams) payload.params = explicitParams
        const chipResp = await this.fetchWithRetry(`${YTM_API_BASE}/browse?alt=json`, {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify(payload)
        }, { maxAttempts: 2 })
        if (chipResp.ok) {
          const chipData = await chipResp.json()
          const parsed = parseHomeResponse(chipData)
          const response: YouTubeMusicFeedResponse = {
            shelves: parsed.shelves,
            categories: parsed.categories,
            chips: parsed.chips,
            continuation: parsed.continuation,
            backgroundUrl: parsed.backgroundUrl,
            syncedAt: Date.now()
          }
          if (parsed.shelves.length > 0) {
            this.setCachedChipFeed(cacheKey, response)
          }
          return response
        }
      } catch {}
      // Do not silently fall through to unfiltered FEmusic_home for an explicit chip/browse request
      return {
        shelves: [],
        categories: [...DEFAULT_CATEGORIES],
        chips: [],
        continuation: null,
        backgroundUrl: null,
        syncedAt: Date.now()
      }
    }

    let chipParams: string | undefined
    let chipBrowseId = 'FEmusic_home'
    let dynamicCategories = [...DEFAULT_CATEGORIES]
    let dynamicChips: YouTubeMusicFeedChip[] = []
    let baseData: any = null

    // 1. Inspect base home feed and dynamic mood chips
    try {
      const baseResp = await this.fetchWithRetry(`${YTM_API_BASE}/browse?alt=json`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          browseId: 'FEmusic_home',
          context: this.buildClientContext(true)
        })
      }, { maxAttempts: 2 })

      if (baseResp.ok) {
        baseData = await baseResp.json()
        const baseParsed = parseHomeResponse(baseData)
        dynamicChips = baseParsed.chips
        dynamicCategories = baseParsed.categories
        if (mood && mood !== 'All') {
          const matchedChip = dynamicChips.find((chip) => matchesMood(chip.title, mood))
          if (matchedChip?.endpoint) {
            chipBrowseId = matchedChip.endpoint.browseId || 'FEmusic_home'
            chipParams = matchedChip.endpoint.params
          }
        }
      }
    } catch {}

    // 2. Query home feed with chip parameters if a mood chip matched
    let browseData: any = null
    if (chipParams) {
      const cacheKey = `${chipBrowseId}|${chipParams}|${mood || ''}`
      if (!forceRefresh) {
        const cached = this.getCachedChipFeed(cacheKey)
        if (cached) {
          return {
            ...cached,
            categories: dynamicCategories,
            chips: dynamicChips,
            fromCache: true
          }
        }
      }
      const browsePayload: Record<string, any> = {
        browseId: chipBrowseId,
        params: chipParams,
        context: this.buildClientContext(true)
      }
      try {
        const browseResp = await this.fetchWithRetry(`${YTM_API_BASE}/browse?alt=json`, {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify(browsePayload)
        }, { maxAttempts: 2 })
        if (browseResp.ok) {
          browseData = await browseResp.json()
        }
      } catch {}
    } else if (!mood || mood === 'All') {
      browseData = baseData
    }

    let shelves: YouTubeMusicFeedShelf[] = []
    let nextContinuation: string | null = null
    let backgroundUrl: string | null = null

    if (browseData) {
      const parsed = parseHomeResponse(browseData)
      shelves = parsed.shelves
      nextContinuation = parsed.continuation
      backgroundUrl = parsed.backgroundUrl
      if (parsed.chips.length > 0 && dynamicChips.length === 0) {
        dynamicChips = parsed.chips
      }
      if (parsed.categories.length > 0 && dynamicCategories.length === 0) {
        dynamicCategories = parsed.categories
      }
    }

    // 3. Fallback: if InnerTube returned no shelves, fallback to YTMusic search when allowed
    if (shelves.length === 0 && allowSearchFallback) {
      try {
        const ytm = await this.getYtMusicApi()
        const query = mood && mood !== 'All' ? `${mood} music` : 'Top hits'
        const fallbackSongs = await ytm.searchSongs(query)
        if (Array.isArray(fallbackSongs) && fallbackSongs.length > 0) {
          shelves.push({
            title: mood && mood !== 'All' ? `${mood} Mix` : 'Algorithmic Quick Picks',
            strapline: 'Curated audio stream',
            layout: 'compact',
            items: fallbackSongs.slice(0, 16).map((s: any) => ({
              videoId: s.videoId,
              itemType: 'song' as const,
              title: s.name || s.title || 'Unknown Track',
              artist: s.artist?.name || s.artists?.[0]?.name || 'Unknown Artist',
              album: s.album?.name || '',
              thumbnailUrl: pickLargestThumbnail(s.thumbnails)
            }))
          })
        }
      } catch {}
    }

    const response: YouTubeMusicFeedResponse = {
      shelves,
      categories: dynamicCategories,
      chips: dynamicChips,
      continuation: nextContinuation,
      backgroundUrl,
      syncedAt: Date.now()
    }

    if (chipParams && shelves.length > 0) {
      this.setCachedChipFeed(`${chipBrowseId}|${chipParams}|${mood || ''}`, response)
    }

    return response
  }

  /**
   * Fetches listening history sections from FEmusic_history (Convx LibraryMapper.musicHistory).
   */
  public async getMusicHistory(): Promise<YouTubeMusicHistorySection[]> {
    if (!this.connected) return []
    try {
      const resp = await this.fetchWithRetry(`${YTM_API_BASE}/browse?alt=json`, {
        method: 'POST',
        headers: this.getAuthHeaders(),
        body: JSON.stringify({
          browseId: 'FEmusic_history',
          context: this.buildClientContext(true)
        })
      }, { maxAttempts: 2 })
      if (!resp.ok) return []
      const data = await resp.json()
      const rawSections =
        data?.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.contents || []
      const sections: YouTubeMusicHistorySection[] = []
      for (const sec of rawSections) {
        const shelf = sec?.musicShelfRenderer
        if (!shelf) continue
        const title = shelf.title?.runs?.map((r: any) => r.text).join('') || shelf.title?.simpleText || ''
        if (!title.trim()) continue
        const songs: YouTubeMusicFeedItem[] = []
        const seen = new Set<string>()
        for (const entry of (Array.isArray(shelf.contents) ? shelf.contents : [])) {
          const item = extractFeedItem(entry)
          if (!item || seen.has(item.videoId)) continue
          seen.add(item.videoId)
          songs.push(item)
        }
        if (songs.length > 0) {
          sections.push({ title: title.trim(), songs })
        }
      }
      return sections
    } catch {
      return []
    }
  }

  /**
   * Fetches saved account playlists from FEmusic_liked_playlists with continuation pagination.
   */
  public async getAccountPlaylists(maxPages = MAX_CONTINUATION_PAGES): Promise<YouTubeMusicFeedItem[]> {
    if (!this.connected) return []
    const items: YouTubeMusicFeedItem[] = []
    const seen = new Set<string>()
    let continuation: string | null = null
    let page = 0

    try {
      while (page < maxPages) {
        const body: Record<string, any> = continuation
          ? { continuation, context: this.buildClientContext(true) }
          : { browseId: 'FEmusic_liked_playlists', context: this.buildClientContext(true) }
        const resp = await this.fetchWithRetry(`${YTM_API_BASE}/browse?alt=json`, {
          method: 'POST',
          headers: this.getAuthHeaders(),
          body: JSON.stringify(body)
        }, { maxAttempts: 2 })
        if (!resp.ok) break
        const data = await resp.json()

        let rawItems: any[] = []
        let nextToken: string | null = null
        if (continuation) {
          const grid = data?.continuationContents?.gridContinuation
          const shelf = data?.continuationContents?.musicShelfContinuation
          rawItems = grid?.items || shelf?.contents || []
          nextToken = extractContinuationToken(grid?.continuations || shelf?.continuations, rawItems)
        } else {
          const firstSection =
            data?.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.contents?.[0]
          const grid = firstSection?.gridRenderer
          const shelf = firstSection?.musicShelfRenderer
          rawItems = grid?.items || shelf?.contents || []
          nextToken = extractContinuationToken(grid?.continuations || shelf?.continuations, rawItems)
        }

        for (const entry of rawItems) {
          const parsed = extractFeedItem(entry)
          if (!parsed) continue
          const pid = (parsed.playlistId || parsed.browseId || parsed.videoId).replace(/^VL/, '')
          if (!pid || pid === 'SE' || seen.has(pid)) continue
          seen.add(pid)
          items.push({
            ...parsed,
            videoId: pid,
            playlistId: pid,
            itemType: 'playlist'
          })
        }

        if (!nextToken || nextToken === continuation) break
        continuation = nextToken
        page++
      }
    } catch {}

    return items
  }

  /**
   * Fetches liked songs from VLLM playlist with continuation pagination.
   */
  public async getLikedSongs(maxPages = MAX_CONTINUATION_PAGES): Promise<YouTubeMusicFeedItem[]> {
    if (!this.connected) return []
    const items: YouTubeMusicFeedItem[] = []
    const seen = new Set<string>()
    let continuation: string | null = null
    let page = 0

    try {
      while (page < maxPages) {
        const body: Record<string, any> = continuation
          ? { continuation, context: this.buildClientContext(true) }
          : { browseId: 'VLLM', context: this.buildClientContext(true) }
        const resp = await this.fetchWithRetry(`${YTM_API_BASE}/browse?alt=json`, {
          method: 'POST',
          headers: this.getAuthHeaders(),
          body: JSON.stringify(body)
        }, { maxAttempts: 2 })
        if (!resp.ok) break
        const data = await resp.json()

        let rawItems: any[] = []
        let nextToken: string | null = null
        if (continuation) {
          const shelf = data?.continuationContents?.musicPlaylistShelfContinuation || data?.continuationContents?.musicShelfContinuation
          rawItems = shelf?.contents || []
          nextToken = extractContinuationToken(shelf?.continuations, rawItems)
        } else {
          const sections =
            data?.contents?.twoColumnBrowseResultsRenderer?.secondaryContents?.sectionListRenderer?.contents ||
            data?.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.contents ||
            []
          const shelf = sections[0]?.musicPlaylistShelfRenderer || sections[0]?.musicShelfRenderer
          rawItems = shelf?.contents || []
          nextToken = extractContinuationToken(shelf?.continuations, rawItems)
        }

        for (const entry of rawItems) {
          const parsed = extractFeedItem(entry)
          if (!parsed || seen.has(parsed.videoId)) continue
          seen.add(parsed.videoId)
          items.push(parsed)
        }

        if (!nextToken || nextToken === continuation) break
        continuation = nextToken
        page++
      }
    } catch {}

    return items
  }

  /**
   * Fetches explore mood/genre tiles from FEmusic_explore (Convx HomeMapper.explore).
   */
  public async getExploreMoods(): Promise<YouTubeMusicExploreMood[]> {
    try {
      const resp = await this.fetchWithRetry(`${YTM_API_BASE}/browse?alt=json`, {
        method: 'POST',
        headers: this.getAuthHeaders(),
        body: JSON.stringify({
          browseId: 'FEmusic_explore',
          context: this.buildClientContext(true)
        })
      }, { maxAttempts: 2 })
      if (!resp.ok) return []
      const data = await resp.json()
      const sections =
        data?.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.contents || []
      const moodSection = sections.find((sec: any) =>
        sec?.musicCarouselShelfRenderer?.header?.musicCarouselShelfBasicHeaderRenderer?.moreContentButton?.buttonRenderer?.navigationEndpoint?.browseEndpoint?.browseId === 'FEmusic_moods_and_genres'
      )
      const contents = moodSection?.musicCarouselShelfRenderer?.contents || []
      const moods: YouTubeMusicExploreMood[] = []
      const seen = new Set<string>()
      for (const entry of contents) {
        const btn = entry?.musicNavigationButtonRenderer
        if (!btn) continue
        const title = btn.buttonText?.runs?.map((r: any) => r.text).join('') || btn.buttonText?.simpleText
        const endpoint = extractBrowseEndpoint(btn.clickCommand)
        if (!title || !endpoint) continue
        const key = `${title.toLowerCase()}|${endpoint.browseId}|${endpoint.params || ''}`
        if (seen.has(key)) continue
        seen.add(key)
        moods.push({
          title: title.trim(),
          ...(typeof btn.solid?.leftStripeColor === 'number' ? { stripeColor: btn.solid.leftStripeColor } : {}),
          endpoint
        })
      }
      return moods
    } catch {
      return []
    }
  }

  /**
   * Full YouTube Music feed sync modeled after Convx HomeViewModel.load() + SyncUtils:
   * refreshes account info, merges FEmusic_home + FEmusic_new_releases with deduplication,
   * extracts Listen Again, and syncs history, account playlists, liked songs, and explore moods.
   */
  public async syncFeed(options: {
    force?: boolean
    onPersist?: (snapshot: YouTubeMusicFeedSyncSnapshot) => Promise<void> | void
  } = {}): Promise<YouTubeMusicFeedSyncSnapshot> {
    if (this.inFlightSync) return this.inFlightSync

    const now = Date.now()
    if (
      !options.force &&
      this.cachedFeedSnapshot &&
      this.cachedFeedSnapshot.syncState?.authenticated === this.connected &&
      this.syncState.lastSyncedAt &&
      now - this.syncState.lastSyncedAt < AUTO_SYNC_COOLDOWN_MS
    ) {
      return this.cachedFeedSnapshot
    }

    const run = (async (): Promise<YouTubeMusicFeedSyncSnapshot> => {
      this.syncState = {
        ...this.syncState,
        overallStatus: 'syncing',
        currentOperation: 'Refreshing YouTube Music feed',
        authenticated: this.connected,
        error: null
      }

      try {
        if (options.force) {
          this.chipCache.clear()
        }

        if (!this.visitorData) {
          await this.fetchVisitorData()
        }

        let account: YouTubeMusicAccountInfo | null = this.connected ? this.accountInfo : null
        if (this.connected) {
          this.syncState.currentOperation = 'Syncing account profile'
          // Resolve dataSyncId before calling account_menu so Brand Accounts include onBehalfOfUser
          if (!this.dataSyncId) {
            try {
              await this.getAccountChannels()
            } catch {}
          }
          const info = await this.getAccountInfo()
          if (info) {
            account = {
              ...info,
              ...(this.dataSyncId ? { dataSyncId: this.dataSyncId } : {})
            }
            this.accountInfo = account
          }
        } else {
          account = null
          this.accountInfo = null
        }

        this.syncState.currentOperation = 'Syncing home feed and new releases'
        const [homeRes, newReleasesRes, exploreRes] = await Promise.allSettled([
          this.getHomeFeed({ mood: 'All', forceRefresh: true }, { allowSearchFallback: false }),
          this.fetchWithRetry(`${YTM_API_BASE}/browse?alt=json`, {
            method: 'POST',
            headers: this.getAuthHeaders(),
            body: JSON.stringify({
              browseId: 'FEmusic_new_releases',
              context: this.buildClientContext(true)
            })
          }, { maxAttempts: 2 }).then(async (r) => (r.ok ? parseHomeResponse(await r.json()).shelves : [])),
          this.getExploreMoods()
        ])

        const homeFeed: YouTubeMusicFeedResponse = homeRes.status === 'fulfilled'
          ? homeRes.value
          : { shelves: [], categories: [...DEFAULT_CATEGORIES], chips: [], continuation: null, backgroundUrl: null, syncedAt: Date.now() }
        const newReleaseShelves: YouTubeMusicFeedShelf[] = newReleasesRes.status === 'fulfilled' ? newReleasesRes.value : []
        const exploreMoods: YouTubeMusicExploreMood[] = exploreRes.status === 'fulfilled' ? exploreRes.value : []

        // Merge FEmusic_home + FEmusic_new_releases and deduplicate by lowercase title (Convx HomeViewModel)
        const seenTitles = new Set<string>()
        const mergedShelves: YouTubeMusicFeedShelf[] = []
        let listenAgain: YouTubeMusicFeedShelf | null = null
        for (const shelf of [...homeFeed.shelves, ...newReleaseShelves]) {
          const key = shelf.title.trim().toLowerCase()
          if (!key || seenTitles.has(key) || shelf.items.length === 0) continue
          seenTitles.add(key)
          if (!listenAgain && isListenAgainTitle(shelf.title)) {
            listenAgain = shelf
          } else {
            mergedShelves.push(shelf)
          }
        }

        let history: YouTubeMusicHistorySection[] = []
        let accountPlaylists: YouTubeMusicFeedItem[] = []
        let likedSongs: YouTubeMusicFeedItem[] = []

        if (this.connected) {
          this.syncState.currentOperation = 'Syncing history, playlists, and liked songs'
          const [historyRes, playlistsRes, likedRes] = await Promise.allSettled([
            this.getMusicHistory(),
            this.getAccountPlaylists(),
            this.getLikedSongs()
          ])
          if (historyRes.status === 'fulfilled') history = historyRes.value
          if (playlistsRes.status === 'fulfilled') accountPlaylists = playlistsRes.value
          if (likedRes.status === 'fulfilled') likedSongs = likedRes.value
        }

        const syncedAt = Date.now()
        const totalMergedShelves = mergedShelves.length + (listenAgain ? 1 : 0)
        const hasExistingFeed = Boolean(
          this.cachedFeedSnapshot &&
          (this.cachedFeedSnapshot.homeFeed.shelves.length > 0 || this.cachedFeedSnapshot.listenAgain)
        )
        if (totalMergedShelves === 0 && hasExistingFeed) {
          const message = 'YouTube Music feed sync returned no shelves; keeping cached feed.'
          this.syncState = {
            ...this.syncState,
            overallStatus: 'error',
            currentOperation: '',
            authenticated: this.connected,
            account,
            error: message
          }
          return {
            ...this.cachedFeedSnapshot!,
            syncState: { ...this.syncState }
          }
        }

        const finalHomeFeed: YouTubeMusicFeedResponse = {
          ...homeFeed,
          shelves: mergedShelves,
          syncedAt
        }
        const historyCount = history.reduce((sum, sec) => sum + sec.songs.length, 0)
        const noShelvesReturned = totalMergedShelves === 0
        const syncState: YouTubeMusicFeedSyncState = {
          overallStatus: noShelvesReturned ? 'error' : 'completed',
          currentOperation: '',
          lastSyncedAt: noShelvesReturned ? this.syncState.lastSyncedAt : syncedAt,
          authenticated: this.connected,
          account,
          shelvesCount: totalMergedShelves,
          historyCount,
          playlistsCount: accountPlaylists.length,
          likedSongsCount: likedSongs.length,
          error: noShelvesReturned ? 'Could not fetch YouTube Music feed.' : null
        }

        const snapshot: YouTubeMusicFeedSyncSnapshot = {
          account,
          homeFeed: finalHomeFeed,
          listenAgain,
          history,
          accountPlaylists,
          likedSongs,
          exploreMoods,
          syncedAt,
          syncState
        }

        if (syncState.overallStatus === 'completed') {
          this.cachedFeedSnapshot = snapshot
          if (options.onPersist) {
            try {
              await options.onPersist(snapshot)
            } catch {}
          }
        }
        this.syncState = syncState
        return snapshot
      } catch (err) {
        const message = err instanceof Error ? err.message : 'YouTube Music feed sync failed.'
        this.syncState = {
          ...this.syncState,
          overallStatus: 'error',
          currentOperation: '',
          authenticated: this.connected,
          error: message
        }
        throw err
      }
    })()

    this.inFlightSync = run
    try {
      return await run
    } finally {
      this.inFlightSync = null
    }
  }

  /**
   * Playback Scrobbler (Closed-Loop Feedback):
   * When a song is played for >30 seconds in Astra, pings YouTube's watch-time beacon
   * (/youtubei/v1/playback/stats?docid=<videoId>&cmt=...) with the authenticated session
   * so Google updates listening history and personalizes future recommendations.
   */
  public async recordPlaybackStats(
    videoId: string,
    currentTimeSeconds: number,
    durationSeconds?: number
  ): Promise<boolean> {
    const cleanId = extractCleanVideoId(videoId)
    if (!cleanId) return false

    // Must be played for >= 30 seconds to scrobble
    if (typeof currentTimeSeconds !== 'number' || isNaN(currentTimeSeconds) || currentTimeSeconds < 30) {
      return false
    }

    const cpn = randomBytes(8).toString('hex')
    const effectiveLen = typeof durationSeconds === 'number' && Number.isFinite(durationSeconds) && durationSeconds > 0
      ? durationSeconds
      : Math.max(180, currentTimeSeconds)
    const clampedCurrent = Math.min(currentTimeSeconds, effectiveLen)
    const cmt = clampedCurrent.toFixed(1)
    const len = effectiveLen.toFixed(1)

    const queryParams = new URLSearchParams({
      docid: cleanId,
      cmt,
      len,
      cpn,
      ver: '2',
      state: 'playing',
      fs: '0',
      volume: '100',
      ns: 'yt',
      el: 'detailpage',
      fexp: 'all'
    })

    const beaconUrl = `https://music.youtube.com/youtubei/v1/playback/stats?${queryParams.toString()}`
    const authHeaders = this.getAuthHeaders()

    try {
      const resp = await fetch(beaconUrl, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          context: {
            client: {
              clientName: 'WEB_REMIX',
              clientVersion: YTM_CLIENT_VERSION,
              gl: 'US',
              hl: 'en'
            }
          },
          playbackContext: {
            contentPlaybackContext: {
              currentUrl: `/watch?v=${cleanId}`,
              vis: 0
            }
          }
        })
      })

      return resp.ok || resp.status === 204
    } catch {
      return false
    }
  }
}

export const defaultYouTubeMusicService = new YouTubeMusicService()
