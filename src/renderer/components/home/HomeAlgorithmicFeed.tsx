import { useCallback, useEffect, useRef, useState } from 'react'
import { usePlayerStore } from '../../stores/playerStore'
import { useStreamingAccountsStore } from '../../stores/streamingAccountsStore'
import type { Track } from '../../types/audio'
import type {
  YouTubeMusicAccountInfo,
  YouTubeMusicFeedChip,
  YouTubeMusicFeedItem,
  YouTubeMusicFeedResponse,
  YouTubeMusicFeedShelf,
  YouTubeMusicFeedSyncSnapshot
} from '../../../types/remoteStream'

type FeedItem = YouTubeMusicFeedItem
type FeedShelf = YouTubeMusicFeedShelf

const DEFAULT_MOOD_CHIPS = [
  'All',
  'Energise',
  'Relax',
  'Feel good',
  'Workout',
  'Focus',
  'Commute',
  'Romance',
  'Party',
  'Sleep'
]

function safeCssBackgroundUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null
  try {
    const parsed = new URL(rawUrl.trim())
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null
    const escaped = parsed.toString().replace(/\\/g, '\\\\').replace(/"/g, '\\"')
    return `url("${escaped}")`
  } catch {
    return null
  }
}

// Mood icon helper
function getMoodIcon(mood: string) {
  const m = mood.toLowerCase()
  if (m.includes('all')) {
    return (
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
      </svg>
    )
  }
  if (m.includes('energ')) {
    return (
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
      </svg>
    )
  }
  if (m.includes('relax') || m.includes('chill')) {
    return (
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z" />
      </svg>
    )
  }
  if (m.includes('feel') || m.includes('happy')) {
    return (
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="10" />
        <path d="M8 14s1.5 2 4 2 4-2 4-2" />
        <line x1="9" y1="9" x2="9.01" y2="9" />
        <line x1="15" y1="9" x2="15.01" y2="9" />
      </svg>
    )
  }
  if (m.includes('work') || m.includes('fit') || m.includes('gym')) {
    return (
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
      </svg>
    )
  }
  if (m.includes('focus') || m.includes('study')) {
    return (
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="10" />
        <circle cx="12" cy="12" r="6" />
        <circle cx="12" cy="12" r="2" />
      </svg>
    )
  }
  if (m.includes('commute') || m.includes('drive')) {
    return (
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="10" />
        <polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76" />
      </svg>
    )
  }
  if (m.includes('roman') || m.includes('love')) {
    return (
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z" />
      </svg>
    )
  }
  if (m.includes('party')) {
    return (
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="10" />
        <circle cx="12" cy="12" r="3" />
      </svg>
    )
  }
  if (m.includes('sleep')) {
    return (
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
      </svg>
    )
  }
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 18V5l12-2v13" />
      <circle cx="6" cy="18" r="3" />
      <circle cx="18" cy="16" r="3" />
    </svg>
  )
}

function getFormatBadge(item: FeedItem): { text: string; className: string } {
  const meta = `${item.title} ${item.album || ''}`.toLowerCase()
  if (meta.includes('atmos') || meta.includes('spatial')) {
    return { text: 'Dolby Atmos', className: 'search-quality-badge-atmos' }
  }
  if (meta.includes('hi-res') || meta.includes('24-bit') || meta.includes('96k') || meta.includes('192k') || meta.includes('master')) {
    return { text: 'Hi-Res 24b', className: 'search-quality-badge-hires' }
  }
  if (meta.includes('lossless') || meta.includes('flac')) {
    return { text: 'Lossless', className: 'search-quality-badge-lossless' }
  }
  return { text: 'Opus 256k', className: 'search-quality-badge-opus' }
}

