import { createHash, randomBytes } from 'node:crypto'
import { URL } from 'node:url'
import { Ytdl, chooseFormat } from '@distube/ytdl-core'
import type { YouTubeMusicAuthResult } from '../../types/remoteStream'

export const YTM_CHROME_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

export const YTM_CLIENT_NAME = '67' // WEB_REMIX client name ID
export const YTM_CLIENT_VERSION = '1.20241101.01.00'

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

export class YouTubeMusicService {
  public connected = false
  public sapisid: string | null = null
  public cookieHeader: string | null = null
  public oauthToken: string | null = null
  public refreshToken: string | null = null

  public getAuthStatus(): YouTubeMusicAuthResult {
    return {
      authenticated: this.connected,
      sapisid: this.sapisid,
      oauthToken: this.oauthToken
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
    const sapisidMatch = cookieStr.match(/(?:^|;\s*)(?:SAPISID|__Secure-3PAPISID)=([^;]+)/i)
    const sapisid = sapisidMatch ? decodeURIComponent(sapisidMatch[1]) : null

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
      'x-origin': origin,
      'x-youtube-client-name': YTM_CLIENT_NAME,
      'x-youtube-client-version': YTM_CLIENT_VERSION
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
      const resp = await fetch('https://music.youtube.com/youtubei/v1/next?alt=json', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          videoId: cleanId,
          isAudioOnly: true,
          context: {
            client: {
              clientName: 'WEB_REMIX',
              clientVersion: YTM_CLIENT_VERSION,
              gl: 'US',
              hl: 'en'
            }
          }
        })
      })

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
          const runs = r.shortBylineText?.runs || r.longBylineText?.runs || r.bylineText?.runs || []
          const textRuns = runs
            .map((x: any) => x.text)
            .filter((t: string) => t && t.trim() !== '•' && t.trim() !== '·' && t.trim() !== '-')

          let artistIdx = 0
          if (textRuns.length > 1 && TYPE_PREFIXES.has(textRuns[0]?.trim().toLowerCase())) {
            artistIdx = 1
          }
          const artist = textRuns[artistIdx] || runs[0]?.text || 'Unknown Artist'
          const album = textRuns.length > artistIdx + 1 ? textRuns[artistIdx + 1] : (runs.length > 2 ? runs[2]?.text : undefined)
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
      const resp = await fetch('https://music.youtube.com/youtubei/v1/browse?alt=json', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          browseId,
          context: {
            client: {
              clientName: 'WEB_REMIX',
              clientVersion: YTM_CLIENT_VERSION,
              gl: 'US',
              hl: 'en'
            }
          }
        })
      })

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
            r.flexColumns?.[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs?.[0]?.text ||
            r.flexColumns?.[0]?.musicResponsiveListItemFlexColumnRenderer?.text?.simpleText ||
            'Unknown Title'
          const col1Runs = r.flexColumns?.[1]?.musicResponsiveListItemFlexColumnRenderer?.text?.runs || []
          const artist = col1Runs[0]?.text || 'Unknown Artist'
          const album = col1Runs.length > 2 ? col1Runs[2]?.text : undefined
          const thumb = r.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails?.slice(-1)[0]?.url || ''
          parsedSongs.push({
            videoId,
            title,
            artist,
            album: album || title,
            duration: 180,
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

  /**
   * Background Ingestion: Queries /youtubei/v1/browse (FEmusic_home) in the background
   * to populate Astra's UI with algorithmic Quick Picks, Mixes, and Mood shelves.
   */
  public async getHomeFeed(mood?: string): Promise<{
    shelves: Array<{
      title: string
      strapline?: string
      items: Array<{
        videoId: string
        title: string
        artist: string
        album?: string
        thumbnailUrl: string
      }>
    }>
    categories: string[]
  }> {
    const defaultCategories = [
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
    let chipParams: string | undefined
    let dynamicCategories = defaultCategories
    let baseData: any = null

    // 1. Inspect dynamic mood chips
    try {
      const baseResp = await fetch('https://music.youtube.com/youtubei/v1/browse?alt=json', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          browseId: 'FEmusic_home',
          context: {
            client: {
              clientName: 'WEB_REMIX',
              clientVersion: YTM_CLIENT_VERSION,
              gl: 'US',
              hl: 'en'
            }
          }
        })
      })

      if (baseResp.ok) {
        baseData = await baseResp.json()
        const tab =
          baseData?.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0] ||
          baseData?.contents?.twoColumnBrowseResultsRenderer?.tabs?.[0]
        const rawChips = tab?.tabRenderer?.content?.sectionListRenderer?.header?.chipCloudRenderer?.chips || []
        if (Array.isArray(rawChips) && rawChips.length > 0) {
          const chipLabels: string[] = []
          for (const rc of rawChips) {
            const rcc = rc?.chipCloudChipRenderer
            const cText = rcc?.text?.runs?.[0]?.text || rcc?.text?.simpleText
            if (cText) {
              chipLabels.push(cText)
              if (mood && mood !== 'All' && matchesMood(cText, mood)) {
                chipParams =
                  rcc?.navigationEndpoint?.browseEndpoint?.params ||
                  rcc?.command?.browseEndpoint?.params ||
                  rcc?.onTap?.browseEndpoint?.params ||
                  rcc?.navigationEndpoint?.continuationEndpoint?.continuationCommand?.token ||
                  rcc?.command?.continuationEndpoint?.continuationCommand?.token
              }
            }
          }
          if (chipLabels.length > 0) {
            dynamicCategories = ['All', ...chipLabels]
          }
        }
      }
    } catch {}

    // 2. Query home feed with chip parameters if mood continuation was requested
    let browseData: any = null

    if (chipParams) {
      const browsePayload: any = {
        browseId: 'FEmusic_home',
        params: chipParams,
        context: {
          client: {
            clientName: 'WEB_REMIX',
            clientVersion: YTM_CLIENT_VERSION,
            gl: 'US',
            hl: 'en'
          }
        }
      }
      try {
        const browseResp = await fetch('https://music.youtube.com/youtubei/v1/browse?alt=json', {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify(browsePayload)
        })
        if (browseResp.ok) {
          browseData = await browseResp.json()
        }
      } catch {}
    } else if (!mood || mood === 'All') {
      browseData = baseData
    }

    const shelves: Array<{
      title: string
      strapline?: string
      items: Array<{
        videoId: string
        title: string
        artist: string
        album?: string
        thumbnailUrl: string
      }>
    }> = []

    if (browseData) {
      const tab =
        browseData?.contents?.singleColumnBrowseResultsRenderer?.tabs?.[0] ||
        browseData?.contents?.twoColumnBrowseResultsRenderer?.tabs?.[0]
      const rawSections =
        browseData?.continuationContents?.sectionListContinuation?.contents ||
        browseData?.continuationContents?.musicCarouselShelfContinuation?.contents ||
        tab?.tabRenderer?.content?.sectionListRenderer?.contents ||
        browseData?.contents?.sectionListRenderer?.contents ||
        (browseData?.continuationContents?.musicShelfContinuation ? [{ musicShelfRenderer: browseData.continuationContents.musicShelfContinuation }] : []) ||
        []

      const TYPE_PREFIXES = new Set(['song', 'video', 'single', 'ep', 'album', 'playlist', 'station'])

      for (const sec of rawSections) {
        const shelf =
          sec.musicCarouselShelfRenderer ||
          sec.musicShelfRenderer ||
          sec.musicDescriptionShelfRenderer ||
          sec.gridRenderer
        if (!shelf) continue

        const title =
          shelf.header?.musicCarouselShelfBasicHeaderRenderer?.title?.runs?.map((r: any) => r.text).join('') ||
          shelf.header?.musicCarouselShelfBasicHeaderRenderer?.title?.simpleText ||
          shelf.header?.gridHeaderRenderer?.title?.runs?.map((r: any) => r.text).join('') ||
          shelf.header?.gridHeaderRenderer?.title?.simpleText ||
          shelf.header?.musicHeaderRenderer?.title?.runs?.map((r: any) => r.text).join('') ||
          shelf.header?.musicHeaderRenderer?.title?.simpleText ||
          shelf.title?.runs?.map((r: any) => r.text).join('') ||
          shelf.title?.simpleText ||
          ''
        if (!title) continue

        const strapline =
          shelf.header?.musicCarouselShelfBasicHeaderRenderer?.strapline?.runs?.map((r: any) => r.text).join('') ||
          shelf.header?.musicCarouselShelfBasicHeaderRenderer?.strapline?.simpleText ||
          shelf.header?.gridHeaderRenderer?.subtitle?.runs?.map((r: any) => r.text).join('') ||
          shelf.strapline?.runs?.map((r: any) => r.text).join('') ||
          shelf.strapline?.simpleText ||
          undefined

        const rawItems = shelf.contents || shelf.items || []
        const parsedItems: Array<{
          videoId: string
          title: string
          artist: string
          album?: string
          thumbnailUrl: string
        }> = []

        for (const item of rawItems) {
          const r = item.musicResponsiveListItemRenderer || item.musicTwoRowItemRenderer || item.compactStationRenderer
          if (!r) continue

          const col0 = r.flexColumns?.[0]?.musicResponsiveListItemFlexColumnRenderer
          const col1 = r.flexColumns?.[1]?.musicResponsiveListItemFlexColumnRenderer

          const rawVideoId =
            r.playlistItemData?.videoId ||
            r.navigationEndpoint?.watchEndpoint?.videoId ||
            r.navigationEndpoint?.watchPlaylistEndpoint?.videoId ||
            r.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint?.videoId ||
            r.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchPlaylistEndpoint?.videoId ||
            r.thumbnailOverlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchEndpoint?.videoId ||
            r.thumbnailOverlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint?.watchPlaylistEndpoint?.videoId ||
            r.onTap?.watchEndpoint?.videoId ||
            r.onTap?.watchPlaylistEndpoint?.videoId ||
            col0?.navigationEndpoint?.watchEndpoint?.videoId ||
            col0?.text?.runs?.[0]?.navigationEndpoint?.watchEndpoint?.videoId ||
            col0?.title?.runs?.[0]?.navigationEndpoint?.watchEndpoint?.videoId ||
            col0?.title?.navigationEndpoint?.watchEndpoint?.videoId
          const cleanVid = extractCleanVideoId(rawVideoId)
          if (!cleanVid) continue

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
            []
          const nonBulletRuns = subtitleRuns.filter(
            (x: any) => x?.text && x.text.trim() !== '•' && x.text.trim() !== '·' && x.text.trim() !== '-'
          )
          let artistIdx = 0
          if (nonBulletRuns.length > 1 && TYPE_PREFIXES.has(nonBulletRuns[0]?.text?.trim().toLowerCase())) {
            artistIdx = 1
          }
          const artist = nonBulletRuns[artistIdx]?.text || subtitleRuns[0]?.text || 'Unknown Artist'
          const album = nonBulletRuns.length > artistIdx + 1 ? nonBulletRuns[artistIdx + 1]?.text : (subtitleRuns.length > 2 ? subtitleRuns[2]?.text : undefined)

          let thumb =
            r.thumbnail?.musicThumbnailRenderer?.thumbnail?.thumbnails?.slice(-1)[0]?.url ||
            r.thumbnailRenderer?.musicThumbnailRenderer?.thumbnail?.thumbnails?.slice(-1)[0]?.url ||
            r.thumbnail?.thumbnails?.slice(-1)[0]?.url ||
            ''
          if (thumb.startsWith('//')) {
            thumb = `https:${thumb}`
          }

          parsedItems.push({
            videoId: cleanVid,
            title: itemTitle,
            artist,
            album,
            thumbnailUrl: thumb
          })
        }

        if (parsedItems.length > 0) {
          shelves.push({
            title,
            strapline,
            items: parsedItems
          })
        }
      }
    }

    // 3. Fallback: if InnerTube returned no shelves, fallback to YTMusic search
    if (shelves.length === 0) {
      try {
        const ytm = await this.getYtMusicApi()
        const query = mood && mood !== 'All' ? `${mood} music` : 'Top hits'
        const fallbackSongs = await ytm.searchSongs(query)
        if (Array.isArray(fallbackSongs) && fallbackSongs.length > 0) {
          shelves.push({
            title: mood && mood !== 'All' ? `${mood} Mix` : 'Algorithmic Quick Picks',
            strapline: 'Curated audio stream',
            items: fallbackSongs.slice(0, 16).map((s: any) => ({
              videoId: s.videoId,
              title: s.name || s.title || 'Unknown Track',
              artist: s.artist?.name || s.artists?.[0]?.name || 'Unknown Artist',
              album: s.album?.name || '',
              thumbnailUrl: s.thumbnails?.[s.thumbnails.length - 1]?.url || ''
            }))
          })
        }
      } catch {}
    }

    return {
      shelves,
      categories: dynamicCategories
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
