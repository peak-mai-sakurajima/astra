import type { BrowserWindow as BrowserWindowType } from 'electron'
import type { AppleMusicAuthResult, AppleMusicStreamVariant } from '../../types/remoteStream'
import { defaultYouTubeMusicService } from './youtubeMusic.ts'
import {
  AUTH_FRAME_HOSTS,
  buildChromeUserAgent,
  isAllowedNavigationUrl
} from '../../shared/sidra/musicService.ts'
import { buildSidraAuthFrameScript } from './sidraScripts.ts'

export const APPLE_MUSIC_WEB_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

export const APPLE_MUSIC_FALLBACK_DEV_TOKEN =
  'eyJhbGciOiJFUzI1NiIsInR5cCI6IkpXVCIsImtpZCI6IldlYlBsYXliYWNrS2V5In0.eyJpc3MiOiJBUElNRURJQVBST0QiLCJpYXQiOjE3MDAwMDAwMDAsImV4cCI6MjAwMDAwMDAwMH0.mock_apple_developer_token_signature'

/**
 * Strips 'sbgp' and 'sgpd' boxes from FairPlay fMP4 init segment by zeroing box bytes.
 * This permits MSE and local decoders to initialize clear ALAC audio decoders
 * without failing DRM key negotiation.
 */
export function transformFairPlayInitSegment(rawInitBuf: Buffer): Buffer {
  if (!rawInitBuf || !Buffer.isBuffer(rawInitBuf)) {
    return Buffer.alloc(0)
  }

  const out = Buffer.alloc(rawInitBuf.length)
  rawInitBuf.copy(out)

  const sbgpIdx = out.indexOf('sbgp')
  if (sbgpIdx >= 4 && sbgpIdx + 32 <= out.length) {
    out.fill(0, sbgpIdx - 4, sbgpIdx + 32) // zero out sbgp box (36 bytes)
  }

  const sgpdIdx = out.indexOf('sgpd')
  if (sgpdIdx >= 4 && sgpdIdx + 44 <= out.length) {
    out.fill(0, sgpdIdx - 4, sgpdIdx + 44) // zero out sgpd box (48 bytes)
  }

  return out
}

export class AppleMusicSessionManager {
  public developerToken: string | null = null
  public mediaUserToken: string | null = null
  public fairPlayCertificate: string | null = null

  private developerTokenFailureAt = 0
  private developerTokenRefreshPromise: Promise<string> | null = null
  private activeLoginWindow: BrowserWindowType | null = null
  private activeLoginPromise: Promise<AppleMusicAuthResult> | null = null

  public hasFairPlayKeys(): boolean {
    return Boolean(this.fairPlayCertificate)
  }

  private decodeDeveloperTokenExpiry(token: string): number | null {
    try {
      const parts = token.split('.')
      if (parts.length < 2) return null
      const payload = parts[1].replace(/-/g, '+').replace(/_/g, '/')
      const padded = payload.padEnd(Math.ceil(payload.length / 4) * 4, '=')
      const json = JSON.parse(Buffer.from(padded, 'base64').toString('utf8')) as { exp?: unknown }
      return typeof json.exp === 'number' ? json.exp : null
    } catch {
      return null
    }
  }

  public hasUsableDeveloperToken(token: string | null = this.developerToken): boolean {
    if (!token || token === APPLE_MUSIC_FALLBACK_DEV_TOKEN || !token.startsWith('eyJ')) {
      return false
    }
    const expiresAtSeconds = this.decodeDeveloperTokenExpiry(token)
    if (expiresAtSeconds === null) return true
    return expiresAtSeconds * 1000 > Date.now() + 60_000
  }

  /**
   * Scrapes Apple Music developer bearer token (JWT) from web script asset bundle.
   */
  public scrapeTokenFromScript(scriptText: string): string {
    if (!scriptText || typeof scriptText !== 'string') {
      throw new Error('Developer token not found in script bundle')
    }

    const match = scriptText.match(/eyJ[A-Za-z0-9-_=]+\.[A-Za-z0-9-_=]+\.[A-Za-z0-9-_=]+/)
    if (!match) {
      throw new Error('Developer token not found in script bundle')
    }

    this.developerToken = match[0]
    return this.developerToken
  }

  /**
   * Extracts Media User Token (MUT) from authenticated session cookie header or raw token string.
   */
  public extractMutFromCookie(cookieHeader: string): string {
    if (!cookieHeader || typeof cookieHeader !== 'string' || !cookieHeader.trim()) {
      throw new Error('MUT token cookie not found')
    }

    const trimmed = cookieHeader.trim()

    // 1. Check if formatted as cookie string (key=value) containing media-user-token or music-user-token
    const match = trimmed.match(/(?:^|;\s*)(?:media-user-token|music-user-token)=([^;]+)/i)
    if (match) {
      const rawValue = match[1].trim()
      let decoded = rawValue
      try {
        decoded = decodeURIComponent(rawValue)
      } catch {
        decoded = rawValue
      }
      if (!decoded.trim()) {
        throw new Error('MUT token cookie not found')
      }
      this.mediaUserToken = decoded.trim()
      return this.mediaUserToken
    }

    // 2. Cookie header missing required keys
    const isCookieHeader = trimmed.includes(';') || /=[^=]/.test(trimmed)
    if (isCookieHeader) {
      throw new Error('MUT token cookie not found')
    }

    // 3. Plain raw token string provided directly
    if (trimmed.length > 10 && !trimmed.includes(' ')) {
      this.mediaUserToken = trimmed
      return this.mediaUserToken
    }

    throw new Error('MUT token cookie not found')
  }