function getShelfIcon(title: string) {
  const t = title.toLowerCase()
  if (t.includes('quick') || t.includes('pick') || t.includes('again') || t.includes('recent')) {
    return (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="10" />
        <polyline points="12 6 12 12 16 14" />
      </svg>
    )
  }
  if (t.includes('mix') || t.includes('you') || t.includes('supermix')) {
    return (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="10" />
        <circle cx="12" cy="12" r="4" />
        <line x1="21.17" y1="8" x2="12" y2="8" />
        <line x1="3.95" y1="6.06" x2="8.54" y2="14" />
        <line x1="10.88" y1="21.94" x2="15.46" y2="14" />
      </svg>
    )
  }
  if (t.includes('energ') || t.includes('work') || t.includes('fit') || t.includes('power')) {
    return (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
      </svg>
    )
  }
  if (t.includes('focus') || t.includes('study') || t.includes('deep')) {
    return (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="10" />
        <circle cx="12" cy="12" r="6" />
        <circle cx="12" cy="12" r="2" />
      </svg>
    )
  }
  if (t.includes('relax') || t.includes('chill') || t.includes('calm') || t.includes('sleep')) {
    return (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z" />
      </svg>
    )
  }
  if (t.includes('roman') || t.includes('love')) {
    return (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z" />
      </svg>
    )
  }
  if (t.includes('hit') || t.includes('top') || t.includes('chart') || t.includes('popular')) {
    return (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z" />
      </svg>
    )
  }
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 18V5l12-2v13" />
      <circle cx="6" cy="18" r="3" />
      <circle cx="18" cy="16" r="3" />
    </svg>
  )
}

