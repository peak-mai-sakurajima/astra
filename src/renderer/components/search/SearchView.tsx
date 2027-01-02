import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLibraryStore } from '../../stores/libraryStore'
import { usePlayerStore, setCachedAppleMusicMetadata } from '../../stores/playerStore'
import { useUIStore } from '../../stores/uiStore'
import type { Track } from '../../types/audio'
import SearchEmptyState from './SearchEmptyState'
import AlbumArtwork from '../library/AlbumArtwork'

type SearchScope = 'online' | 'local'
type OnlineProvider = 'all' | 'youtube' | 'apple'
type ResultCategory = 'all' | 'tracks' | 'albums' | 'artists'

interface OnlineTrackItem {
  id: string
  title: string
  artist: string
  album?: string
  duration: number
  thumbnailUrl: string
  source: 'youtube_music' | 'apple_music'
  qualityBadge: string
  audioTraits?: string[]
}

interface OnlineAlbumItem {
  id: string
  title: string
  artist: string
  year?: number | null
  trackCount?: number
  thumbnailUrl: string
  source: 'youtube_music' | 'apple_music'
  qualityBadge?: string
}

interface OnlineArtistItem {
  id: string
  name: string
  thumbnailUrl: string
  source: 'youtube_music' | 'apple_music'
}

function formatDuration(seconds: number): string {
  if (!seconds || isNaN(seconds) || seconds <= 0) return '0:00'
  const m = Math.floor(seconds / 60)
  const s = Math.floor(seconds % 60)
  return `${m}:${s < 10 ? '0' : ''}${s}`
}

const SEARCH_SUGGESTIONS = [
  'Pink Floyd',
  'Hans Zimmer',
  'Daft Punk',
  'Miles Davis',
  'Radiohead',
  'slowed + reverb',
  'mashup'
]

