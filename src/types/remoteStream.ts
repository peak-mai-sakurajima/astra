export type ProgressiveStreamSourceType =
  | 'local'
  | 'subsonic'
  | 'jellyfin'
  | 'network'
  | 'apple_music'
  | 'youtube_music'
export type RemoteStreamSourceType = ProgressiveStreamSourceType

export interface AppleMusicStreamVariant {
  codec: 'alac' | 'ec-3' | 'aac' | string
  format: 'hi-res-lossless' | 'lossless' | 'atmos' | 'standard' | string
  sampleRate: number
  bitDepth?: number
  bitrate?: number
  channels: number
}

export interface AppleMusicAuthResult {
  authenticated: boolean
  developerToken: string | null
  mediaUserToken: string | null
  error?: string
}

export interface YouTubeMusicAuthResult {
  authenticated: boolean
  sapisid?: string | null
  oauthToken?: string | null
  cookieHeader?: string | null
  error?: string
}

export interface YouTubeMusicAccountInfo {
  name: string
  email?: string | null
  channelHandle?: string | null
  thumbnailUrl?: string | null
  dataSyncId?: string | null
}

export interface YouTubeMusicChipEndpoint {
  browseId: string
  params?: string
}

export interface YouTubeMusicFeedChip {
  title: string
  endpoint?: YouTubeMusicChipEndpoint
  deselectEndpoint?: YouTubeMusicChipEndpoint
}

export type YouTubeMusicFeedItemType = 'song' | 'video' | 'album' | 'playlist' | 'artist'

export interface YouTubeMusicFeedItem {
  videoId: string
  browseId?: string
  playlistId?: string
  itemType?: YouTubeMusicFeedItemType
  title: string
  artist: string
  album?: string
  duration?: number
  explicit?: boolean
  thumbnailUrl: string
}

export interface YouTubeMusicFeedShelf {
  title: string
  strapline?: string
  thumbnailUrl?: string
  endpoint?: YouTubeMusicChipEndpoint
  layout?: 'hero' | 'compact' | 'list' | 'video'
  items: YouTubeMusicFeedItem[]
}

export interface YouTubeMusicFeedRequest {
  mood?: string
  continuation?: string
  browseId?: string
  params?: string
  forceRefresh?: boolean
}

export interface YouTubeMusicFeedResponse {
  shelves: YouTubeMusicFeedShelf[]
  categories: string[]
  chips?: YouTubeMusicFeedChip[]
  continuation?: string | null
  backgroundUrl?: string | null
  syncedAt?: number
  fromCache?: boolean
}

export interface YouTubeMusicHistorySection {
  title: string
  songs: YouTubeMusicFeedItem[]
}

export interface YouTubeMusicExploreMood {
  title: string
  stripeColor?: number
  endpoint: YouTubeMusicChipEndpoint
}

export type YouTubeMusicSyncStatus = 'idle' | 'syncing' | 'completed' | 'error'

export interface YouTubeMusicFeedSyncState {
  overallStatus: YouTubeMusicSyncStatus
  currentOperation: string
  lastSyncedAt: number | null
  authenticated: boolean
  account: YouTubeMusicAccountInfo | null
  shelvesCount: number
  historyCount: number
  playlistsCount: number
  likedSongsCount: number
  error?: string | null
}

export interface YouTubeMusicFeedSyncSnapshot {
  account: YouTubeMusicAccountInfo | null
  homeFeed: YouTubeMusicFeedResponse
  listenAgain: YouTubeMusicFeedShelf | null
  history: YouTubeMusicHistorySection[]
  accountPlaylists: YouTubeMusicFeedItem[]
  likedSongs: YouTubeMusicFeedItem[]
  exploreMoods: YouTubeMusicExploreMood[]
  syncedAt: number
  syncState: YouTubeMusicFeedSyncState
}

export type RemoteLoadStage = 'downloading' | 'streaming' | 'complete' | 'failed'

export interface RemoteAudioLoadProgress {
  path: string
  sourceType: RemoteStreamSourceType
  stage: RemoteLoadStage
  loadedBytes: number
  totalBytes: number | null
  chunkCount: number
  percent: number | null
  done: boolean
  failed: boolean
  bufferedSeconds: number
  bufferedPercent: number | null
  analyzedSeconds: number
  analyzedPercent: number | null
  playable: boolean
}

export interface RemoteStreamInfo {
  sessionId: number
  path: string
  sourceType: RemoteStreamSourceType
  sampleRate: number
  channels: number
  durationSeconds: number | null
  startTimeSeconds: number
  initialChunk?: RemoteStreamChunk | null
}

export interface RemoteStreamChunk {
  sessionId: number
  path: string
  sourceType: RemoteStreamSourceType
  sampleRate: number
  channels: number
  frameCount: number
  pcmData: ArrayBuffer
  decodedFrames: number
  decodedSeconds: number
}

export type RemoteStreamEvent =
  | {
      sessionId: number
      path: string
      sourceType: RemoteStreamSourceType
      type: 'started'
      sampleRate: number
      channels: number
      durationSeconds: number | null
      startTimeSeconds: number
    }
  | {
      sessionId: number
      path: string
      sourceType: RemoteStreamSourceType
      type: 'complete'
      decodedFrames: number
      decodedSeconds: number
    }
  | {
      sessionId: number
      path: string
      sourceType: RemoteStreamSourceType
      type: 'cancelled'
      decodedFrames: number
      decodedSeconds: number
    }
  | {
      sessionId: number
      path: string
      sourceType: RemoteStreamSourceType
      type: 'failed'
      message: string
      decodedFrames: number
      decodedSeconds: number
    }

export type ProgressiveAudioLoadProgress = RemoteAudioLoadProgress
export type ProgressiveStreamInfo = RemoteStreamInfo
export type ProgressiveStreamChunk = RemoteStreamChunk
export type ProgressiveStreamEvent = RemoteStreamEvent