export default function HomeAlgorithmicFeed() {
  const [selectedMood, setSelectedMood] = useState('All')
  const [categories, setCategories] = useState<string[]>(DEFAULT_MOOD_CHIPS)
  const [chips, setChips] = useState<YouTubeMusicFeedChip[]>([])
  const [shelves, setShelves] = useState<FeedShelf[]>([])
  const [listenAgainShelf, setListenAgainShelf] = useState<FeedShelf | null>(null)
  const [playlistShelf, setPlaylistShelf] = useState<FeedShelf | null>(null)
  const [likedShelf, setLikedShelf] = useState<FeedShelf | null>(null)
  const [historyShelf, setHistoryShelf] = useState<FeedShelf | null>(null)
  const [continuation, setContinuation] = useState<string | null>(null)
  const [backgroundUrl, setBackgroundUrl] = useState<string | null>(null)
  const [syncedAt, setSyncedAt] = useState<number | null>(null)
  const [account, setAccount] = useState<YouTubeMusicAccountInfo | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [isLoadingMore, setIsLoadingMore] = useState(false)
  const [isSyncing, setIsSyncing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [playingVideoId, setPlayingVideoId] = useState<string | null>(null)

  const youtubeMusicConnected = useStreamingAccountsStore((s) => s.youtubeMusicConnected)
  const youtubeMusicLastSyncedAt = useStreamingAccountsStore((s) => s.youtubeMusicSyncState.lastSyncedAt)
  const currentTrack = usePlayerStore((s) => s.currentTrack)
  const playbackState = usePlayerStore((s) => s.playbackState)
  const startPlaybackContext = usePlayerStore((s) => s.startPlaybackContext)
  const triggerRadioForCurrentTrack = usePlayerStore((s) => s.triggerRadioForCurrentTrack)
  const enqueueTracks = usePlayerStore((s) => s.enqueueTracks)
  const togglePlay = usePlayerStore((s) => s.togglePlay)

  const feedRequestIdRef = useRef(0)
  const shelfRowRefs = useRef<Map<number, HTMLDivElement>>(new Map())
  const chipsRef = useRef<YouTubeMusicFeedChip[]>([])
  chipsRef.current = chips

  const mergeUniqueCategories = (incoming: string[]) => {
    const seen = new Set<string>()
    const unique: string[] = []
    for (const chip of ['All', ...incoming, ...DEFAULT_MOOD_CHIPS]) {
      const trimmed = chip.trim()
      if (!trimmed) continue
      const canonical = trimmed.toLowerCase() === 'energise' ? 'energize' : trimmed.toLowerCase()
      if (seen.has(canonical)) continue
      seen.add(canonical)
      unique.push(trimmed)
    }
    return unique
  }

  const applySyncSnapshot = useCallback((snapshot: YouTubeMusicFeedSyncSnapshot | null) => {
    if (!snapshot) return
    setAccount(snapshot.account ?? null)
    setSyncedAt(snapshot.syncedAt ?? null)
    if (snapshot.homeFeed) {
      setShelves(Array.isArray(snapshot.homeFeed.shelves) ? snapshot.homeFeed.shelves : [])
      setContinuation(snapshot.homeFeed.continuation ?? null)
      setBackgroundUrl(snapshot.homeFeed.backgroundUrl ?? null)
      if (Array.isArray(snapshot.homeFeed.chips)) {
        setChips(snapshot.homeFeed.chips)
      }
      if (Array.isArray(snapshot.homeFeed.categories) && snapshot.homeFeed.categories.length > 0) {
        setCategories(mergeUniqueCategories(snapshot.homeFeed.categories))
      }
    }
    setListenAgainShelf(snapshot.listenAgain ?? null)
    if (Array.isArray(snapshot.accountPlaylists) && snapshot.accountPlaylists.length > 0) {
      setPlaylistShelf({
        title: snapshot.account?.name ? `${snapshot.account.name}'s Playlists` : 'Your YouTube Playlists',
        strapline: 'Synced from account',
        layout: 'compact',
        items: snapshot.accountPlaylists
      })
    } else {
      setPlaylistShelf(null)
    }
    if (Array.isArray(snapshot.likedSongs) && snapshot.likedSongs.length > 0) {
      setLikedShelf({
        title: 'Liked Songs',
        strapline: 'Synced from YouTube Music',
        layout: 'list',
        items: snapshot.likedSongs.slice(0, 24)
      })
    } else {
      setLikedShelf(null)
    }
    const historySongs = Array.isArray(snapshot.history)
      ? snapshot.history.flatMap((sec) => sec.songs).slice(0, 24)
      : []
    if (historySongs.length > 0) {
      setHistoryShelf({
        title: 'Recently Played on YouTube Music',
        strapline: snapshot.history[0]?.title || 'History',
        layout: 'compact',
        items: historySongs
      })
    } else {
      setHistoryShelf(null)
    }
  }, [])

  const loadFeed = useCallback(async (mood?: string, forceRefresh = false) => {
    const requestId = ++feedRequestIdRef.current
    setIsLoading(true)
    setError(null)
    try {
      const normalizedMood = mood && mood !== 'All' ? mood : undefined
      const matchedChip = normalizedMood
        ? chipsRef.current.find((chip) => chip.title.trim().toLowerCase() === normalizedMood.toLowerCase())
        : undefined
      const params = matchedChip?.endpoint
        ? {
            mood: normalizedMood,
            browseId: matchedChip.endpoint.browseId,
            params: matchedChip.endpoint.params,
            forceRefresh
          }
        : normalizedMood
          ? { mood: normalizedMood, forceRefresh }
          : { forceRefresh }
      const data: YouTubeMusicFeedResponse = await window.electronAPI.getYouTubeMusicFeed(params)
      if (requestId !== feedRequestIdRef.current) return

      if (data && Array.isArray(data.shelves)) {
        setShelves(data.shelves)
        setContinuation(data.continuation ?? null)
        setBackgroundUrl(data.backgroundUrl ?? null)
        if (typeof data.syncedAt === 'number') setSyncedAt(data.syncedAt)
        if (!normalizedMood && Array.isArray(data.chips) && data.chips.length > 0) {
          setChips(data.chips)
        }
        if (Array.isArray(data.categories) && data.categories.length > 0) {
          setCategories(mergeUniqueCategories(data.categories))
        }
      } else {
        setShelves([])
        setContinuation(null)
      }
    } catch (err) {
      if (requestId !== feedRequestIdRef.current) return
      setShelves([])
      setContinuation(null)
      setError(err instanceof Error ? err.message : 'Could not fetch algorithmic recommendations.')
    } finally {
      if (requestId === feedRequestIdRef.current) {
        setIsLoading(false)
      }
    }
  }, [])

  const handleSyncFeed = useCallback(async (force = true) => {
    if (!window.electronAPI?.syncYouTubeMusicFeed) {
      await loadFeed(selectedMood, true)
      return
    }
    setIsSyncing(true)
    setError(null)
    try {
      const snapshot = await window.electronAPI.syncYouTubeMusicFeed({ force })
      applySyncSnapshot(snapshot)
      if (snapshot?.syncState?.overallStatus === 'error') {
        setError(snapshot.syncState.error || 'Could not sync YouTube Music feed.')
      }
      setSelectedMood('All')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not sync YouTube Music feed.')
    } finally {
      setIsSyncing(false)
      setIsLoading(false)
    }
  }, [applySyncSnapshot, loadFeed, selectedMood])

  const handleLoadMore = useCallback(async () => {
    if (!continuation || isLoadingMore) return
    const currentToken = continuation
    const requestId = feedRequestIdRef.current
    setIsLoadingMore(true)
    try {
      const data: YouTubeMusicFeedResponse = await window.electronAPI.getYouTubeMusicFeed({ continuation: currentToken })
      if (requestId !== feedRequestIdRef.current) return
      if (data && Array.isArray(data.shelves) && data.shelves.length > 0) {
        let addedCount = 0
        setShelves((prev) => {
          const seen = new Set(prev.map((s) => s.title.trim().toLowerCase()))
          const additions = data.shelves.filter((s) => !seen.has(s.title.trim().toLowerCase()))
          addedCount = additions.length
          return [...prev, ...additions]
        })
        const nextToken =
          addedCount > 0 && data.continuation && data.continuation !== currentToken
            ? data.continuation
            : null
        setContinuation(nextToken)
      } else {
        setContinuation(null)
      }
    } catch {
      if (requestId === feedRequestIdRef.current) {
        setContinuation(null)
      }
    } finally {
      if (requestId === feedRequestIdRef.current) {
        setIsLoadingMore(false)
      }
    }
  }, [continuation, isLoadingMore])

  useEffect(() => {
    if (!youtubeMusicConnected) {
      setAccount(null)
      setListenAgainShelf(null)
      setPlaylistShelf(null)
      setLikedShelf(null)
      setHistoryShelf(null)
    }
  }, [youtubeMusicConnected])

  useEffect(() => {
    if (!youtubeMusicLastSyncedAt || selectedMood !== 'All') return
    let active = true
    void window.electronAPI.getYouTubeMusicCachedFeed?.()
      .then((cached) => {
        if (active && cached?.homeFeed?.shelves?.length > 0) {
          applySyncSnapshot(cached)
        }
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [applySyncSnapshot, selectedMood, youtubeMusicLastSyncedAt])

  useEffect(() => {
    let active = true
    const boot = async () => {
      if (selectedMood === 'All') {
        try {
          const cached = await window.electronAPI.getYouTubeMusicCachedFeed?.()
          if (active && cached?.homeFeed?.shelves?.length > 0) {
            applySyncSnapshot(cached)
            setIsLoading(false)
            // Background refresh if older than cooldown
            if (!cached.syncedAt || Date.now() - cached.syncedAt > 5 * 60 * 1000) {
              void handleSyncFeed(false)
            }
            return
          }
        } catch {}
        if (active) {
          void handleSyncFeed(false)
          return
        }
      }
      if (active) {
        void loadFeed(selectedMood)
      }
    }
    void boot()
    return () => {
      active = false
    }
  }, [applySyncSnapshot, handleSyncFeed, loadFeed, selectedMood, youtubeMusicConnected])

  useEffect(() => {
    return () => {
      feedRequestIdRef.current++
    }
  }, [])

  const itemToTrack = (item: FeedItem): Track => {
    const badge = getFormatBadge(item)
    const isAtmos = badge.text === 'Dolby Atmos'
    const isHires = badge.text === 'Hi-Res 24b'
    const isLossless = badge.text === 'Lossless'

    return {
      id: `youtube_music://${item.videoId}`,
      path: `youtube_music://${item.videoId}`,
      origin: 'associated-external',
      title: item.title,
      artist: item.artist,
      album: item.album || item.title,
      duration: typeof item.duration === 'number' && Number.isFinite(item.duration) && item.duration > 0 ? item.duration : 180,
      format: isAtmos ? 'atmos' : isHires ? 'hi-res-lossless' : isLossless ? 'flac' : 'opus',
      bitrate: isAtmos ? 768 : 256,
      bitDepth: isHires ? 24 : isAtmos ? 24 : 16,
      channels: isAtmos ? 12 : 2,
      sampleRate: isHires ? 96000 : 48000,
      isAtmosJoc: isAtmos,
      sourceType: 'youtube_music',
      artworkData: item.thumbnailUrl
    }
  }

  const handlePlayItem = async (item: FeedItem, shelf: FeedShelf) => {
    setPlayingVideoId(item.videoId)
    try {
      if (item.itemType === 'playlist' && (item.playlistId || item.browseId)) {
        const pid = (item.playlistId || item.browseId || '').replace(/^VL/, '')
        const playlistSongs = await window.electronAPI.getYouTubeMusicPlaylist(pid)
        if (Array.isArray(playlistSongs) && playlistSongs.length > 0) {
          const tracks = playlistSongs.map((s: any) => itemToTrack({
            videoId: s.videoId,
            title: s.title,
            artist: s.artist,
            album: s.album || item.title,
            duration: s.duration,
            thumbnailUrl: s.thumbnailUrl || item.thumbnailUrl
          }))
          await startPlaybackContext(tracks, 0, { contextLabel: item.title })
        } else {
          setError(`Could not load tracks for playlist "${item.title}".`)
        }
        return
      }
      if (item.itemType === 'album' && item.browseId) {
        const albumSongs = window.electronAPI.getYouTubeMusicAlbum
          ? await window.electronAPI.getYouTubeMusicAlbum(item.browseId)
          : []
        const resolved = Array.isArray(albumSongs) && albumSongs.length > 0
          ? albumSongs
          : await window.electronAPI.searchYouTubeMusic(`${item.title} ${item.artist}`.trim())
        if (Array.isArray(resolved) && resolved.length > 0) {
          const tracks = resolved.map((s: any) => itemToTrack({
            videoId: s.videoId,
            title: s.title,
            artist: s.artist,
            album: s.album || item.title,
            duration: s.duration,
            thumbnailUrl: s.thumbnailUrl || item.thumbnailUrl
          }))
          await startPlaybackContext(tracks, 0, { contextLabel: item.title })
        } else {
          setError(`Could not load tracks for album "${item.title}".`)
        }
        return
      }
      if (item.itemType === 'artist') {
        const artistSongs = await window.electronAPI.searchYouTubeMusic(item.title.trim())
        if (Array.isArray(artistSongs) && artistSongs.length > 0) {
          const tracks = artistSongs.map((s: any) => itemToTrack({
            videoId: s.videoId,
            title: s.title,
            artist: s.artist,
            album: s.album || item.title,
            duration: s.duration,
            thumbnailUrl: s.thumbnailUrl || item.thumbnailUrl
          }))
          await startPlaybackContext(tracks, 0, { contextLabel: item.title })
        } else {
          setError(`Could not load tracks for artist "${item.title}".`)
        }
        return
      }
      const playableItems = shelf.items.filter((it) => it.itemType !== 'playlist' && it.itemType !== 'album' && it.itemType !== 'artist')
      if (playableItems.length === 0) return
      const allTracksInShelf = playableItems.map(itemToTrack)
      const startIndex = playableItems.findIndex((it) => it.videoId === item.videoId)
      await startPlaybackContext(allTracksInShelf, startIndex >= 0 ? startIndex : 0, {
        contextLabel: shelf.title
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start playback.')
    } finally {
      setPlayingVideoId(null)
    }
  }

  const handleTogglePlayItem = async (item: FeedItem, shelf: FeedShelf) => {
    const trackPath = `youtube_music://${item.videoId}`
    if (currentTrack?.path === trackPath) {
      await togglePlay()
      return
    }
    await handlePlayItem(item, shelf)
  }

  const handleStartRadio = async (item: FeedItem) => {
    setPlayingVideoId(item.videoId)
    const track = itemToTrack(item)
    await startPlaybackContext([track], 0, { contextLabel: `${item.title} Radio` })
    await triggerRadioForCurrentTrack(track)
    setPlayingVideoId(null)
  }

  const handleQueueItem = (item: FeedItem) => {
    const track = itemToTrack(item)
    enqueueTracks([track], 'end', { contextLabel: 'Recommended Queue' })
  }

  const scrollShelf = (shelfIdx: number, direction: 'left' | 'right') => {
    const rowEl = shelfRowRefs.current.get(shelfIdx)
    if (!rowEl) return
    const scrollAmount = direction === 'left'
      ? -Math.max(340, Math.floor(rowEl.clientWidth * 0.75))
      : Math.max(340, Math.floor(rowEl.clientWidth * 0.75))
    rowEl.scrollBy({ left: scrollAmount, behavior: 'smooth' })
  }

  const displayedShelves: FeedShelf[] = selectedMood === 'All'
    ? [
        ...(listenAgainShelf ? [listenAgainShelf] : []),
        ...(playlistShelf ? [playlistShelf] : []),
        ...(likedShelf ? [likedShelf] : []),
        ...(historyShelf ? [historyShelf] : []),
        ...shelves
      ]
    : shelves

  const safeBackdropUrl = safeCssBackgroundUrl(backgroundUrl)

  return (
    <section className="home-algorithmic-feed" aria-label="Algorithmic Recommendations & Mixes" style={{ position: 'relative' }}>
      {safeBackdropUrl && (
        <div
          aria-hidden="true"
          style={{
            position: 'absolute',
            inset: '-16px -16px auto -16px',
            height: '220px',
            backgroundImage: `linear-gradient(to bottom, rgba(10, 12, 18, 0.35), rgba(10, 12, 18, 0.92)), ${safeBackdropUrl}`,
            backgroundSize: 'cover',
            backgroundPosition: 'center top',
            borderRadius: '14px',
            pointerEvents: 'none',
            opacity: 0.45,
            zIndex: 0
          }}
        />
      )}

      {/* Feed Header */}
      <div className="home-feed-header" style={{ position: 'relative', zIndex: 1 }}>
        <div className="home-feed-title-group">
          <div className="home-feed-eyebrow">
            <span className="home-feed-pulse-indicator" aria-hidden="true" />
            <span>YouTube Music Feed Sync</span>
            {account && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', marginLeft: '6px', opacity: 0.85, textTransform: 'none', letterSpacing: 0 }}>
                {account.thumbnailUrl && (
                  <img src={account.thumbnailUrl} alt="" style={{ width: 15, height: 15, borderRadius: '50%', objectFit: 'cover' }} />
                )}
                <span>{account.name}</span>
              </span>
            )}
          </div>
          <h2 className="home-feed-heading">Dynamic Mood & Recommendations</h2>
          {syncedAt && (
            <span style={{ fontSize: '11px', opacity: 0.55 }}>
              Synced {new Date(syncedAt).toLocaleTimeString()}
            </span>
          )}
        </div>

        <button
          type="button"
          className="home-feed-refresh-btn"
          onClick={() => void (selectedMood === 'All' ? handleSyncFeed(true) : loadFeed(selectedMood, true))}
          disabled={isLoading || isSyncing}
          title="Sync YouTube Music feed"
          aria-label="Sync YouTube Music feed"
        >
          <svg
            className={(isLoading || isSyncing) ? 'home-feed-spin-icon' : ''}
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          >
            <path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67" />
          </svg>
          <span>{isSyncing ? 'Syncing...' : 'Sync Feed'}</span>
        </button>
      </div>

      {/* Modern Mood & Activity Chips */}
      <div className="home-mood-chips-container" role="tablist" aria-label="Mood and activity categories">
        <div className="home-mood-chips-track">
          {categories.map((mood) => {
            const isActive = selectedMood.toLowerCase() === mood.toLowerCase()
            return (
              <button
                key={mood}
                type="button"
                role="tab"
                aria-selected={isActive}
                className={`home-mood-chip ${isActive ? 'is-active' : ''}`}
                onClick={() => {
                  if (selectedMood !== mood) {
                    setSelectedMood(mood)
                  }
                }}
              >
                <span className="home-mood-chip-icon" aria-hidden="true">
                  {getMoodIcon(mood)}
                </span>
                <span className="home-mood-chip-label">{mood}</span>
              </button>
            )
          })}
        </div>
      </div>

      {/* Shimmer Skeletons for Loading State */}
      {isLoading && shelves.length === 0 && (
        <div className="home-feed-skeletons" aria-label="Loading recommendations" aria-busy="true">
          {[1, 2].map((shelfIdx) => (
            <div key={`skeleton-shelf-${shelfIdx}`} className="home-skeleton-shelf">
              <div className="home-skeleton-shelf-header">
                <div className="home-skeleton-title home-skeleton-shimmer" />
                <div className="home-skeleton-action home-skeleton-shimmer" />
              </div>
              <div className="home-skeleton-card-row">
                {[1, 2, 3, 4, 5, 6].map((cardIdx) => (
                  <div key={`skeleton-card-${shelfIdx}-${cardIdx}`} className="home-skeleton-card">
                    <div className="home-skeleton-thumb home-skeleton-shimmer" />
                    <div className="home-skeleton-line-1 home-skeleton-shimmer" />
                    <div className="home-skeleton-line-2 home-skeleton-shimmer" />
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Error state */}
      {error && displayedShelves.length === 0 && (
        <div className="home-feed-error" role="alert">
          <div className="home-feed-error-icon">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="12" cy="12" r="10" />
              <line x1="12" y1="8" x2="12" y2="12" />
              <line x1="12" y1="16" x2="12.01" y2="16" />
            </svg>
          </div>
          <div className="home-feed-error-info">
            <span className="home-feed-error-text">{error}</span>
            <button type="button" className="settings-btn settings-btn-primary" onClick={() => void loadFeed(selectedMood)}>
              Retry Connection
            </button>
          </div>
        </div>
      )}

      {error && displayedShelves.length > 0 && (
        <div className="home-feed-error" role="alert" style={{ position: 'relative', zIndex: 1, marginBottom: '12px' }}>
          <div className="home-feed-error-info" style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
            <span className="home-feed-error-text">{error}</span>
            <button type="button" className="settings-btn" onClick={() => setError(null)}>
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Shelves Carousel Racks */}
      {displayedShelves.length > 0 && (
        <div className="home-feed-shelves" style={{ position: 'relative', zIndex: 1 }}>
          {displayedShelves.map((shelf, shelfIdx) => (
            <div key={`${shelf.title}-${shelfIdx}`} className="home-feed-shelf">
              <div className="home-feed-shelf-header">
                <div className="home-feed-shelf-title-wrap">
                  <div className="home-feed-shelf-title-row">
                    <span className="home-feed-shelf-glyph" aria-hidden="true">
                      {getShelfIcon(shelf.title)}
                    </span>
                    <h3 className="home-feed-shelf-title">{shelf.title}</h3>
                  </div>
                  {shelf.strapline && <p className="home-feed-shelf-strapline">{shelf.strapline}</p>}
                </div>

                <div className="home-feed-shelf-header-actions">
                  <button
                    type="button"
                    className="home-feed-shelf-play-all"
                    onClick={() => {
                      if (shelf.items.length > 0) {
                        void handlePlayItem(shelf.items[0], shelf)
                      }
                    }}
                    title={`Play all tracks in ${shelf.title}`}
                  >
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor">
                      <polygon points="5 3 19 12 5 21 5 3" />
                    </svg>
                    <span>Play Mix</span>
                  </button>

                  <div className="home-feed-shelf-nav">
                    <button
                      type="button"
                      className="home-feed-shelf-nav-btn"
                      onClick={() => scrollShelf(shelfIdx, 'left')}
                      aria-label="Scroll rack left"
                      title="Scroll left"
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <polyline points="15 18 9 12 15 6" />
                      </svg>
                    </button>
                    <button
                      type="button"
                      className="home-feed-shelf-nav-btn"
                      onClick={() => scrollShelf(shelfIdx, 'right')}
                      aria-label="Scroll rack right"
                      title="Scroll right"
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <polyline points="9 18 15 12 9 6" />
                      </svg>
                    </button>
                  </div>
                </div>
              </div>

              <div
                ref={(el) => {
                  if (el) shelfRowRefs.current.set(shelfIdx, el)
                  else shelfRowRefs.current.delete(shelfIdx)
                }}
                className="home-feed-shelf-row"
                tabIndex={0}
                role="region"
                aria-label={shelf.title}
              >
                {shelf.items.map((item) => {
                  const isCurrent = currentTrack?.path === `youtube_music://${item.videoId}`
                  const isPlaying = isCurrent && playbackState === 'playing'
                  const isPending = playingVideoId === item.videoId
                  const badge = getFormatBadge(item)

                  return (
                    <article
                      key={item.videoId}
                      className={`home-feed-card ${isCurrent ? 'is-now-playing' : ''}`}
                      onClick={() => void handlePlayItem(item, shelf)}
                    >
                      <div className="home-feed-card-thumb-wrap">
                        {item.thumbnailUrl ? (
                          <img
                            src={item.thumbnailUrl}
                            alt=""
                            className="home-feed-card-thumb"
                            loading="lazy"
                            decoding="async"
                          />
                        ) : (
                          <div className="home-feed-card-placeholder">
                            <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor">
                              <path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z" />
                            </svg>
                          </div>
                        )}

                        {/* Audiophile Format Badge */}
                        <span className={`home-feed-card-badge ${badge.className}`} title={`${badge.text} streaming`}>
                          {badge.text}
                        </span>

                        {/* Now playing indicator */}
                        {isCurrent && (
                          <div className="home-feed-card-now-playing-badge" aria-label="Now playing">
                            {isPlaying ? (
                              <div className="home-feed-bars">
                                <span className="home-feed-bar" />
                                <span className="home-feed-bar" />
                                <span className="home-feed-bar" />
                              </div>
                            ) : (
                              <span className="home-feed-paused-dot" />
                            )}
                          </div>
                        )}

                        {/* Floating play button overlay */}
                        <div className="home-feed-card-hover-actions">
                          <button
                            type="button"
                            className="home-feed-play-btn"
                            title={isPlaying ? 'Pause' : 'Play'}
                            onClick={(e) => {
                              e.stopPropagation()
                              void handleTogglePlayItem(item, shelf)
                            }}
                            disabled={isPending}
                          >
                            {isPending ? (
                              <span className="home-feed-button-spinner" />
                            ) : isPlaying ? (
                              <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
                                <rect x="6" y="4" width="4" height="16" />
                                <rect x="14" y="4" width="4" height="16" />
                              </svg>
                            ) : (
                              <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
                                <polygon points="5 3 19 12 5 21 5 3" />
                              </svg>
                            )}
                          </button>
                        </div>
                      </div>

                      <div className="home-feed-card-info">
                        <h4 className="home-feed-card-title" title={item.title}>
                          {item.title}
                        </h4>
                        <p className="home-feed-card-artist" title={item.artist}>
                          {item.artist}
                        </p>
                      </div>

                      <div className="home-feed-card-footer" onClick={(e) => e.stopPropagation()}>
                        {item.itemType !== 'playlist' && item.itemType !== 'album' && item.itemType !== 'artist' ? (
                          <>
                            <button
                              type="button"
                              className="home-feed-mini-action"
                              onClick={() => void handleStartRadio(item)}
                              title="Start infinite radio based on this track"
                            >
                              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                <circle cx="12" cy="12" r="2" />
                                <path d="M16.24 7.76a6 6 0 0 1 0 8.49m-8.48-.01a6 6 0 0 1 0-8.49m11.31-2.82a10 10 0 0 1 0 14.14m-14.14 0a10 10 0 0 1 0-14.14" />
                              </svg>
                              <span>Radio</span>
                            </button>
                            <button
                              type="button"
                              className="home-feed-mini-action"
                              onClick={() => handleQueueItem(item)}
                              title="Add to queue"
                            >
                              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                <line x1="12" y1="5" x2="12" y2="19" />
                                <line x1="5" y1="12" x2="19" y2="12" />
                              </svg>
                              <span>Queue</span>
                            </button>
                          </>
                        ) : (
                          <span style={{ fontSize: '10px', opacity: 0.6, textTransform: 'capitalize' }}>
                            {item.itemType}
                          </span>
                        )}
                      </div>
                    </article>
                  )
                })}
              </div>
            </div>
          ))}
          {continuation && (
            <div style={{ display: 'flex', justifyContent: 'center', marginTop: '12px' }}>
              <button
                type="button"
                className="home-feed-refresh-btn"
                onClick={() => void handleLoadMore()}
                disabled={isLoadingMore}
              >
                {isLoadingMore ? 'Loading more...' : 'Load More Recommendations'}
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
