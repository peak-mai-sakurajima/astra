export type SidraServiceId = 'music' | 'classical'

export type SidraMusicStartPageId = 'home' | 'new' | 'radio' | 'all-playlists' | 'last'
export type SidraClassicalStartPageId = 'home' | 'browse' | 'playlists' | 'search' | 'last'
export type SidraStartPageId = SidraMusicStartPageId | SidraClassicalStartPageId

export const MusicKitPlaybackState = {
  None: 0,
  Loading: 1,
  Playing: 2,
  Paused: 3,
  Stopped: 4,
  Ended: 5,
  Seeking: 6,
  Waiting: 7,
  Stalled: 8,
  Completed: 9
} as const

export type SidraSendChannel =
  | 'playbackStateDidChange'
  | 'nowPlayingItemDidChange'
  | 'queueDidChange'
  | 'timedMetadataDidChange'
  | 'playbackCapabilitiesDidChange'
  | 'playbackStopped'
  | 'hookReady'
  | 'playbackTimeDidChange'
  | 'repeatModeDidChange'
  | 'shuffleModeDidChange'
  | 'volumeDidChange'
  | 'nav:back'
  | 'nav:forward'
  | 'nav:reload'

export type SidraReceiveChannel =
  | 'player:play'
  | 'player:pause'
  | 'player:stop'
  | 'player:playPause'
  | 'player:next'
  | 'player:previous'
  | 'player:seek'
  | 'player:setVolume'
  | 'player:setRepeat'
  | 'player:setShuffle'
  | 'player:openUri'

export interface SidraPlayParams {
  catalogId?: string
  globalId?: string
  kind?: string
  isLibrary?: boolean
}

export interface SidraNowPlaying {
  occurrenceId?: string
  name?: string
  artistName?: string
  albumName?: string
  artworkUrl?: string
  durationInMillis?: number
  url?: string
  genreNames?: string[]
  trackId?: string
  trackNumber?: number
  discNumber?: number
  composerName?: string
  releaseDate?: string
  playParams?: SidraPlayParams
  sourceHost?: string
}

export interface SidraTimedMetadata {
  name: string
  artistName: string
  albumName?: string
  trackId?: string
  playParams?: {
    catalogId: string
    kind: 'song'
  }
}

export interface SidraPlaybackCapabilities {
  canPlay: boolean
  canPause: boolean
  canSeek: boolean | null
  durationUs: number | null
}

export interface SidraRuntimeCapabilities {
  electronVersion: string
  chromeVersion: string
  platform: NodeJS.Platform
  isCastLabsElectron: boolean
  widevineAvailable: boolean
  widevineTitle: string | null
  widevineVersion: string | null
  widevineStatus: string | null
  vmpSigned: boolean
  vmpStatusLabel: string
  webPlayerLosslessEligible: boolean
  losslessFormatLabel: string
  dolbyAtmosSupported: boolean
  audioQualitySummary: string
}

export interface SidraPrefs {
  service: SidraServiceId
  storefront: string | null
  language: string | null
  startPageMusic: SidraMusicStartPageId
  startPageClassical: SidraClassicalStartPageId
  lastPageMusic: string | null
  lastPageClassical: string | null
  zoomFactor: number
  fastPlaylistQueue: boolean
}

export const DEFAULT_SIDRA_PREFS: SidraPrefs = {
  service: 'music',
  storefront: null,
  language: null,
  startPageMusic: 'new',
  startPageClassical: 'home',
  lastPageMusic: null,
  lastPageClassical: null,
  zoomFactor: 1,
  fastPlaylistQueue: true
}

export interface SidraPlayerSnapshot {
  hookReadyUrl: string | null
  state: number
  isPlaying: boolean
  positionUs: number
  volume: number | null
  repeatMode: number | null
  shuffleMode: number | null
  capabilities: SidraPlaybackCapabilities
  nowPlaying: SidraNowPlaying | null
  timedMetadata: SidraTimedMetadata | null
}

export const EMPTY_SIDRA_PLAYER_SNAPSHOT: SidraPlayerSnapshot = {
  hookReadyUrl: null,
  state: MusicKitPlaybackState.None,
  isPlaying: false,
  positionUs: 0,
  volume: null,
  repeatMode: null,
  shuffleMode: null,
  capabilities: {
    canPlay: false,
    canPause: false,
    canSeek: false,
    durationUs: null
  },
  nowPlaying: null,
  timedMetadata: null
}

export interface SidraRuntimeState {
  isOpen: boolean
  prefs: SidraPrefs
  capabilities: SidraRuntimeCapabilities
  player: SidraPlayerSnapshot
  error: string | null
}

export interface SidraAPI {
  getState: () => Promise<SidraRuntimeState>
  open: (options?: { url?: string; service?: SidraServiceId }) => Promise<SidraRuntimeState>
  close: () => Promise<SidraRuntimeState>
  openTrack: (songId: string) => Promise<SidraRuntimeState>
  switchService: (service: SidraServiceId) => Promise<SidraRuntimeState>
  setPrefs: (patch: Partial<SidraPrefs>) => Promise<SidraRuntimeState>
  sendCommand: (channel: SidraReceiveChannel, ...args: unknown[]) => Promise<boolean>
  onState: (callback: (state: SidraRuntimeState) => void) => () => void
}
