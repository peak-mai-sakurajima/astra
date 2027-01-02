// Pure Apple Music web service registry, URL guard, UA builder, and payload validators
// ported from Sidra 1.3.5 (src/musicService.ts, src/storefront.ts, src/player.ts).

import type {
  SidraClassicalStartPageId,
  SidraMusicStartPageId,
  SidraNowPlaying,
  SidraPlayParams,
  SidraPlaybackCapabilities,
  SidraReceiveChannel,
  SidraServiceId,
  SidraTimedMetadata
} from '../../types/sidra.ts'

export interface SidraStartPage<PageId extends string = string> {
  id: PageId
  path: string
  label: string
}

export interface SidraMusicServiceDef<PageId extends string = string> {
  id: SidraServiceId
  host: string
  origin: string
  displayName: string
  authFrameHosts: readonly string[]
  contentReadySelector: string
  startPages: readonly SidraStartPage<PageId>[]
  defaultStartPage: PageId
}

export const SHARED_AUTH_FRAME_HOSTS = [
  'auth.music.apple.com',
  'idmsa.apple.com'
] as const

export const SIDRA_CONTENT_READY_SELECTOR = '#navigation, .navigation__header, amp-chrome-player, [data-testid="search-input"]'

export const MUSIC_SERVICES: Record<SidraServiceId, SidraMusicServiceDef> = {
  music: {
    id: 'music',
    host: 'music.apple.com',
    origin: 'https://music.apple.com',
    displayName: 'Apple Music',
    authFrameHosts: SHARED_AUTH_FRAME_HOSTS,
    contentReadySelector: SIDRA_CONTENT_READY_SELECTOR,
    startPages: [
      { id: 'home', path: 'home', label: 'Home' },
      { id: 'new', path: 'new', label: 'New' },
      { id: 'radio', path: 'radio', label: 'Radio' },
      { id: 'all-playlists', path: 'library/all-playlists/', label: 'All Playlists' }
    ] as readonly SidraStartPage<SidraMusicStartPageId>[],
    defaultStartPage: 'new'
  },
  classical: {
    id: 'classical',
    host: 'classical.music.apple.com',
    origin: 'https://classical.music.apple.com',
    displayName: 'Apple Music Classical',
    authFrameHosts: SHARED_AUTH_FRAME_HOSTS,
    contentReadySelector: SIDRA_CONTENT_READY_SELECTOR,
    startPages: [
      { id: 'home', path: '', label: 'Home' },
      { id: 'browse', path: 'browse/catalog', label: 'Browse' },
      { id: 'playlists', path: 'browse/playlists', label: 'Playlists' },
      { id: 'search', path: 'search', label: 'Search' }
    ] as readonly SidraStartPage<SidraClassicalStartPageId>[],
    defaultStartPage: 'home'
  }
}

export const DEFAULT_SIDRA_SERVICE_ID: SidraServiceId = 'music'

export function isMusicServiceId(value: unknown): value is SidraServiceId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(MUSIC_SERVICES, value)
}

export function getService(id: SidraServiceId): SidraMusicServiceDef {
  return MUSIC_SERVICES[id] ?? MUSIC_SERVICES[DEFAULT_SIDRA_SERVICE_ID]
}

export function getServiceByHost(host: string): SidraMusicServiceDef | undefined {
  return Object.values(MUSIC_SERVICES).find((svc) => svc.host === host)
}

export function allServices(): readonly SidraMusicServiceDef[] {
  return Object.values(MUSIC_SERVICES)
}

export const ALLOWED_NAVIGATION_HOSTS: ReadonlySet<string> = new Set(
  allServices().flatMap((svc) => [svc.host, ...svc.authFrameHosts])
)

export const AUTH_FRAME_HOSTS: ReadonlySet<string> = new Set(SHARED_AUTH_FRAME_HOSTS)

export function isAllowedNavigationUrl(url: string): boolean {
  if (typeof url !== 'string' || !url.trim()) return false
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' && ALLOWED_NAVIGATION_HOSTS.has(parsed.hostname)
  } catch {
    return false
  }
}