export default function SearchView() {
  const [query, setQuery] = useState('')
  const [searchScope, setSearchScope] = useState<SearchScope>('online')
  const [provider, setProvider] = useState<OnlineProvider>('all')
  const [category, setCategory] = useState<ResultCategory>('all')
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [playingItemId, setPlayingItemId] = useState<string | null>(null)

  const [onlineTracks, setOnlineTracks] = useState<OnlineTrackItem[]>([])
  const [onlineAlbums, setOnlineAlbums] = useState<OnlineAlbumItem[]>([])
  const [onlineArtists, setOnlineArtists] = useState<OnlineArtistItem[]>([])

  const currentTrack = usePlayerStore((s) => s.currentTrack)
  const playbackState = usePlayerStore((s) => s.playbackState)
  const startPlaybackContext = usePlayerStore((s) => s.startPlaybackContext)
  const startPlaybackContextByPaths = usePlayerStore((s) => s.startPlaybackContextByPaths)
  const enqueueTracks = usePlayerStore((s) => s.enqueueTracks)
  const triggerRadioForCurrentTrack = usePlayerStore((s) => s.triggerRadioForCurrentTrack)
  const togglePlay = usePlayerStore((s) => s.togglePlay)

  // Local library store
  const trackByPath = useLibraryStore((s) => s.trackByPath)
  const localAlbums = useLibraryStore((s) => s.albums)
  const localArtists = useLibraryStore((s) => s.artists)
  const selectAlbum = useLibraryStore((s) => s.selectAlbum)
  const selectArtist = useLibraryStore((s) => s.selectArtist)
  const setActiveView = useUIStore((s) => s.setActiveView)
  const consumePendingOnlineSearchQuery = useUIStore((s) => s.consumePendingOnlineSearchQuery)

  const localTracks = useMemo(() => Array.from(trackByPath.values()), [trackByPath])

  useEffect(() => {
    const pending = consumePendingOnlineSearchQuery()
    if (pending) {
      setQuery(pending)
      setSearchScope('online')
    }
  }, [consumePendingOnlineSearchQuery])

  const searchDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const searchRequestIdRef = useRef(0)

  const executeOnlineSearch = useCallback(async (searchQuery: string, currentProvider: OnlineProvider) => {
    const trimmed = searchQuery.trim()
    const requestId = ++searchRequestIdRef.current
    if (!trimmed) {
      setOnlineTracks([])
      setOnlineAlbums([])
      setOnlineArtists([])
      setIsLoading(false)
      return
    }

    setIsLoading(true)
    setError(null)

    try {
      const promises: Promise<any>[] = []

      const includeYtm = currentProvider === 'all' || currentProvider === 'youtube'
      const includeAm = currentProvider === 'all' || currentProvider === 'apple'

      if (includeYtm) {
        promises.push(
          window.electronAPI.searchYouTubeMusicCatalog(trimmed).catch(() => ({
            songs: [],
            albums: [],
            artists: []
          }))
        )
      } else {
        promises.push(Promise.resolve({ songs: [], albums: [], artists: [] }))
      }

      if (includeAm) {
        promises.push(
          window.electronAPI.searchAppleMusic(trimmed).catch(() => ({
            songs: [],
            albums: [],
            artists: []
          }))
        )
      } else {
        promises.push(Promise.resolve({ songs: [], albums: [], artists: [] }))
      }

      const [ytmResult, amResult] = await Promise.all(promises)
      if (requestId !== searchRequestIdRef.current) return

      const mergedTracks: OnlineTrackItem[] = []
      const mergedAlbums: OnlineAlbumItem[] = []
      const mergedArtists: OnlineArtistItem[] = []
      const seenTrackKeys = new Set<string>()

      // YouTube Music tracks (official songs, videos, fan edits, mashups, covers)
      if (Array.isArray(ytmResult?.songs)) {
        for (const s of ytmResult.songs) {
          const trackId = s.videoId
          if (!trackId || seenTrackKeys.has(`youtube_music:${trackId}`)) continue
          seenTrackKeys.add(`youtube_music:${trackId}`)
          mergedTracks.push({
            id: trackId,
            title: s.title,
            artist: s.artist,
            album: s.album,
            duration: s.duration || 180,
            thumbnailUrl: s.thumbnailUrl,
            source: 'youtube_music',
            qualityBadge: s.qualityBadge || 'Opus 256kbps'
          })
        }
      }

      // Apple Music tracks
      if (Array.isArray(amResult?.songs)) {
        for (const s of amResult.songs) {
          const trackId = s.songId
          if (!trackId || seenTrackKeys.has(`apple_music:${trackId}`)) continue
          seenTrackKeys.add(`apple_music:${trackId}`)
          mergedTracks.push({
            id: trackId,
            title: s.title,
            artist: s.artist,
            album: s.album,
            duration: s.duration || 180,
            thumbnailUrl: s.thumbnailUrl,
            source: 'apple_music',
            qualityBadge: s.qualityBadge || 'Lossless',
            audioTraits: s.audioTraits
          })
        }
      }

      // YouTube Music albums
      if (Array.isArray(ytmResult?.albums)) {
        for (const a of ytmResult.albums) {
          mergedAlbums.push({
            id: a.albumId,
            title: a.title,
            artist: a.artist,
            year: a.year,
            thumbnailUrl: a.thumbnailUrl,
            source: 'youtube_music',
            qualityBadge: 'Opus 256kbps'
          })
        }
      }

      // Apple Music albums
      if (Array.isArray(amResult?.albums)) {
        for (const a of amResult.albums) {
          mergedAlbums.push({
            id: a.albumId,
            title: a.title,
            artist: a.artist,
            year: a.year,
            trackCount: a.trackCount,
            thumbnailUrl: a.thumbnailUrl,
            source: 'apple_music',
            qualityBadge: a.qualityBadge || 'Lossless'
          })
        }
      }

      // Artists
      if (Array.isArray(ytmResult?.artists)) {
        for (const ar of ytmResult.artists) {
          mergedArtists.push({
            id: ar.artistId,
            name: ar.name,
            thumbnailUrl: ar.thumbnailUrl,
            source: 'youtube_music'
          })
        }
      }
      if (Array.isArray(amResult?.artists)) {
        for (const ar of amResult.artists) {
          mergedArtists.push({
            id: ar.artistId,
            name: ar.name,
            thumbnailUrl: ar.thumbnailUrl,
            source: 'apple_music'
          })
        }
      }

      setOnlineTracks(mergedTracks)
      setOnlineAlbums(mergedAlbums)
      setOnlineArtists(mergedArtists)
    } catch (err) {
      if (requestId !== searchRequestIdRef.current) return
      setError(err instanceof Error ? err.message : 'Search request failed.')
    } finally {
      if (requestId === searchRequestIdRef.current) {
        setIsLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    if (searchScope !== 'online') return
    if (searchDebounceTimerRef.current) {
      clearTimeout(searchDebounceTimerRef.current)
    }
    searchDebounceTimerRef.current = setTimeout(() => {
      void executeOnlineSearch(query, provider)
    }, 350)
    return () => {
      if (searchDebounceTimerRef.current) {
        clearTimeout(searchDebounceTimerRef.current)
      }
    }
  }, [executeOnlineSearch, provider, query, searchScope])

  useEffect(() => {
    return () => {
      searchRequestIdRef.current++
    }
  }, [])

  const filteredLocalTracks = useMemo<any[]>(() => {
    if (searchScope !== 'local' || !query.trim()) return []
    const q = query.toLowerCase()
    return localTracks.filter(
      (t: any) =>
        (t.title && t.title.toLowerCase().includes(q)) ||
        (t.artist && t.artist.toLowerCase().includes(q)) ||
        (t.album && t.album.toLowerCase().includes(q))
    )
  }, [localTracks, query, searchScope])

  const filteredLocalAlbums = useMemo<any[]>(() => {
    if (searchScope !== 'local' || !query.trim()) return []
    const q = query.toLowerCase()
    return localAlbums.filter(
      (a: any) =>
        (a.album && a.album.toLowerCase().includes(q)) ||
        (a.artist && a.artist.toLowerCase().includes(q))
    )
  }, [localAlbums, query, searchScope])

  const filteredLocalArtists = useMemo<any[]>(() => {
    if (searchScope !== 'local' || !query.trim()) return []
    const q = query.toLowerCase()
    return localArtists.filter((ar: any) => ar.artist && ar.artist.toLowerCase().includes(q))
  }, [localArtists, query, searchScope])

  const onlineTrackToPlayerTrack = (item: OnlineTrackItem): Track => {
    const isYtm = item.source === 'youtube_music'
    const isAtmos = item.qualityBadge.includes('Atmos')
    const isHires = item.qualityBadge.includes('Hi-Res')
    const isLossless = item.qualityBadge.includes('Lossless')
    const trackPath = isYtm ? `youtube_music://${item.id}` : `apple_music://${item.id}`

    if (!isYtm) {
      setCachedAppleMusicMetadata(trackPath, {
        title: item.title,
        artist: item.artist,
        album: item.album || item.title,
        duration: item.duration,
        thumbnailUrl: item.thumbnailUrl,
        audioTraits: item.audioTraits,
        format: isAtmos ? 'ec-3' : isHires ? 'alac' : isLossless ? 'alac' : 'aac',
        bitDepth: isHires ? 24 : isAtmos ? 24 : 16,
        sampleRate: isHires ? 192000 : 48000,
        channels: isAtmos ? 12 : 2
      })
    }

    return {
      id: trackPath,
      path: trackPath,
      origin: 'associated-external',
      title: item.title,
      artist: item.artist,
      album: item.album || item.title,
      duration: item.duration || 180,
      format: isYtm ? 'opus' : isAtmos ? 'atmos' : isHires ? 'hi-res-lossless' : isLossless ? 'alac' : 'aac',
      bitrate: isYtm ? 256 : isAtmos ? 768 : 256,
      bitDepth: isHires ? 24 : isAtmos ? 24 : 16,
      sampleRate: isHires ? 192000 : isAtmos ? 48000 : isYtm ? 48000 : 44100,
      channels: isAtmos ? 12 : 2,
      isAtmosJoc: isAtmos,
      sourceType: item.source,
      artworkData: item.thumbnailUrl,
      audioTraits: item.audioTraits
    }
  }

  const handlePlayOnlineTrack = async (item: OnlineTrackItem) => {
    setPlayingItemId(item.id)
    const allTracks = onlineTracks.map(onlineTrackToPlayerTrack)
    const startIndex = onlineTracks.findIndex((t) => t.id === item.id)
    await startPlaybackContext(allTracks, startIndex >= 0 ? startIndex : 0, {
      contextLabel: `Online Search: ${query.trim() || item.artist}`
    })
    setPlayingItemId(null)
  }

  const handleTogglePlayOnlineTrack = async (item: OnlineTrackItem) => {
    const trackPath = item.source === 'youtube_music' ? `youtube_music://${item.id}` : `apple_music://${item.id}`
    if (currentTrack?.path === trackPath) {
      await togglePlay()
      return
    }
    await handlePlayOnlineTrack(item)
  }

  const handlePlayOnlineAlbum = async (album: OnlineAlbumItem) => {
    if (album.source === 'youtube_music' && album.id) {
      try {
        setIsLoading(true)
        const songs = await window.electronAPI.getYouTubeMusicPlaylist(album.id)
        if (Array.isArray(songs) && songs.length > 0) {
          const playerTracks: Track[] = songs.map((s) => ({
            id: `youtube_music://${s.videoId}`,
            path: `youtube_music://${s.videoId}`,
            origin: 'associated-external' as const,
            title: s.title || 'Unknown Title',
            artist: s.artist || album.artist,
            album: s.album || album.title,
            duration: s.duration || 180,
            format: 'opus',
            bitrate: 256,
            bitDepth: 16,
            sampleRate: 48000,
            channels: 2,
            sourceType: 'youtube_music' as const,
            artworkData: s.thumbnailUrl || album.thumbnailUrl
          }))
          await startPlaybackContext(playerTracks, 0, { contextLabel: album.title })
          return
        }
      } catch {} finally {
        setIsLoading(false)
      }
    }
    setQuery(album.title)
    setCategory('tracks')
  }

  const handleSelectOnlineArtist = (artist: OnlineArtistItem) => {
    setQuery(artist.name)
    setCategory('all')
  }

  const handleStartOnlineRadio = async (item: OnlineTrackItem) => {
    setPlayingItemId(item.id)
    const track = onlineTrackToPlayerTrack(item)
    await startPlaybackContext([track], 0, { contextLabel: `${item.title} Radio` })
    await triggerRadioForCurrentTrack(track)
    setPlayingItemId(null)
  }

  const handleQueueOnlineTrack = (item: OnlineTrackItem) => {
    const track = onlineTrackToPlayerTrack(item)
    enqueueTracks([track], 'end', { contextLabel: 'Online Search Queue' })
  }

  const getBadgeClass = (badge: string) => {
    if (badge.includes('Atmos')) return 'search-quality-badge-atmos'
    if (badge.includes('Hi-Res')) return 'search-quality-badge-hires'
    if (badge.includes('Lossless')) return 'search-quality-badge-lossless'
    if (badge.includes('Opus')) return 'search-quality-badge-opus'
    return 'search-quality-badge-standard'
  }

  const totalOnlineCount = onlineTracks.length + onlineAlbums.length + onlineArtists.length
  const totalLocalCount = filteredLocalTracks.length + filteredLocalAlbums.length + filteredLocalArtists.length

  return (
    <div className="search-view app-view-container" data-controller-scroll>
      {/* Top Search Header */}
      <div className="search-view-header">
        <div className="search-input-wrapper">
          <span className="search-input-icon" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="11" cy="11" r="7" />
              <line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
          </span>
          <input
            type="text"
            className="search-main-input"
            placeholder={
              searchScope === 'online'
                ? 'Search worldwide catalog, fan edits, mashups, covers, song X song...'
                : 'Search local music library...'
            }
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && query) {
                setQuery('')
              }
            }}
            autoFocus
          />
          {query.length > 0 && (
            <button
              type="button"
              className="search-clear-action"
              onClick={() => setQuery('')}
              aria-label="Clear search query"
              title="Clear search (Esc)"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          )}
        </div>

        {/* Search Target Scope Switcher */}
        <div className="search-scope-bar">
          <div className="search-scope-tabs" role="tablist" aria-label="Search target scope">
            <button
              type="button"
              role="tab"
              aria-selected={searchScope === 'online'}
              className={`search-scope-tab ${searchScope === 'online' ? 'active' : ''}`}
              onClick={() => setSearchScope('online')}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="12" r="10" />
                <line x1="2" y1="12" x2="22" y2="12" />
                <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
              </svg>
              <span>Worldwide Online</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={searchScope === 'local'}
              className={`search-scope-tab ${searchScope === 'local' ? 'active' : ''}`}
              onClick={() => setSearchScope('local')}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20" />
              </svg>
              <span>Local Library</span>
            </button>
          </div>

          {/* Segmented Provider Pill Toggle */}
          {searchScope === 'online' && (
            <div className="search-provider-segmented-track" role="radiogroup" aria-label="Provider selection">
              <button
                type="button"
                role="radio"
                aria-checked={provider === 'all'}
                className={`search-provider-pill ${provider === 'all' ? 'active' : ''}`}
                onClick={() => setProvider('all')}
              >
                All Online
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={provider === 'youtube'}
                className={`search-provider-pill ${provider === 'youtube' ? 'active' : ''}`}
                onClick={() => setProvider('youtube')}
              >
                YouTube Music
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={provider === 'apple'}
                className={`search-provider-pill ${provider === 'apple' ? 'active' : ''}`}
                onClick={() => setProvider('apple')}
              >
                Apple Music
              </button>
            </div>
          )}

          {/* Result Type Filters */}
          <div className="search-filter-pills" role="tablist" aria-label="Filter results by category">
            <button
              type="button"
              role="tab"
              aria-selected={category === 'all'}
              className={`search-pill ${category === 'all' ? 'active' : ''}`}
              onClick={() => setCategory('all')}
            >
              All
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={category === 'tracks'}
              className={`search-pill ${category === 'tracks' ? 'active' : ''}`}
              onClick={() => setCategory('tracks')}
            >
              Tracks {searchScope === 'online' ? (onlineTracks.length > 0 ? `(${onlineTracks.length})` : '') : (filteredLocalTracks.length > 0 ? `(${filteredLocalTracks.length})` : '')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={category === 'albums'}
              className={`search-pill ${category === 'albums' ? 'active' : ''}`}
              onClick={() => setCategory('albums')}
            >
              Albums {searchScope === 'online' ? (onlineAlbums.length > 0 ? `(${onlineAlbums.length})` : '') : (filteredLocalAlbums.length > 0 ? `(${filteredLocalAlbums.length})` : '')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={category === 'artists'}
              className={`search-pill ${category === 'artists' ? 'active' : ''}`}
              onClick={() => setCategory('artists')}
            >
              Artists {searchScope === 'online' ? (onlineArtists.length > 0 ? `(${onlineArtists.length})` : '') : (filteredLocalArtists.length > 0 ? `(${filteredLocalArtists.length})` : '')}
            </button>
          </div>
        </div>
      </div>

      {/* Results Viewport */}
      <div className="search-results-content">
        {/* Shimmer Skeletons for Loading State */}
        {isLoading && (
          <div className="search-loading-skeletons" aria-label="Searching catalog" aria-busy="true">
            <div className="search-skeleton-section">
              <div className="search-skeleton-heading home-skeleton-shimmer" />
              <div className="search-skeleton-tracklist">
                {[1, 2, 3, 4, 5].map((i) => (
                  <div key={`search-skel-track-${i}`} className="search-skeleton-track-row">
                    <div className="search-skel-index home-skeleton-shimmer" />
                    <div className="search-skel-thumb home-skeleton-shimmer" />
                    <div className="search-skel-info">
                      <div className="search-skel-title home-skeleton-shimmer" />
                      <div className="search-skel-sub home-skeleton-shimmer" />
                    </div>
                    <div className="search-skel-badge home-skeleton-shimmer" />
                    <div className="search-skel-source home-skeleton-shimmer" />
                    <div className="search-skel-duration home-skeleton-shimmer" />
                  </div>
                ))}
              </div>
            </div>
            <div className="search-skeleton-section">
              <div className="search-skeleton-heading home-skeleton-shimmer" />
              <div className="search-skeleton-grid">
                {[1, 2, 3, 4].map((i) => (
                  <div key={`search-skel-card-${i}`} className="search-skeleton-card">
                    <div className="search-skel-card-thumb home-skeleton-shimmer" />
                    <div className="search-skel-card-title home-skeleton-shimmer" />
                    <div className="search-skel-card-sub home-skeleton-shimmer" />
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {error && (
          <div className="search-error-state" role="alert">
            <div className="search-error-icon">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="12" r="10" />
                <line x1="12" y1="8" x2="12" y2="12" />
                <line x1="12" y1="16" x2="12.01" y2="16" />
              </svg>
            </div>
            <span>{error}</span>
          </div>
        )}

        {/* Empty Search Result State */}
        {!isLoading && query.trim() && searchScope === 'online' && totalOnlineCount === 0 && (
          <SearchEmptyState
            subject="online music"
            query={query}
            fields="YouTube Music and Apple Music worldwide catalogs"
            onClear={() => setQuery('')}
          />
        )}

        {!isLoading && query.trim() && searchScope === 'local' && totalLocalCount === 0 && (
          <SearchEmptyState
            subject="local library tracks"
            query={query}
            fields="indexed local library folders"
            onClear={() => setQuery('')}
          />
        )}

        {/* Initial Prompt State */}
        {!isLoading && !query.trim() && (
          <div className="search-initial-hint">
            <div className="search-initial-icon-wrap">
              <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                <circle cx="12" cy="12" r="10" />
                <polygon points="10 8 16 12 10 16 10 8" />
              </svg>
            </div>
            <h3 className="search-initial-title">Worldwide Audiophile Search</h3>
            <p className="search-initial-copy">
              Explore 100+ million tracks with Opus, Lossless ALAC, Hi-Res 192kHz, and Dolby Atmos audio streams.
            </p>
            <div className="search-suggestion-pills">
              <span className="search-suggestion-label">Try searching:</span>
              {SEARCH_SUGGESTIONS.map((sug) => (
                <button
                  key={sug}
                  type="button"
                  className="search-suggestion-chip"
                  onClick={() => setQuery(sug)}
                >
                  {sug}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* ONLINE RESULTS */}
        {searchScope === 'online' && !isLoading && (
          <div className="search-results-container">
            {/* Tracks Section */}
            {(category === 'all' || category === 'tracks') && onlineTracks.length > 0 && (
              <section className="search-section" aria-label="Online Tracks">
                <div className="search-section-header">
                  <h3 className="search-section-title">Tracks</h3>
                  <span className="search-section-count">{onlineTracks.length} found</span>
                </div>

                <div className="search-track-list" role="table" aria-label="Track search results">
                  <div className="search-track-table-header" role="row">
                    <div className="search-track-col-index" role="columnheader">#</div>
                    <div className="search-track-col-thumb" role="columnheader" />
                    <div className="search-track-col-meta" role="columnheader">Title & Artist</div>
                    <div className="search-track-col-badge" role="columnheader">Quality</div>
                    <div className="search-track-col-source" role="columnheader">Source</div>
                    <div className="search-track-col-duration" role="columnheader">Time</div>
                    <div className="search-track-col-actions" role="columnheader" />
                  </div>

                  {onlineTracks.map((item, index) => {
                    const trackPath = item.source === 'youtube_music' ? `youtube_music://${item.id}` : `apple_music://${item.id}`
                    const isNowPlaying = currentTrack?.path === trackPath
                    const isPlaying = isNowPlaying && playbackState === 'playing'
                    const isPending = playingItemId === item.id

                    return (
                      <div
                        key={`${item.source}-${item.id}`}
                        className={`search-track-row ${isNowPlaying ? 'is-active' : ''}`}
                        role="row"
                        onClick={() => void handlePlayOnlineTrack(item)}
                      >
                        {/* Index / Play action */}
                        <div className="search-track-col-index" role="cell">
                          {isPending ? (
                            <span className="search-track-mini-spinner" />
                          ) : isPlaying ? (
                            <div className="search-track-equalizer" aria-label="Playing">
                              <span className="search-eq-bar" />
                              <span className="search-eq-bar" />
                              <span className="search-eq-bar" />
                            </div>
                          ) : (
                            <span className="search-track-index-num">{index + 1}</span>
                          )}
                          <button
                            type="button"
                            className="search-track-hover-play-btn"
                            aria-label={isPlaying ? 'Pause' : 'Play track'}
                            onClick={(e) => {
                              e.stopPropagation()
                              void handleTogglePlayOnlineTrack(item)
                            }}
                          >
                            {isPlaying ? (
                              <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
                                <rect x="6" y="4" width="4" height="16" />
                                <rect x="14" y="4" width="4" height="16" />
                              </svg>
                            ) : (
                              <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
                                <polygon points="5 3 19 12 5 21 5 3" />
                              </svg>
                            )}
                          </button>
                        </div>

                        {/* Cover Thumbnail */}
                        <div className="search-track-col-thumb" role="cell">
                          {item.thumbnailUrl ? (
                            <img
                              src={item.thumbnailUrl}
                              alt=""
                              className="search-track-thumb-img"
                              loading="lazy"
                              decoding="async"
                            />
                          ) : (
                            <div className="search-track-thumb-placeholder">
                              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                                <path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z" />
                              </svg>
                            </div>
                          )}
                        </div>

                        {/* Title and Artist Info */}
                        <div className="search-track-col-meta" role="cell">
                          <span className={`search-track-title ${isNowPlaying ? 'is-playing' : ''}`} title={item.title}>
                            {item.title}
                          </span>
                          <span className="search-track-subline" title={`${item.artist}${item.album ? ` · ${item.album}` : ''}`}>
                            <span className="search-track-artist-name">{item.artist}</span>
                            {item.album && (
                              <>
                                <span className="search-track-bullet">·</span>
                                <span className="search-track-album-name">{item.album}</span>
                              </>
                            )}
                          </span>
                        </div>

                        {/* Format Quality Badge */}
                        <div className="search-track-col-badge" role="cell">
                          <span className={`search-quality-badge ${getBadgeClass(item.qualityBadge)}`}>
                            {item.qualityBadge}
                          </span>
                        </div>

                        {/* Source Tag */}
                        <div className="search-track-col-source" role="cell">
                          <span className={`search-source-tag ${item.source === 'youtube_music' ? 'source-yt' : 'source-apple'}`}>
                            {item.source === 'youtube_music' ? 'YouTube' : 'Apple Music'}
                          </span>
                        </div>

                        {/* Duration */}
                        <div className="search-track-col-duration" role="cell">
                          {formatDuration(item.duration)}
                        </div>

                        {/* Quick Actions */}
                        <div className="search-track-col-actions" role="cell" onClick={(e) => e.stopPropagation()}>
                          {item.source === 'apple_music' && (
                            <button
                              type="button"
                              className="search-row-action-btn"
                              onClick={() => {
                                void window.electronAPI.sidra?.openTrack(item.id).catch(() => {})
                              }}
                              title="Open track in Apple Music Web Player (Sidra)"
                              aria-label="Open in Apple Music Web Player"
                            >
                              <span>Web Player</span>
                            </button>
                          )}
                          <button
                            type="button"
                            className="search-row-action-btn"
                            onClick={() => void handleStartOnlineRadio(item)}
                            title="Start infinite radio station"
                            aria-label="Start radio"
                          >
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                              <circle cx="12" cy="12" r="2" />
                              <path d="M16.24 7.76a6 6 0 0 1 0 8.49m-8.48-.01a6 6 0 0 1 0-8.49m11.31-2.82a10 10 0 0 1 0 14.14m-14.14 0a10 10 0 0 1 0-14.14" />
                            </svg>
                            <span>Radio</span>
                          </button>
                          <button
                            type="button"
                            className="search-row-action-btn"
                            onClick={() => handleQueueOnlineTrack(item)}
                            title="Add track to queue"
                            aria-label="Add to queue"
                          >
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                              <line x1="12" y1="5" x2="12" y2="19" />
                              <line x1="5" y1="12" x2="19" y2="12" />
                            </svg>
                            <span>Queue</span>
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </section>
            )}

            {/* Online Albums Grid */}
            {(category === 'all' || category === 'albums') && onlineAlbums.length > 0 && (
              <section className="search-section" aria-label="Online Albums">
                <div className="search-section-header">
                  <h3 className="search-section-title">Albums</h3>
                  <span className="search-section-count">{onlineAlbums.length} found</span>
                </div>
                <div className="search-card-grid">
                  {onlineAlbums.map((album) => (
                    <article
                      key={`${album.source}-${album.id}`}
                      className="search-card"
                      onClick={() => void handlePlayOnlineAlbum(album)}
                      tabIndex={0}
                      role="button"
                      title={`Play album: ${album.title}`}
                    >
                      <div className="search-card-thumb-wrap">
                        {album.thumbnailUrl ? (
                          <img
                            src={album.thumbnailUrl}
                            alt=""
                            className="search-card-thumb"
                            loading="lazy"
                            decoding="async"
                          />
                        ) : (
                          <div className="search-card-placeholder">
                            <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor">
                              <circle cx="12" cy="12" r="10" />
                              <circle cx="12" cy="12" r="3" />
                            </svg>
                          </div>
                        )}
                        {album.qualityBadge && (
                          <span className={`search-card-badge ${getBadgeClass(album.qualityBadge)}`}>
                            {album.qualityBadge}
                          </span>
                        )}
                        <div className="search-card-hover-overlay">
                          <button
                            type="button"
                            className="search-card-play-btn"
                            aria-label="Play album"
                            onClick={(e) => {
                              e.stopPropagation()
                              void handlePlayOnlineAlbum(album)
                            }}
                          >
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                              <polygon points="5 3 19 12 5 21 5 3" />
                            </svg>
                          </button>
                        </div>
                      </div>
                      <div className="search-card-info">
                        <h4 className="search-card-title" title={album.title}>
                          {album.title}
                        </h4>
                        <p className="search-card-sub" title={album.artist}>
                          {album.artist}
                        </p>
                        <span className="search-card-meta">
                          {album.year ? `${album.year} · ` : ''}
                          {album.source === 'youtube_music' ? 'YouTube Music' : 'Apple Music'}
                        </span>
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            )}

            {/* Online Artists Grid */}
            {(category === 'all' || category === 'artists') && onlineArtists.length > 0 && (
              <section className="search-section" aria-label="Online Artists">
                <div className="search-section-header">
                  <h3 className="search-section-title">Artists</h3>
                  <span className="search-section-count">{onlineArtists.length} found</span>
                </div>
                <div className="search-artists-grid">
                  {onlineArtists.map((artist) => (
                    <article
                      key={`${artist.source}-${artist.id}`}
                      className="search-artist-card"
                      onClick={() => handleSelectOnlineArtist(artist)}
                      tabIndex={0}
                      role="button"
                      title={`Search tracks by ${artist.name}`}
                    >
                      <div className="search-artist-avatar-wrap">
                        {artist.thumbnailUrl ? (
                          <img
                            src={artist.thumbnailUrl}
                            alt=""
                            className="search-artist-avatar"
                            loading="lazy"
                            decoding="async"
                          />
                        ) : (
                          <div className="search-artist-placeholder">
                            {artist.name.charAt(0).toUpperCase()}
                          </div>
                        )}
                      </div>
                      <h4 className="search-artist-name" title={artist.name}>
                        {artist.name}
                      </h4>
                      <span className="search-artist-source">
                        {artist.source === 'youtube_music' ? 'YouTube Music' : 'Apple Music'}
                      </span>
                    </article>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}

        {/* LOCAL RESULTS */}
        {searchScope === 'local' && !isLoading && (
          <div className="search-results-container">
            {(category === 'all' || category === 'tracks') && filteredLocalTracks.length > 0 && (
              <section className="search-section" aria-label="Local Tracks">
                <div className="search-section-header">
                  <h3 className="search-section-title">Local Tracks</h3>
                  <span className="search-section-count">{filteredLocalTracks.length} found</span>
                </div>
                <div className="search-track-list" role="table" aria-label="Local track search results">
                  <div className="search-track-table-header" role="row">
                    <div className="search-track-col-index" role="columnheader">#</div>
                    <div className="search-track-col-thumb" role="columnheader" />
                    <div className="search-track-col-meta" role="columnheader">Title & Artist</div>
                    <div className="search-track-col-badge" role="columnheader">Quality</div>
                    <div className="search-track-col-source" role="columnheader">Source</div>
                    <div className="search-track-col-duration" role="columnheader">Time</div>
                    <div className="search-track-col-actions" role="columnheader" />
                  </div>

                  {filteredLocalTracks.slice(0, 50).map((t: any, idx: number) => {
                    const isNowPlaying = currentTrack?.path === t.path
                    const isPlaying = isNowPlaying && playbackState === 'playing'

                    return (
                      <div
                        key={t.path}
                        className={`search-track-row ${isNowPlaying ? 'is-active' : ''}`}
                        role="row"
                        onClick={() =>
                          void startPlaybackContextByPaths(
                            filteredLocalTracks.map((trk: any) => trk.path),
                            idx,
                            { contextLabel: 'Local Search' }
                          )
                        }
                      >
                        <div className="search-track-col-index" role="cell">
                          {isPlaying ? (
                            <div className="search-track-equalizer" aria-label="Playing">
                              <span className="search-eq-bar" />
                              <span className="search-eq-bar" />
                              <span className="search-eq-bar" />
                            </div>
                          ) : (
                            <span className="search-track-index-num">{idx + 1}</span>
                          )}
                          <button
                            type="button"
                            className="search-track-hover-play-btn"
                            aria-label="Play track"
                          >
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
                              <polygon points="5 3 19 12 5 21 5 3" />
                            </svg>
                          </button>
                        </div>

                        <div className="search-track-col-thumb" role="cell">
                          {t.artwork_hash ? (
                            <AlbumArtwork hash={t.artwork_hash} alt="" variant="thumbnail" className="search-track-thumb-img" />
                          ) : (
                            <div className="search-track-thumb-placeholder">
                              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                                <path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z" />
                              </svg>
                            </div>
                          )}
                        </div>

                        <div className="search-track-col-meta" role="cell">
                          <span className={`search-track-title ${isNowPlaying ? 'is-playing' : ''}`} title={t.title}>
                            {t.title}
                          </span>
                          <span className="search-track-subline" title={`${t.artist}${t.album ? ` · ${t.album}` : ''}`}>
                            <span className="search-track-artist-name">{t.artist}</span>
                            {t.album && (
                              <>
                                <span className="search-track-bullet">·</span>
                                <span className="search-track-album-name">{t.album}</span>
                              </>
                            )}
                          </span>
                        </div>

                        <div className="search-track-col-badge" role="cell">
                          <span className="search-quality-badge search-quality-badge-lossless">
                            {t.format?.toUpperCase() || 'LOCAL'}
                          </span>
                        </div>

                        <div className="search-track-col-source" role="cell">
                          <span className="search-source-tag source-local">Local File</span>
                        </div>

                        <div className="search-track-col-duration" role="cell">
                          {formatDuration(t.duration)}
                        </div>

                        <div className="search-track-col-actions" role="cell" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            className="search-row-action-btn"
                            onClick={() => enqueueTracks([t], 'end', { contextLabel: 'Local Search Queue' })}
                            title="Add to queue"
                          >
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                              <line x1="12" y1="5" x2="12" y2="19" />
                              <line x1="5" y1="12" x2="19" y2="12" />
                            </svg>
                            <span>Queue</span>
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </section>
            )}

            {(category === 'all' || category === 'albums') && filteredLocalAlbums.length > 0 && (
              <section className="search-section" aria-label="Local Albums">
                <div className="search-section-header">
                  <h3 className="search-section-title">Local Albums</h3>
                  <span className="search-section-count">{filteredLocalAlbums.length} found</span>
                </div>
                <div className="search-card-grid">
                  {filteredLocalAlbums.slice(0, 24).map((a: any) => (
                    <article
                      key={a.identity_key || `${a.album}-${a.artist}`}
                      className="search-card"
                      onClick={() => {
                        void selectAlbum(a.album, a.artist, 'library', a.identity_key)
                        setActiveView('library')
                      }}
                      tabIndex={0}
                      role="button"
                      title={`Open album: ${a.album}`}
                    >
                      <div className="search-card-thumb-wrap">
                        {a.artwork_hash ? (
                          <AlbumArtwork hash={a.artwork_hash} alt="" variant="card" className="search-card-thumb" />
                        ) : (
                          <div className="search-card-placeholder">
                            <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor">
                              <circle cx="12" cy="12" r="10" />
                              <circle cx="12" cy="12" r="3" />
                            </svg>
                          </div>
                        )}
                      </div>
                      <div className="search-card-info">
                        <h4 className="search-card-title">{a.album}</h4>
                        <p className="search-card-sub">{a.artist}</p>
                        <span className="search-card-meta">Local Album</span>
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            )}

            {(category === 'all' || category === 'artists') && filteredLocalArtists.length > 0 && (
              <section className="search-section" aria-label="Local Artists">
                <div className="search-section-header">
                  <h3 className="search-section-title">Local Artists</h3>
                  <span className="search-section-count">{filteredLocalArtists.length} found</span>
                </div>
                <div className="search-artists-grid">
                  {filteredLocalArtists.slice(0, 24).map((ar: any) => (
                    <article
                      key={ar.artist}
                      className="search-artist-card"
                      onClick={() => {
                        void selectArtist(ar.artist, 'library')
                        setActiveView('library')
                      }}
                      tabIndex={0}
                      role="button"
                      title={`Open artist: ${ar.artist}`}
                    >
                      <div className="search-artist-avatar-wrap">
                        <div className="search-artist-placeholder">
                          {ar.artist.charAt(0).toUpperCase()}
                        </div>
                      </div>
                      <h4 className="search-artist-name">{ar.artist}</h4>
                      <span className="search-artist-source">Local Artist</span>
                    </article>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