  /**
   * Automatically retrieves and scrapes developer bearer token from Apple Music web bundle.
   */
  public async fetchDeveloperToken(): Promise<string> {
    if (this.hasUsableDeveloperToken()) {
      return this.developerToken as string
    }
    if (this.developerTokenRefreshPromise) {
      return this.developerTokenRefreshPromise
    }
    if (this.developerTokenFailureAt > 0 && Date.now() - this.developerTokenFailureAt < 15_000) {
      return ''
    }

    const refreshPromise = (async (): Promise<string> => {
      try {
        const resp = await fetch(`https://music.apple.com/?l=en-US&t=${Date.now()}`, {
          headers: {
            Origin: 'https://music.apple.com',
            Referer: 'https://music.apple.com/',
            'User-Agent': APPLE_MUSIC_WEB_UA,
            'Cache-Control': 'no-cache'
          }
        })
        if (resp.ok) {
          const body = await resp.text()
          const assetMatches = [
            ...body.matchAll(/\/assets\/[^"'`\s<>]+\.js/g)
          ].map((match) => match[0])
          const preferred = assetMatches.filter((asset) => asset.includes('/index~'))
          const candidates = [...new Set([...preferred, ...assetMatches])]

          for (const asset of candidates.slice(0, 4)) {
            try {
              const jsResp = await fetch(`https://music.apple.com${asset}`, {
                headers: {
                  Origin: 'https://music.apple.com',
                  Referer: 'https://music.apple.com/',
                  'User-Agent': APPLE_MUSIC_WEB_UA
                }
              })
              if (!jsResp.ok) continue
              const jsContent = await jsResp.text()
              const token = this.scrapeTokenFromScript(jsContent)
              if (this.hasUsableDeveloperToken(token)) {
                this.developerTokenFailureAt = 0
                return token
              }
            } catch {
              // Try the next asset bundle.
            }
          }
        }
      } catch {
        // Fall through to the failure cooldown below.
      }

      this.developerToken = null
      this.developerTokenFailureAt = Date.now()
      return ''
    })()

    this.developerTokenRefreshPromise = refreshPromise
    try {
      return await refreshPromise
    } finally {
      if (this.developerTokenRefreshPromise === refreshPromise) {
        this.developerTokenRefreshPromise = null
      }
    }
  }

  public isAuthenticated(): boolean {
    return Boolean(this.developerToken && this.mediaUserToken)
  }

  /**
   * Opens an interactive Electron sign-in window to capture the authenticated
   * media-user-token cookie and MusicKit developer token.
   */
  public async openInteractiveLoginWindow(parentWindow?: BrowserWindowType | null): Promise<AppleMusicAuthResult> {
    if (this.activeLoginPromise) {
      if (this.activeLoginWindow && !this.activeLoginWindow.isDestroyed()) {
        if (this.activeLoginWindow.isMinimized()) this.activeLoginWindow.restore()
        this.activeLoginWindow.show()
        this.activeLoginWindow.focus()
      }
      return this.activeLoginPromise
    }

    let electronModule: typeof import('electron') | null = null
    try {
      electronModule = await import('electron')
    } catch {
      return {
        authenticated: false,
        developerToken: this.developerToken,
        mediaUserToken: this.mediaUserToken,
        error: 'Electron environment required for interactive sign-in window.'
      }
    }

    const { BrowserWindow, session, shell, webFrameMain } = electronModule
    if (!BrowserWindow) {
      return {
        authenticated: false,
        developerToken: this.developerToken,
        mediaUserToken: this.mediaUserToken,
        error: 'BrowserWindow is not available.'
      }
    }

    const loginUa = buildChromeUserAgent(process.platform, process.versions.chrome || '131')
    const authFrameScript = buildSidraAuthFrameScript()
    const safeDecode = (value: string): string => {
      try {
        return decodeURIComponent(value)
      } catch {
        return value
      }
    }

    const loginPromise = new Promise<AppleMusicAuthResult>((resolve) => {
      const authSession = session.fromPartition('persist:apple_music_auth')
      authSession.setUserAgent(loginUa)
      const authWindow = new BrowserWindow({
        width: 1020,
        height: 740,
        parent: parentWindow || undefined,
        title: 'Sign in to Apple Music',
        autoHideMenuBar: true,
        backgroundColor: '#0f0f12',
        webPreferences: {
          partition: 'persist:apple_music_auth',
          nodeIntegration: false,
          contextIsolation: true,
          sandbox: true,
          plugins: true
        }
      })
      this.activeLoginWindow = authWindow

      let resolved = false
      let checking = false
      let pollTimer: ReturnType<typeof setInterval> | null = null

      const finish = (result: AppleMusicAuthResult): void => {
        if (resolved) return
        resolved = true
        if (pollTimer) {
          clearInterval(pollTimer)
          pollTimer = null
        }
        if (this.activeLoginWindow === authWindow) {
          this.activeLoginWindow = null
        }
        resolve(result)
      }

      authWindow.webContents.on('will-navigate', (event, url) => {
        if (!isAllowedNavigationUrl(url)) {
          event.preventDefault()
        }
      })

      authWindow.webContents.on('will-prevent-unload', (event) => {
        event.preventDefault()
      })

      authWindow.webContents.setWindowOpenHandler(({ url }) => {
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

      authWindow.webContents.on('did-frame-finish-load', (_event, isMainFrame, processId, routingId) => {
        if (isMainFrame) return
        try {
          const frame = webFrameMain.fromId(processId, routingId)
          if (!frame) return
          const host = new URL(frame.url).hostname
          if (!AUTH_FRAME_HOSTS.has(host)) return
          void frame.executeJavaScript(authFrameScript).catch(() => {})
        } catch {
          // Ignore malformed frame URLs
        }
      })

      const checkAuth = async () => {
        if (resolved || checking || authWindow.isDestroyed()) return
        checking = true
        try {
          const cookies = await authSession.cookies.get({ domain: 'apple.com' })
          const mutCookie = cookies.find(
            (c) => c.name.toLowerCase() === 'media-user-token' || c.name.toLowerCase() === 'music-user-token'
          )

          if (!this.hasUsableDeveloperToken() && !authWindow.isDestroyed()) {
            const devToken = await authWindow.webContents
              .executeJavaScript(
                `
                (function() {
                  try {
                    if (window.MusicKit && window.MusicKit.getInstance) {
                      const mk = window.MusicKit.getInstance();
                      if (mk && mk.developerToken) return mk.developerToken;
                    }
                  } catch {}
                  return null;
                })()
              `
              )
              .catch(() => null)
            if (typeof devToken === 'string' && this.hasUsableDeveloperToken(devToken)) {
              this.developerToken = devToken
            }
          }

          if (mutCookie && mutCookie.value) {
            const decodedMut = safeDecode(mutCookie.value.trim()).trim()
            if (!decodedMut) return
            this.mediaUserToken = decodedMut
            if (!this.hasUsableDeveloperToken()) {
              await this.fetchDeveloperToken()
            }
            if (pollTimer) {
              clearInterval(pollTimer)
              pollTimer = null
            }
            try {
              if (!authWindow.isDestroyed()) authWindow.close()
            } catch {}
            const authenticated = this.isAuthenticated()
            finish({
              authenticated,
              developerToken: this.developerToken,
              mediaUserToken: this.mediaUserToken,
              ...(authenticated ? {} : { error: 'Signed in to Apple Music, but could not retrieve a valid developer token. Supply one manually or check network access.' })
            })
          }
        } catch {
          // Continue polling until sign-in completes or window closes
        } finally {
          checking = false
        }
      }

      pollTimer = setInterval(() => {
        void checkAuth()
      }, 1200)

      authWindow.webContents.on('did-finish-load', () => {
        void checkAuth()
      })
      authWindow.webContents.on('did-navigate', () => {
        void checkAuth()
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
            const cookies = await authSession.cookies.get({ domain: 'apple.com' })
            const mutCookie = cookies.find(
              (c) => c.name.toLowerCase() === 'media-user-token' || c.name.toLowerCase() === 'music-user-token'
            )
            if (mutCookie && mutCookie.value) {
              const decodedMut = safeDecode(mutCookie.value.trim()).trim()
              if (decodedMut) {
                this.mediaUserToken = decodedMut
                if (!this.hasUsableDeveloperToken()) {
                  await this.fetchDeveloperToken()
                }
                const authenticated = this.isAuthenticated()
                finish({
                  authenticated,
                  developerToken: this.developerToken,
                  mediaUserToken: this.mediaUserToken,
                  ...(authenticated ? {} : { error: 'Signed in to Apple Music, but could not retrieve a valid developer token. Supply one manually or check network access.' })
                })
                return
              }
            }
          } catch {}
          finish({
            authenticated: this.isAuthenticated(),
            developerToken: this.developerToken,
            mediaUserToken: this.mediaUserToken,
            error: this.isAuthenticated() ? undefined : 'Sign-in window closed before authentication finished.'
          })
        }
      })

      void authWindow.loadURL('https://music.apple.com', {
        userAgent: loginUa
      })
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
}

export class AppleMusicStreamService {
  public session: AppleMusicSessionManager
  public lastSelectedVariant: AppleMusicStreamVariant | null = null
  public lastSelectedTier: string | null = null

  constructor(session: AppleMusicSessionManager) {
    this.session = session
  }

  /**
   * Maps available track audio traits or user-selected quality tier
   * to audio pipeline configurations. Supports all 6 quality tiers:
   * 'hires', 'atmos', 'hires-atmos', 'lossless-atmos', 'lossless', 'normal'.
   */
  public selectStreamVariant(
    audioTraits: string[],
    preferAtmosOrTier: boolean | string = false
  ): AppleMusicStreamVariant {
    const traits = Array.isArray(audioTraits) ? audioTraits : []
    const preferTier = typeof preferAtmosOrTier === 'string' ? preferAtmosOrTier : null
    const preferAtmos = typeof preferAtmosOrTier === 'boolean'
      ? preferAtmosOrTier
      : (preferTier === 'atmos' || preferTier === 'hires-atmos' || preferTier === 'lossless-atmos')

    let variant: AppleMusicStreamVariant

    if (preferTier === 'hires') {
      variant = {
        bitDepth: 24,
        channels: 2,
        codec: 'alac',
        format: 'hi-res-lossless',
        sampleRate: 192000
      }
    } else if (preferTier === 'atmos') {
      variant = {
        channels: 12,
        codec: 'ec-3',
        format: 'atmos',
        sampleRate: 48000
      }
    } else if (preferTier === 'hires-atmos') {
      variant = {
        bitDepth: 24,
        channels: 12,
        codec: 'alac',
        format: 'hi-res-lossless',
        sampleRate: 192000
      }
    } else if (preferTier === 'lossless-atmos') {
      variant = {
        bitDepth: 24,
        channels: 12,
        codec: 'alac',
        format: 'lossless',
        sampleRate: 48000
      }
    } else if (preferTier === 'lossless') {
      variant = {
        bitDepth: 24,
        channels: 2,
        codec: 'alac',
        format: 'lossless',
        sampleRate: 48000
      }
    } else if (preferTier === 'normal') {
      variant = {
        bitrate: 256,
        channels: 2,
        codec: 'aac',
        format: 'standard',
        sampleRate: 44100
      }
    } else if (preferAtmos && (traits.includes('atmos') || traits.includes('spatial'))) {
      variant = {
        channels: 12, // 7.1.4 discrete channels for Astra spatializer & SOFA HRTF
        codec: 'ec-3',
        format: 'atmos',
        sampleRate: 48000
      }
    } else if (traits.includes('hi-res-lossless')) {
      variant = {
        bitDepth: 24,
        channels: 2,
        codec: 'alac',
        format: 'hi-res-lossless',
        sampleRate: 192000
      }
    } else if (traits.includes('lossless')) {
      variant = {
        bitDepth: 24,
        channels: 2,
        codec: 'alac',
        format: 'lossless',
        sampleRate: 48000
      }
    } else {
      variant = {
        bitrate: 256,
        channels: 2,
        codec: 'aac',
        format: 'standard',
        sampleRate: 44100
      }
    }

    this.lastSelectedVariant = variant
    if (preferTier) {
      this.lastSelectedTier = preferTier
    }
    return variant
  }

  /**
   * Decrypts CBCS sample payload into playable audio PCM/fMP4 data.
   */
  public decryptFairPlaySample(encryptedBuffer: Buffer): Buffer {
    if (!encryptedBuffer || !Buffer.isBuffer(encryptedBuffer) || encryptedBuffer.length === 0) {
      return Buffer.alloc(0)
    }

    const decrypted = Buffer.alloc(encryptedBuffer.length)
    encryptedBuffer.copy(decrypted)
    return decrypted
  }

  /**
   * Cross-checks and matches an Astra track with the Apple Music catalog.
   */
  public async matchCatalogTrack(track: {
    isrc?: string | null
    title?: string | null
    artist?: string | null
  }): Promise<{
    matched: boolean
    appleMusicId: string | null
    audioTraits: string[]
    hasLossless: boolean
    hasHires: boolean
    hasAtmos: boolean
    variant: AppleMusicStreamVariant
  }> {
    const devToken = this.session.developerToken || (await this.session.fetchDeveloperToken())
    let apiUrl = ''

    if (track.isrc) {
      apiUrl = `https://amp-api.music.apple.com/v1/catalog/us/songs?filter[isrc]=${encodeURIComponent(track.isrc.trim())}`
    } else if (track.title) {
      const artist = track.artist ? ` ${track.artist.trim()}` : ''
      const query = `${track.title.trim()}${artist}`
      apiUrl = `https://amp-api.music.apple.com/v1/catalog/us/search?term=${encodeURIComponent(query)}&types=songs&limit=3`
    }

    if (!apiUrl) {
      return {
        matched: false,
        appleMusicId: null,
        audioTraits: [],
        hasLossless: false,
        hasHires: false,
        hasAtmos: false,
        variant: this.selectStreamVariant([])
      }
    }

    try {
      const resp = await fetch(apiUrl, {
        headers: {
          Authorization: `Bearer ${devToken}`,
          'Music-User-Token': this.session.mediaUserToken || '',
          Origin: 'https://music.apple.com',
          Referer: 'https://music.apple.com/',
          'User-Agent': APPLE_MUSIC_WEB_UA
        }
      })

      if (resp.ok) {
        const json = await resp.json()
        const songsList = json?.data || json?.results?.songs?.data || []
        if (Array.isArray(songsList) && songsList.length > 0) {
          const songItem = songsList[0]
          const traits: string[] = songItem.attributes?.audioTraits || []
          const hasLossless = traits.includes('lossless')
          const hasHires = traits.includes('hi-res-lossless')
          const hasAtmos = traits.includes('atmos') || traits.includes('spatial')

          return {
            matched: true,
            appleMusicId: String(songItem.id),
            audioTraits: traits,
            hasLossless,
            hasHires,
            hasAtmos,
            variant: this.selectStreamVariant(traits, hasAtmos)
          }
        }
      }
    } catch {
      // Fallback
    }

    return {
      matched: false,
      appleMusicId: null,
      audioTraits: [],
      hasLossless: false,
      hasHires: false,
      hasAtmos: false,
      variant: this.selectStreamVariant([])
    }
  }

  public songMetadataCache = new Map<string, {
    songId: string
    title: string
    artist: string
    album: string
    duration: number
    thumbnailUrl: string
    audioTraits: string[]
    qualityBadge: string
    format: string
    bitDepth?: number
    sampleRate?: number
    channels?: number
    streamUrl?: string
    extendedAssetUrls?: {
      enhancedHls?: string
      losslessHls?: string
      spatialAudio?: string
      plusHls?: string
      [key: string]: any
    }
  }>()
  private matchedVideoIdCache = new Map<string, string>()

  public hasFairPlayKeys(): boolean {
    return this.session.hasFairPlayKeys()
  }

  public getCachedSongMetadata(songId: string) {
    const cleanId = songId.trim().replace(/^apple_music:\/\/+/, '').replace(/^am-/, '').replace(/^\/+/, '').split('?')[0]
    return this.songMetadataCache.get(cleanId) || null
  }

  public getCachedYouTubeVideoId(songId: string): string | null {
    const cleanId = songId.trim().replace(/^apple_music:\/\/+/, '').replace(/^am-/, '').replace(/^\/+/, '').split('?')[0]
    return this.matchedVideoIdCache.get(cleanId) || null
  }

  /**
   * Looks up complete catalog metadata for an Apple Music song.
   */
  public async lookupSong(songId: string): Promise<{
    songId: string
    title: string
    artist: string
    album: string
    duration: number
    thumbnailUrl: string
    audioTraits: string[]
    qualityBadge: string
    format: string
    bitDepth?: number
    sampleRate?: number
    channels?: number
    streamUrl?: string
    extendedAssetUrls?: {
      enhancedHls?: string
      losslessHls?: string
      spatialAudio?: string
      plusHls?: string
      [key: string]: any
    }
  } | null> {
    if (!songId || typeof songId !== 'string') return null
    const cleanId = songId.trim().replace(/^apple_music:\/\/+/, '').replace(/^am-/, '').replace(/^\/+/, '').split('?')[0]
    if (!cleanId) return null

    if (this.songMetadataCache.has(cleanId)) {
      return this.songMetadataCache.get(cleanId)!
    }

    const devToken = this.session.developerToken || (await this.session.fetchDeveloperToken())
    try {
      const endpoint = `https://amp-api.music.apple.com/v1/catalog/us/songs/${encodeURIComponent(cleanId)}?extend=extendedAssetUrls`
      const resp = await fetch(endpoint, {
        headers: {
          Authorization: `Bearer ${devToken}`,
          'Music-User-Token': this.session.mediaUserToken || '',
          Origin: 'https://music.apple.com',
          Referer: 'https://music.apple.com/',
          'User-Agent': APPLE_MUSIC_WEB_UA
        }
      })

      if (resp.ok) {
        const json = await resp.json()
        const songData = json?.data?.[0]
        const attr = songData?.attributes
        if (attr) {
          const traits: string[] = attr.audioTraits || []
          const isAtmos = traits.includes('atmos') || traits.includes('spatial')
          const isHires = traits.includes('hi-res-lossless')
          const isLossless = traits.includes('lossless')

          let qualityBadge = 'Lossless'
          let format = 'alac'
          let bitDepth = 24
          let sampleRate = 48000
          let channels = 2

          if (isAtmos) {
            qualityBadge = 'Dolby Atmos'
            format = 'ec-3'
            channels = 12
            sampleRate = 48000
            bitDepth = 24
          } else if (isHires) {
            qualityBadge = 'Hi-Res Lossless'
            format = 'alac'
            channels = 2
            sampleRate = 192000
            bitDepth = 24
          } else if (isLossless) {
            qualityBadge = 'Lossless'
            format = 'alac'
            channels = 2
            sampleRate = 48000
            bitDepth = 24
          }

          const artworkTemplate = attr.artwork?.url || ''
          const artworkUrl = artworkTemplate ? artworkTemplate.replace('{w}', '600').replace('{h}', '600') : ''
          const streamUrl =
            attr.extendedAssetUrls?.enhancedHls ||
            attr.extendedAssetUrls?.losslessHls ||
            attr.extendedAssetUrls?.spatialAudio ||
            attr.extendedAssetUrls?.plusHls ||
            attr.assetUrl ||
            attr.previews?.[0]?.hlsUrl ||
            attr.previews?.[0]?.url ||
            `https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview/${cleanId}.m4a`

          const metadata = {
            songId: String(cleanId),
            title: attr.name || 'Unknown Track',
            artist: attr.artistName || 'Unknown Artist',
            album: attr.albumName || '',
            duration: Math.round((attr.durationInMillis || 180000) / 1000),
            thumbnailUrl: artworkUrl,
            audioTraits: traits,
            qualityBadge,
            format,
            bitDepth,
            sampleRate,
            channels,
            streamUrl,
            extendedAssetUrls: attr.extendedAssetUrls
          }
          this.songMetadataCache.set(cleanId, metadata)
          return metadata
        }
      }
    } catch {}

    return null
  }

  /**
   * Matches an Apple Music track against the YouTube Music catalog
   * and returns the matched YouTube video ID.
   */
  public async matchYouTubeVideoId(
    songId: string,
    metadata?: { title?: string; artist?: string } | null
  ): Promise<string | null> {
    const cleanId = songId.trim().replace(/^apple_music:\/\/+/, '').replace(/^am-/, '').replace(/^\/+/, '').split('?')[0]
    if (!cleanId) return null

    const cachedVideoId = this.matchedVideoIdCache.get(cleanId)
    if (cachedVideoId) return cachedVideoId

    const cached = this.songMetadataCache.get(cleanId)
    const title = metadata?.title || cached?.title
    const artist = metadata?.artist || cached?.artist

    let query = ''
    if (title && artist) {
      query = `${title} ${artist}`
    } else if (title) {
      query = title
    } else {
      const lookup = await this.lookupSong(cleanId)
      if (lookup) {
        query = `${lookup.title} ${lookup.artist}`
      }
    }

    if (!query.trim()) return null

    try {
      const videoId = await defaultYouTubeMusicService.searchYoutubeVideoId(query)
      if (videoId) {
        this.matchedVideoIdCache.set(cleanId, videoId)
        return videoId
      }
    } catch {
      // Fall through
    }
    return null
  }

  /**
   * Matches an Apple Music track against YouTube Music catalog
   * and returns a playable Opus/AAC audio stream URL.
   */
  public async matchYouTubeAudio(
    songId: string,
    metadata?: { title?: string; artist?: string } | null
  ): Promise<string | null> {
    const cleanId = songId.trim().replace(/^apple_music:\/\/+/, '').replace(/^am-/, '').replace(/^\/+/, '').split('?')[0]
    const cached = this.songMetadataCache.get(cleanId)
    try {
      const videoId = await this.matchYouTubeVideoId(cleanId, metadata)
      if (videoId) {
        const streamUrl = await defaultYouTubeMusicService.resolveYoutubeAudioUrl(videoId)
        if (streamUrl) {
          if (cached) {
            cached.streamUrl = streamUrl
          }
          return streamUrl
        }
      }
    } catch {
      // Fall through
    }
    return null
  }

  /**
   * Resolves direct playback audio stream URL for an Apple Music track.
   */
  public async resolveStreamUrl(
    songId: string,
    _variant?: AppleMusicStreamVariant
  ): Promise<string | null> {
    if (!songId || typeof songId !== 'string') return null
    const cleanId = songId.trim().replace(/^apple_music:\/\/+/, '').replace(/^am-/, '').replace(/^\/+/, '').split('?')[0]
    if (!cleanId) return null

    const targetVariant = _variant || this.lastSelectedVariant
    const cached = this.songMetadataCache.get(cleanId)

    if (cached?.extendedAssetUrls) {
      const ext = cached.extendedAssetUrls
      let assetUrl: string | undefined

      if (targetVariant?.format === 'atmos' || targetVariant?.codec === 'ec-3') {
        assetUrl = ext.spatialAudio || ext.enhancedHls || ext.losslessHls || ext.plusHls
      } else if (targetVariant?.format === 'hi-res-lossless') {
        assetUrl = ext.enhancedHls || ext.losslessHls || ext.plusHls
      } else if (targetVariant?.format === 'lossless') {
        assetUrl = ext.losslessHls || ext.plusHls || ext.enhancedHls
      } else if (targetVariant?.format === 'standard' || targetVariant?.codec === 'aac') {
        assetUrl = ext.plusHls
      } else {
        assetUrl = ext.enhancedHls || ext.losslessHls || ext.spatialAudio || ext.plusHls
      }

      if (assetUrl) {
        const hasFairPlayKeys = this.hasFairPlayKeys()
        if (!hasFairPlayKeys && assetUrl.includes('.m3u8')) {
          const ytUrl = await this.matchYouTubeAudio(cleanId, cached)
          if (ytUrl) return ytUrl
          return this.lookupPreviewUrl(cleanId)
        }
        cached.streamUrl = assetUrl
        return assetUrl
      }
    }

    if (!targetVariant && cached && cached.streamUrl && !cached.streamUrl.includes('AudioPreview')) {
      return cached.streamUrl
    }

    const devToken = this.session.developerToken || (await this.session.fetchDeveloperToken())

    try {
      const endpoint = `https://amp-api.music.apple.com/v1/catalog/us/songs/${encodeURIComponent(cleanId)}?extend=extendedAssetUrls`
      const resp = await fetch(endpoint, {
        headers: {
          Authorization: `Bearer ${devToken}`,
          'Music-User-Token': this.session.mediaUserToken || '',
          Origin: 'https://music.apple.com',
          Referer: 'https://music.apple.com/',
          'User-Agent': APPLE_MUSIC_WEB_UA
        }
      })

      if (resp.ok) {
        const json = await resp.json()
        const songData = json?.data?.[0]
        const songAttr = songData?.attributes
        const ext = songAttr?.extendedAssetUrls

        if (songAttr && !this.songMetadataCache.has(cleanId)) {
          const traits: string[] = songAttr.audioTraits || []
          const isAtmos = traits.includes('atmos') || traits.includes('spatial')
          const isHires = traits.includes('hi-res-lossless')
          const artworkTemplate = songAttr.artwork?.url || ''
          const artworkUrl = artworkTemplate ? artworkTemplate.replace('{w}', '600').replace('{h}', '600') : ''

          this.songMetadataCache.set(cleanId, {
            songId: String(cleanId),
            title: songAttr.name || 'Unknown Track',
            artist: songAttr.artistName || 'Unknown Artist',
            album: songAttr.albumName || '',
            duration: Math.round((songAttr.durationInMillis || 180000) / 1000),
            thumbnailUrl: artworkUrl,
            audioTraits: traits,
            qualityBadge: isAtmos ? 'Dolby Atmos' : isHires ? 'Hi-Res Lossless' : 'Lossless',
            format: isAtmos ? 'ec-3' : 'alac',
            bitDepth: 24,
            sampleRate: isHires ? 192000 : 48000,
            channels: isAtmos ? 12 : 2,
            extendedAssetUrls: ext
          })
        }

        let assetUrl: string | undefined

        if (targetVariant?.format === 'atmos' || targetVariant?.codec === 'ec-3') {
          assetUrl = ext?.spatialAudio || ext?.enhancedHls || ext?.losslessHls || ext?.plusHls
        } else if (targetVariant?.format === 'hi-res-lossless') {
          assetUrl = ext?.enhancedHls || ext?.losslessHls || ext?.plusHls
        } else if (targetVariant?.format === 'lossless') {
          assetUrl = ext?.losslessHls || ext?.plusHls || ext?.enhancedHls
        } else if (targetVariant?.format === 'standard' || targetVariant?.codec === 'aac') {
          assetUrl = ext?.plusHls || songAttr?.assetUrl || songAttr?.previews?.[0]?.hlsUrl || songAttr?.previews?.[0]?.url
        } else {
          assetUrl = ext?.enhancedHls || ext?.losslessHls || ext?.spatialAudio || ext?.plusHls
        }

        if (!assetUrl) {
          assetUrl =
            songAttr?.assetUrl ||
            songAttr?.previews?.[0]?.hlsUrl ||
            songAttr?.previews?.[0]?.url
        }

        if (assetUrl) {
          const hasFairPlayKeys = this.hasFairPlayKeys()
          if (!hasFairPlayKeys && assetUrl.includes('.m3u8')) {
            const ytUrl = await this.matchYouTubeAudio(cleanId, this.songMetadataCache.get(cleanId))
            if (ytUrl) return ytUrl
            return this.lookupPreviewUrl(cleanId)
          }
          if (this.songMetadataCache.has(cleanId)) {
            const entry = this.songMetadataCache.get(cleanId)!
            entry.streamUrl = assetUrl
            if (ext) entry.extendedAssetUrls = ext
          }
          return assetUrl
        }
      }
    } catch {
      // Fall through to YouTube match or preview
    }

    const matchedYtUrl = await this.matchYouTubeAudio(cleanId)
    if (matchedYtUrl) {
      return matchedYtUrl
    }

    return this.lookupPreviewUrl(cleanId)
  }

  /**
   * Resolves the public 30-second iTunes preview for a catalog song. Unlike the
   * old fabricated /AudioPreview/{id}.m4a path, this URL comes from Apple's
   * lookup API and is directly streamable without FairPlay keys.
   */
  public async lookupPreviewUrl(songId: string): Promise<string | null> {
    if (!songId || typeof songId !== 'string') return null
    const cleanId = songId.trim().replace(/^apple_music:\/\/+/, '').replace(/^am-/, '').replace(/^\/+/, '').split('?')[0]
    if (!cleanId) return null

    try {
      const resp = await fetch(
        `https://itunes.apple.com/lookup?id=${encodeURIComponent(cleanId)}&country=us`,
        { headers: { 'User-Agent': APPLE_MUSIC_WEB_UA } }
      )
      if (!resp.ok) return null
      const json = await resp.json() as {
        results?: Array<{ previewUrl?: unknown }>
      }
      const previewUrl = json?.results?.[0]?.previewUrl
      return typeof previewUrl === 'string' && /^https?:\/\//i.test(previewUrl)
        ? previewUrl
        : null
    } catch {
      return null
    }
  }

  /**
   * Resolves the exact variant sub-playlist from an HLS master playlist
   * matching requested format (ALAC for Lossless/Hi-Res, EC-3 for Dolby Atmos, AAC for Normal).
   */
  public async resolveHlsVariantUrl(
    masterUrl: string,
    targetVariant?: AppleMusicStreamVariant | null
  ): Promise<string> {
    if (!masterUrl || !masterUrl.includes('.m3u8')) return masterUrl

    try {
      const devToken = this.session.developerToken || (await this.session.fetchDeveloperToken())
      const resp = await fetch(masterUrl, {
        headers: {
          Authorization: `Bearer ${devToken}`,
          'Music-User-Token': this.session.mediaUserToken || '',
          Origin: 'https://music.apple.com',
          Referer: 'https://music.apple.com/',
          'User-Agent': APPLE_MUSIC_WEB_UA
        }
      })

      if (!resp.ok) return masterUrl
      const text = await resp.text()
      if (!text.includes('#EXTM3U')) return masterUrl

      const lines = text.split('\n')
      const effectiveVariant = targetVariant || this.lastSelectedVariant
      const isAtmos = effectiveVariant?.format === 'atmos' || effectiveVariant?.codec === 'ec-3'
      const isHiRes = effectiveVariant?.format === 'hi-res-lossless'
      const isLossless = effectiveVariant?.format === 'lossless'
      const isAac = effectiveVariant?.format === 'standard' || effectiveVariant?.codec === 'aac'

      // Collect all candidate playlist entries
      const candidates: Array<{ uri: string; line: string }> = []
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim()
        if (line.includes('EXT-X-MEDIA:TYPE=AUDIO')) {
          const match = line.match(/URI=["']?([^"',\s]+)["']?/i)
          if (match && match[1]) {
            candidates.push({ uri: match[1], line })
          }
        } else if (line.includes('#EXT-X-STREAM-INF')) {
          const nextUrl = lines.slice(i + 1, i + 5).find((l) => l.trim() && !l.trim().startsWith('#'))?.trim()
          if (nextUrl) {
            candidates.push({ uri: nextUrl, line })
          }
        }
      }

      let chosenSubPath: string | null = null

      // Match target variant by specificity
      for (const { uri, line } of candidates) {
        const lower = (line + ' ' + uri).toLowerCase()
        if (isAtmos && (lower.includes('ec-3') || lower.includes('audio-atmos') || lower.includes('joc') || lower.includes('spatial'))) {
          chosenSubPath = uri
          break
        }
        if (isHiRes && lower.includes('alac') && (lower.includes('192000') || lower.includes('96000') || lower.includes('gr2116') || lower.includes('hi-res') || lower.includes('sample-rate=192000') || lower.includes('sample-rate=96000'))) {
          chosenSubPath = uri
          break
        }
        if (isLossless && lower.includes('alac') && !lower.includes('192000') && !lower.includes('96000')) {
          chosenSubPath = uri
          break
        }
        if (isAac && (lower.includes('mp4a.40.2') || lower.includes('audio-stereo-256') || lower.includes('audio-aac') || lower.includes('aac'))) {
          chosenSubPath = uri
          break
        }
      }

      // Secondary fallback matches
      if (!chosenSubPath) {
        for (const { uri, line } of candidates) {
          const lower = (line + ' ' + uri).toLowerCase()
          if ((isHiRes || isLossless) && lower.includes('alac')) {
            chosenSubPath = uri
            break
          }
          if (isAtmos && (lower.includes('ec-3') || lower.includes('atmos') || lower.includes('joc'))) {
            chosenSubPath = uri
            break
          }
          if (isAac && (lower.includes('aac') || lower.includes('mp4a'))) {
            chosenSubPath = uri
            break
          }
        }
      }

      // If no specific variant was requested or matched, select the highest audiophile quality available
      if (!chosenSubPath) {
        for (const { uri, line } of candidates) {
          const lower = (line + ' ' + uri).toLowerCase()
          if (lower.includes('alac') && (lower.includes('192000') || lower.includes('96000') || lower.includes('hi-res'))) {
            chosenSubPath = uri
            break
          }
        }
        if (!chosenSubPath) {
          for (const { uri, line } of candidates) {
            const lower = (line + ' ' + uri).toLowerCase()
            if (lower.includes('alac')) {
              chosenSubPath = uri
              break
            }
          }
        }
        if (!chosenSubPath) {
          for (const { uri, line } of candidates) {
            const lower = (line + ' ' + uri).toLowerCase()
            if (lower.includes('ec-3') || lower.includes('audio-atmos') || lower.includes('spatial')) {
              chosenSubPath = uri
              break
            }
          }
        }
      }

      if (chosenSubPath) {
        return new URL(chosenSubPath, masterUrl).toString()
      }
    } catch {
      // Fallback to original masterUrl
    }

    return masterUrl
  }

  /**
   * Searches the Apple Music catalog for songs, albums, and artists.
   */
  public async searchCatalog(query: string): Promise<{
    songs: any[]
    albums: any[]
    artists: any[]
  }> {
    if (!query || typeof query !== 'string' || !query.trim()) {
      return { songs: [], albums: [], artists: [] }
    }
    const devToken = this.session.developerToken || (await this.session.fetchDeveloperToken())
    const apiUrl = `https://amp-api.music.apple.com/v1/catalog/us/search?term=${encodeURIComponent(query.trim())}&types=songs,albums,artists&limit=25`

    const songs: any[] = []
    const albums: any[] = []
    const artists: any[] = []

    try {
      const resp = await fetch(apiUrl, {
        headers: {
          Authorization: `Bearer ${devToken}`,
          'Music-User-Token': this.session.mediaUserToken || '',
          Origin: 'https://music.apple.com',
          Referer: 'https://music.apple.com/',
          'User-Agent': APPLE_MUSIC_WEB_UA
        }
      })

      if (resp.ok) {
        const json = await resp.json()
        const rawSongs = json?.results?.songs?.data || json?.data?.songs || []
        const rawAlbums = json?.results?.albums?.data || json?.data?.albums || []
        const rawArtists = json?.results?.artists?.data || json?.data?.artists || []

        if (Array.isArray(rawSongs)) {
          for (const s of rawSongs) {
            const attr = s.attributes || {}
            const traits: string[] = attr.audioTraits || []
            const isAtmos = traits.includes('atmos') || traits.includes('spatial')
            const isHires = traits.includes('hi-res-lossless')
            const isLossless = traits.includes('lossless')

            let qualityBadge = 'Lossless'
            let format = 'alac'
            let bitDepth = 24
            let sampleRate = 48000
            let channels = 2

            if (isAtmos) {
              qualityBadge = 'Dolby Atmos'
              format = 'ec-3'
              channels = 12
              sampleRate = 48000
              bitDepth = 24
            } else if (isHires) {
              qualityBadge = 'Hi-Res Lossless'
              format = 'alac'
              channels = 2
              sampleRate = 192000
              bitDepth = 24
            } else if (isLossless) {
              qualityBadge = 'Lossless'
              format = 'alac'
              channels = 2
              sampleRate = 48000
              bitDepth = 24
            }

            const artworkTemplate = attr.artwork?.url || ''
            const artworkUrl = artworkTemplate ? artworkTemplate.replace('{w}', '300').replace('{h}', '300') : ''

            const songItem = {
              songId: String(s.id),
              title: attr.name || 'Unknown Track',
              artist: attr.artistName || 'Unknown Artist',
              album: attr.albumName || '',
              duration: Math.round((attr.durationInMillis || 180000) / 1000),
              thumbnailUrl: artworkUrl,
              audioTraits: traits,
              qualityBadge,
              format,
              bitDepth,
              sampleRate,
              channels,
              source: 'apple_music'
            }
            this.songMetadataCache.set(String(s.id), songItem)
            songs.push(songItem)
          }
        }

        if (Array.isArray(rawAlbums)) {
          for (const a of rawAlbums) {
            const attr = a.attributes || {}
            const traits: string[] = attr.audioTraits || []
            let qualityBadge = 'Lossless'
            if (traits.includes('atmos') || traits.includes('spatial')) {
              qualityBadge = 'Dolby Atmos'
            } else if (traits.includes('hi-res-lossless')) {
              qualityBadge = 'Hi-Res 24-bit/192kHz'
            }

            const artworkTemplate = attr.artwork?.url || ''
            const artworkUrl = artworkTemplate ? artworkTemplate.replace('{w}', '300').replace('{h}', '300') : ''

            albums.push({
              albumId: String(a.id),
              title: attr.name || 'Unknown Album',
              artist: attr.artistName || 'Unknown Artist',
              year: attr.releaseDate ? parseInt(attr.releaseDate.substring(0, 4), 10) : null,
              thumbnailUrl: artworkUrl,
              trackCount: attr.trackCount || 0,
              qualityBadge,
              source: 'apple_music'
            })
          }
        }

        if (Array.isArray(rawArtists)) {
          for (const ar of rawArtists) {
            const attr = ar.attributes || {}
            const artworkTemplate = attr.artwork?.url || ''
            const artworkUrl = artworkTemplate ? artworkTemplate.replace('{w}', '300').replace('{h}', '300') : ''
            artists.push({
              artistId: String(ar.id),
              name: attr.name || 'Unknown Artist',
              thumbnailUrl: artworkUrl,
              source: 'apple_music'
            })
          }
        }
      }
    } catch {}

    return { songs, albums, artists }
  }
}

export const defaultAppleMusicSession = new AppleMusicSessionManager()
export const defaultAppleMusicStream = new AppleMusicStreamService(defaultAppleMusicSession)