export function isAllowedServiceUrl(url: string): boolean {
  if (typeof url !== 'string' || !url.trim()) return false
  try {
    const parsed = new URL(url)
    const service = getServiceByHost(parsed.hostname)
    return Boolean(
      service &&
      parsed.protocol === 'https:' &&
      parsed.origin === service.origin &&
      !parsed.username &&
      !parsed.password
    )
  } catch {
    return false
  }
}

export function buildChromeUserAgent(platform: NodeJS.Platform, chromeVersion: string): string {
  const major = (chromeVersion || '131').split('.')[0].replace(/[^\d]/g, '') || '131'
  const version = `${major}.0.0.0`
  const webkit = 'AppleWebKit/537.36 (KHTML, like Gecko)'
  const safari = 'Safari/537.36'
  if (platform === 'darwin') {
    return `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ${webkit} Chrome/${version} ${safari}`
  }
  if (platform === 'win32') {
    return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${webkit} Chrome/${version} ${safari}`
  }
  return `Mozilla/5.0 (X11; Linux x86_64) ${webkit} Chrome/${version} ${safari}`
}

export function extractStorefrontFromUrl(
  url: string
): { serviceId: SidraServiceId; storefront: string; language: string | null } | null {
  try {
    const parsed = new URL(url)
    const service = getServiceByHost(parsed.hostname)
    if (!service) return null
    const segments = parsed.pathname.split('/').filter(Boolean)
    if (segments.length === 0) return null
    const storefront = segments[0]
    if (!/^[a-z]{2}$/.test(storefront)) return null
    const language = parsed.searchParams.get('l')
    return { serviceId: service.id, storefront, language }
  } catch {
    return null
  }
}

export function extractRelativeServicePath(url: string): { serviceId: SidraServiceId; path: string } | null {
  try {
    const parsed = new URL(url)
    const service = getServiceByHost(parsed.hostname)
    if (!service) return null
    const segments = parsed.pathname.split('/').filter(Boolean)
    const pageSegments = segments[0] && /^[a-z]{2}$/.test(segments[0]) ? segments.slice(1) : segments
    const pagePath = pageSegments.join('/')
    if (pagePath !== '' || service.startPages.some((page) => page.path === '')) {
      return { serviceId: service.id, path: `${pagePath}${parsed.search}` }
    }
    return null
  } catch {
    return null
  }
}

function applyLanguageParam(url: string, language: string | null | undefined): string {
  const parsed = new URL(url)
  if (!language) {
    parsed.searchParams.delete('l')
  } else {
    parsed.searchParams.set('l', language)
  }
  return parsed.toString()
}

export function buildServiceLaunchUrl(params: {
  serviceId: SidraServiceId
  storefront?: string | null
  startPageId?: string | null
  language?: string | null
  lastPath?: string | null
}): string {
  const service = getService(params.serviceId)
  const storefront = params.storefront && /^[a-z]{2}$/.test(params.storefront) ? params.storefront : 'us'

  if (params.startPageId === 'last' && params.lastPath !== null && params.lastPath !== undefined) {
    const cleanLast = params.lastPath.replace(/^\/+/, '')
    const separator = cleanLast === '' || cleanLast.startsWith('?') ? '' : '/'
    return applyLanguageParam(`${service.origin}/${storefront}${separator}${cleanLast}`, params.language)
  }

  const pageEntry =
    service.startPages.find((p) => p.id === params.startPageId) ??
    service.startPages.find((p) => p.id === service.defaultStartPage) ??
    service.startPages[0]
  const pagePath = pageEntry.path === '' ? '' : `/${pageEntry.path}`
  return applyLanguageParam(`${service.origin}/${storefront}${pagePath}`, params.language)
}

export function buildSongUrl(songId: string, storefront?: string | null): string | null {
  const cleanId = songId.trim().replace(/^apple_music:\/\/+/, '').replace(/^am-/, '').replace(/^\/+/, '').split('?')[0]
  if (!/^[a-zA-Z0-9._-]+$/.test(cleanId)) return null
  const region = storefront && /^[a-z]{2}$/.test(storefront) ? storefront : 'us'
  return `https://music.apple.com/${region}/song/${encodeURIComponent(cleanId)}`
}

const MAX_DBUS_INT32 = 2_147_483_647
const MAX_SAFE_DURATION_MS = Math.floor(Number.MAX_SAFE_INTEGER / 1000)
const MAX_TIMED_TEXT_LENGTH = 512
const MAX_CATALOG_ID_LENGTH = 128
const UNSAFE_TIMED_TEXT = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u

type FieldValidator = (value: unknown) => boolean

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isString(value: unknown): boolean {
  return typeof value === 'string'
}

function isNonNegativeSafeInteger(value: unknown, max = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max
}

function hasValidFields(
  value: Record<string, unknown>,
  validators: Record<string, FieldValidator>
): boolean {
  return (
    Object.keys(value).every((field) => Object.prototype.hasOwnProperty.call(validators, field)) &&
    Object.entries(validators).every(([field, validate]) => value[field] === undefined || validate(value[field]))
  )
}

export function isAllowedArtworkUrl(value: unknown): boolean {
  if (typeof value !== 'string') return false
  try {
    const parsed = new URL(value)
    return (
      parsed.protocol === 'https:' &&
      (parsed.hostname === 'mzstatic.com' || parsed.hostname.endsWith('.mzstatic.com'))
    )
  } catch {
    return false
  }
}

function isPlayParams(value: unknown): value is SidraPlayParams {
  return (
    isRecord(value) &&
    hasValidFields(value, {
      catalogId: isString,
      globalId: isString,
      kind: isString,
      isLibrary: (field) => typeof field === 'boolean'
    })
  )
}

const NOW_PLAYING_FIELD_VALIDATORS: Record<keyof SidraNowPlaying, FieldValidator> = {
  occurrenceId: (field) => typeof field === 'string' && field.length <= 96 && /^d\d+_i\d+_o\d+$/.test(field),
  name: isString,
  artistName: isString,
  albumName: isString,
  artworkUrl: isAllowedArtworkUrl,
  durationInMillis: (field) => isNonNegativeSafeInteger(field, MAX_SAFE_DURATION_MS),
  url: (field) => typeof field === 'string' && isAllowedNavigationUrl(field),
  genreNames: (field) => Array.isArray(field) && field.every((genre) => typeof genre === 'string'),
  trackId: isString,
  trackNumber: (field) => isNonNegativeSafeInteger(field, MAX_DBUS_INT32),
  discNumber: (field) => isNonNegativeSafeInteger(field, MAX_DBUS_INT32),
  composerName: isString,
  releaseDate: isString,
  playParams: isPlayParams,
  sourceHost: (field) => typeof field === 'string' && getServiceByHost(field) !== undefined
}

export function sanitizeNowPlayingPayload(value: unknown): SidraNowPlaying | null {
  if (!isRecord(value)) return null
  const result: Record<string, unknown> = {}
  for (const [field, fieldValue] of Object.entries(value)) {
    if (!Object.prototype.hasOwnProperty.call(NOW_PLAYING_FIELD_VALIDATORS, field)) continue
    const validator = NOW_PLAYING_FIELD_VALIDATORS[field as keyof SidraNowPlaying]
    if (fieldValue !== undefined && validator(fieldValue)) {
      result[field] = fieldValue
    }
  }
  return result as SidraNowPlaying
}

function isSafeTimedString(value: unknown, max: number, allowEmpty = false): value is string {
  return (
    typeof value === 'string' &&
    value === value.trim() &&
    value.length <= max &&
    (allowEmpty || value.length > 0) &&
    !UNSAFE_TIMED_TEXT.test(value)
  )
}

export function sanitizeTimedMetadataPayload(value: unknown): SidraTimedMetadata | null {
  if (!isRecord(value)) return null
  if (!isSafeTimedString(value.name, MAX_TIMED_TEXT_LENGTH)) return null
  if (!isSafeTimedString(value.artistName, MAX_TIMED_TEXT_LENGTH)) return null
  if (value.albumName !== undefined && !isSafeTimedString(value.albumName, MAX_TIMED_TEXT_LENGTH, true)) return null
  if (value.trackId !== undefined && !isSafeTimedString(value.trackId, MAX_CATALOG_ID_LENGTH)) return null

  const hasTrackId = value.trackId !== undefined
  const hasPlayParams = value.playParams !== undefined
  if (hasTrackId !== hasPlayParams) return null

  let playParams: SidraTimedMetadata['playParams']
  if (hasPlayParams) {
    if (!isRecord(value.playParams)) return null
    if (!isSafeTimedString(value.playParams.catalogId, MAX_CATALOG_ID_LENGTH)) return null
    if (value.playParams.kind !== 'song') return null
    if (value.trackId !== value.playParams.catalogId) return null
    playParams = {
      catalogId: value.playParams.catalogId,
      kind: 'song'
    }
  }

  return {
    name: value.name,
    artistName: value.artistName,
    ...(value.albumName !== undefined ? { albumName: value.albumName } : {}),
    ...(value.trackId !== undefined ? { trackId: value.trackId } : {}),
    ...(playParams !== undefined ? { playParams } : {})
  }
}

export function sanitizeCapabilitiesPayload(value: unknown): SidraPlaybackCapabilities | null {
  if (!isRecord(value)) return null
  if (typeof value.canPlay !== 'boolean') return null
  if (typeof value.canPause !== 'boolean') return null
  if (value.canSeek !== null && typeof value.canSeek !== 'boolean') return null
  if (value.durationUs !== null && !isNonNegativeSafeInteger(value.durationUs)) return null
  return {
    canPlay: value.canPlay,
    canPause: value.canPause,
    canSeek: value.canSeek,
    durationUs: value.durationUs
  }
}

const VALID_RECEIVE_CHANNELS = new Set<SidraReceiveChannel>([
  'player:play',
  'player:pause',
  'player:stop',
  'player:playPause',
  'player:next',
  'player:previous',
  'player:seek',
  'player:setVolume',
  'player:setRepeat',
  'player:setShuffle',
  'player:openUri'
])

export function validatePlaybackCommand(
  channel: unknown,
  args: readonly unknown[]
): { channel: SidraReceiveChannel; args: unknown[] } | null {
  if (typeof channel !== 'string' || !VALID_RECEIVE_CHANNELS.has(channel as SidraReceiveChannel)) {
    return null
  }
  const typedChannel = channel as SidraReceiveChannel
  switch (typedChannel) {
    case 'player:play':
    case 'player:pause':
    case 'player:playPause':
    case 'player:next':
    case 'player:previous':
      return { channel: typedChannel, args: [] }
    case 'player:stop': {
      const requestId = args[0]
      if (!isNonNegativeSafeInteger(requestId) || requestId === 0) return null
      return { channel: typedChannel, args: [requestId] }
    }
    case 'player:seek': {
      const seconds = args[0]
      if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return null
      return { channel: typedChannel, args: [seconds] }
    }
    case 'player:setVolume': {
      const volume = args[0]
      if (typeof volume !== 'number' || !Number.isFinite(volume) || volume < 0 || volume > 1) return null
      return { channel: typedChannel, args: [volume] }
    }
    case 'player:setRepeat': {
      const mode = args[0]
      if (mode !== 0 && mode !== 1 && mode !== 2) return null
      return { channel: typedChannel, args: [mode] }
    }
    case 'player:setShuffle': {
      const mode = args[0]
      if (mode !== 0 && mode !== 1) return null
      return { channel: typedChannel, args: [mode] }
    }
    case 'player:openUri': {
      const uri = args[0]
      if (typeof uri !== 'string' || !isAllowedServiceUrl(uri)) return null
      return { channel: typedChannel, args: [uri] }
    }
  }
}
