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
  error?: string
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
