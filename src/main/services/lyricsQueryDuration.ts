import type { LyricsTrackQuery } from '../../types/lyrics'

export const YTM_FALLBACK_DURATION_SECONDS = 180
export const YTM_DURATION_LOOKUP_TIMEOUT_MS = 2_500

export interface YoutubeMusicDurationSource {
  lookupSongMetadata: (videoId: string) => Promise<{ duration: number } | null>
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), timeoutMs)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      () => {
        clearTimeout(timer)
        resolve(null)
      }
    )
  })
}

export async function resolveLyricsQueryDuration(
  query: LyricsTrackQuery,
  source: YoutubeMusicDurationSource,
  timeoutMs: number = YTM_DURATION_LOOKUP_TIMEOUT_MS
): Promise<LyricsTrackQuery> {
  if (!query.videoId) return query

  const metadata = await withTimeout(source.lookupSongMetadata(query.videoId), timeoutMs)
  const authoritative = metadata && Number.isFinite(metadata.duration) && metadata.duration > 0
    ? Math.round(metadata.duration)
    : null
  if (authoritative !== null) return { ...query, durationSeconds: authoritative }

  if (query.durationSeconds === YTM_FALLBACK_DURATION_SECONDS) {
    const { durationSeconds: _fallback, ...rest } = query
    return rest
  }
  return query
}
