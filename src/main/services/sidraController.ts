import {
  app,
  BrowserWindow,
  ipcMain,
  session,
  shell,
  webFrameMain,
  type IpcMainEvent,
  type IpcMainInvokeEvent
} from 'electron'
import { readFile } from 'fs/promises'
import { join } from 'path'
import {
  DEFAULT_SIDRA_PREFS,
  EMPTY_SIDRA_PLAYER_SNAPSHOT,
  MusicKitPlaybackState,
  type SidraPlayerSnapshot,
  type SidraPrefs,
  type SidraReceiveChannel,
  type SidraRuntimeCapabilities,
  type SidraRuntimeState,
  type SidraSendChannel,
  type SidraServiceId
} from '../../types/sidra'
import {
  allServices,
  AUTH_FRAME_HOSTS,
  buildChromeUserAgent,
  buildServiceLaunchUrl,
  buildSongUrl,
  extractRelativeServicePath,
  extractStorefrontFromUrl,
  getService,
  isAllowedNavigationUrl,
  isAllowedServiceUrl,
  isMusicServiceId,
  sanitizeCapabilitiesPayload,
  sanitizeNowPlayingPayload,
  sanitizeTimedMetadataPayload,
  validatePlaybackCommand
} from '../../shared/sidra/musicService'
import { loadSidraPrefs, normalizeSidraPrefs, saveSidraPrefs } from './sidraPrefs'
import {
  detectSidraRuntimeCapabilities,
  type ElectronComponentsLike,
  type VmpStatusRecord
} from './sidraRuntime'
import {
  buildSidraAuthFrameScript,
  buildSidraMusicKitHookScript,
  buildSidraNavBarScript,
  SIDRA_FAST_PLAYLIST_QUEUE_SCRIPT,
  SIDRA_STYLE_FIX_CSS
} from './sidraScripts'

interface SidraControllerOptions {
  getMainWindow(): BrowserWindow | null
  preload: string
}

const APPLE_PARTITION = 'persist:apple_music_auth'

export class SidraAppleMusicController {
  private readonly options: SidraControllerOptions
  private window: BrowserWindow | null = null
  private prefs: SidraPrefs = { ...DEFAULT_SIDRA_PREFS }
  private player: SidraPlayerSnapshot = { ...EMPTY_SIDRA_PLAYER_SNAPSHOT }
  private capabilities: SidraRuntimeCapabilities
  private error: string | null = null
  private docGeneration = 0
  private openEpoch = 0
  private disposed = false
  private sessionPrepared = false
  private openingPromise: Promise<SidraRuntimeState> | null = null
  private writes: Promise<unknown> = Promise.resolve()
  private readonly userAgent: string
  private readonly authFrameScript: string
  private readonly navBarScript: string
  private readonly sendListeners: Array<[SidraSendChannel, (event: IpcMainEvent, data?: unknown, gen?: unknown) => void]> = []

  constructor(options: SidraControllerOptions) {
    this.options = options
    this.userAgent = buildChromeUserAgent(process.platform, process.versions.chrome)
    this.authFrameScript = buildSidraAuthFrameScript()
    this.navBarScript = buildSidraNavBarScript()
    this.capabilities = detectSidraRuntimeCapabilities({
      electronVersion: process.versions.electron,
      chromeVersion: process.versions.chrome,
      platform: process.platform,
      components: this.getElectronComponents(),
      vmpStatus: null
    })
    this.registerIpc()
  }

  private get prefsPath(): string {
    return join(app.getPath('userData'), 'sidra-prefs.json')
  }

  private getElectronComponents(): ElectronComponentsLike | null {
    try {
      // CastLabs Electron (+wvcus) exposes `components`; stock Electron does not.
      const electronMod = require('electron') as { components?: ElectronComponentsLike }
      return electronMod.components ?? null
    } catch {
      return null
    }
  }

  private async loadVmpStatus(): Promise<VmpStatusRecord | null> {
    const candidates = [
      join(process.resourcesPath ?? '', 'sidra-vmp-status.json'),
      join(app.getAppPath(), 'resources', 'sidra-vmp-status.json')
    ]
    for (const candidate of candidates) {
      try {
        const raw = await readFile(candidate, 'utf8')
        const parsed = JSON.parse(raw) as VmpStatusRecord
        if (parsed && typeof parsed === 'object') return parsed
      } catch {
        // Optional file; unsigned builds simply omit it.
      }
    }
    return null
  }

  get state(): SidraRuntimeState {
    return {
      isOpen: Boolean(this.window && !this.window.isDestroyed()),
      prefs: { ...this.prefs },
      capabilities: { ...this.capabilities },
      player: {
        ...this.player,
        capabilities: { ...this.player.capabilities },
        nowPlaying: this.player.nowPlaying ? { ...this.player.nowPlaying } : null,
        timedMetadata: this.player.timedMetadata ? { ...this.player.timedMetadata } : null
      },
      error: this.error
    }
  }

  async initialize(): Promise<void> {
    this.prefs = await loadSidraPrefs(this.prefsPath)
    const components = this.getElectronComponents()
    if (components && typeof components.whenReady === 'function') {
      try {
        await components.whenReady()
      } catch (err) {
        this.error = err instanceof Error ? err.message : 'Widevine CDM initialization failed.'
      }
    }
    const vmpStatus = await this.loadVmpStatus()
    this.capabilities = detectSidraRuntimeCapabilities({
      electronVersion: process.versions.electron,
      chromeVersion: process.versions.chrome,
      platform: process.platform,
      components,
      vmpStatus
    })
    this.publishState()
  }

  private publishState(): void {
    const main = this.options.getMainWindow()
    if (main && !main.isDestroyed()) {
      main.webContents.send('sidra:state', this.state)
    }
  }

  private persistPrefs(): void {
    const snapshot = { ...this.prefs }
    this.writes = this.writes
      .then(() => saveSidraPrefs(this.prefsPath, snapshot))
      .catch(() => {})
  }

  private async prepareSession(): Promise<void> {
    if (this.sessionPrepared) return
    this.sessionPrepared = true
    const ses = session.fromPartition(APPLE_PARTITION)
    ses.setUserAgent(this.userAgent)
    const urlFilters = allServices().map((svc) => `${svc.origin}/*`)
    ses.webRequest.onBeforeSendHeaders({ urls: urlFilters }, (details, callback) => {
      const ua = details.requestHeaders['User-Agent']
      if (ua && ua !== this.userAgent) {
        details.requestHeaders['User-Agent'] = this.userAgent
      }
      callback({ requestHeaders: details.requestHeaders })
    })
    try {
      await ses.clearData({
        dataTypes: ['serviceWorkers', 'cache'],
        origins: allServices().map((svc) => svc.origin)
      })
    } catch {
      // Non-fatal if cache clear is unavailable.
    }
  }

  private updateTaskbarProgress(): void {
    if (process.platform !== 'win32' || !this.window || this.window.isDestroyed()) return
    const durationMs = this.player.nowPlaying?.durationInMillis
    const durationUs = this.player.capabilities.durationUs ?? (durationMs ? durationMs * 1000 : null)
    if (
      this.player.state === MusicKitPlaybackState.Playing ||
      this.player.state === MusicKitPlaybackState.Paused
    ) {
      if (durationUs && durationUs > 0 && Number.isFinite(this.player.positionUs)) {
        const ratio = Math.max(0, Math.min(1, this.player.positionUs / durationUs))
        this.window.setProgressBar(ratio, {
          mode: this.player.state === MusicKitPlaybackState.Paused ? 'paused' : 'normal'
        })
        return
      }
    }
    this.window.setProgressBar(-1)
  }

  private resetPlayerForDocument(): void {
    this.player = {
      ...EMPTY_SIDRA_PLAYER_SNAPSHOT,
      volume: this.player.volume,
      repeatMode: this.player.repeatMode,
      shuffleMode: this.player.shuffleMode
    }
    this.updateTaskbarProgress()
    this.publishState()
  }

  private isTrustedSender(event: IpcMainEvent, generation?: unknown, requireGeneration = true): boolean {
    if (!this.window || this.window.isDestroyed()) return false
    if (event.sender !== this.window.webContents) return false
    if (event.senderFrame !== this.window.webContents.mainFrame) return false
    if (requireGeneration && generation !== this.docGeneration) return false
    return true
  }

  private async injectScripts(win: BrowserWindow): Promise<void> {
    if (win.isDestroyed()) return
    const currentUrl = win.webContents.getURL()
    if (!isAllowedNavigationUrl(currentUrl)) return
    try {
      await win.webContents.insertCSS(SIDRA_STYLE_FIX_CSS)
    } catch {
      // Non-fatal
    }
    try {
      win.webContents.setZoomFactor(this.prefs.zoomFactor)
    } catch {
      // Non-fatal
    }
    try {
      const hookScript = buildSidraMusicKitHookScript(
        this.docGeneration,
        allServices().map((svc) => svc.host)
      )
      await win.webContents.executeJavaScript(hookScript)
    } catch {
      // Non-fatal
    }
    if (this.prefs.fastPlaylistQueue) {
      try {
        await win.webContents.executeJavaScript('window.__sidraFastQueueDisabled = false;')
        await win.webContents.executeJavaScript(SIDRA_FAST_PLAYLIST_QUEUE_SCRIPT)
      } catch {
        // Non-fatal
      }
    } else {
      try {
        await win.webContents.executeJavaScript('window.__sidraFastQueueDisabled = true;')
      } catch {
        // Non-fatal
      }
    }
    try {
      await win.webContents.executeJavaScript(this.navBarScript)
    } catch {
      // Non-fatal
    }
  }

  private trackNavigationUrl(url: string): void {
    const sf = extractStorefrontFromUrl(url)
    let dirty = false
    if (sf) {
      if (sf.storefront !== this.prefs.storefront) {
        this.prefs.storefront = sf.storefront
        dirty = true
      }
      if (sf.language && sf.language !== this.prefs.language) {
        this.prefs.language = sf.language
        dirty = true
      }
    }
    const rel = extractRelativeServicePath(url)
    if (rel) {
      if (rel.serviceId === 'music' && rel.path !== this.prefs.lastPageMusic) {
        this.prefs.lastPageMusic = rel.path
        dirty = true
      } else if (rel.serviceId === 'classical' && rel.path !== this.prefs.lastPageClassical) {
        this.prefs.lastPageClassical = rel.path
        dirty = true
      }
    }
    if (dirty) {
      this.persistPrefs()
      this.publishState()
    }
  }

  private createWindow(): BrowserWindow {
    const service = getService(this.prefs.service)
    const win = new BrowserWindow({
      width: 1220,
      height: 780,
      minWidth: 820,
      minHeight: 540,
      title: `${service.displayName} (Sidra Web Player)`,
      autoHideMenuBar: true,
      backgroundColor: '#0f0f12',
      show: true,
      webPreferences: {
        partition: APPLE_PARTITION,
        preload: this.options.preload,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        spellcheck: false,
        plugins: true
      }
    })

    win.webContents.on('will-navigate', (event, url) => {
      if (!isAllowedNavigationUrl(url)) {
        event.preventDefault()
      }
    })

    win.webContents.on('did-navigate', (_event, url) => {
      this.docGeneration += 1
      this.resetPlayerForDocument()
      this.trackNavigationUrl(url)
    })

    win.webContents.on('did-navigate-in-page', (_event, url, isMainFrame) => {
      if (!isMainFrame) return
      this.trackNavigationUrl(url)
      void this.injectScripts(win)
    })

    win.webContents.on('did-finish-load', () => {
      void this.injectScripts(win)
    })

    win.webContents.on('did-frame-finish-load', (_event, isMainFrame, processId, routingId) => {
      if (isMainFrame) return
      const frame = webFrameMain.fromId(processId, routingId)
      if (!frame) return
      try {
        const host = new URL(frame.url).hostname
        if (!AUTH_FRAME_HOSTS.has(host)) return
        void frame.executeJavaScript(this.authFrameScript).catch(() => {})
      } catch {
        // Ignore malformed frame URLs
      }
    })

    win.webContents.on('will-prevent-unload', (event) => {
      event.preventDefault()
    })

    win.webContents.setWindowOpenHandler(({ url }) => {
      try {
        const parsed = new URL(url)
        if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
          void shell.openExternal(parsed.href)
        }
      } catch {
        // Ignore invalid URLs
      }
      return { action: 'deny' }
    })

    win.on('closed', () => {
      if (this.window === win) {
        this.window = null
        this.docGeneration += 1
        this.resetPlayerForDocument()
      }
    })

    return win
  }

  private resolveLaunchUrl(serviceId: SidraServiceId, explicitUrl?: string): string {
    if (explicitUrl && isAllowedServiceUrl(explicitUrl)) {
      return explicitUrl
    }
    return buildServiceLaunchUrl({
      serviceId,
      storefront: this.prefs.storefront,
      startPageId: serviceId === 'music' ? this.prefs.startPageMusic : this.prefs.startPageClassical,
      language: this.prefs.language,
      lastPath: serviceId === 'music' ? this.prefs.lastPageMusic : this.prefs.lastPageClassical
    })
  }

  async open(options?: { url?: string; service?: SidraServiceId }): Promise<SidraRuntimeState> {
    if (this.disposed) return this.state
    if (this.openingPromise) {
      await this.openingPromise
      if (this.disposed) return this.state
      if (!options?.url && !options?.service) {
        if (this.window && !this.window.isDestroyed()) {
          if (this.window.isMinimized()) this.window.restore()
          this.window.show()
          this.window.focus()
        }
        return this.state
      }
    }

    const run = async (): Promise<SidraRuntimeState> => {
      const myEpoch = this.openEpoch
      this.error = null
      if (options?.service && isMusicServiceId(options.service)) {
        this.prefs.service = options.service
        this.persistPrefs()
      }
      await this.prepareSession()
      if (this.disposed || myEpoch !== this.openEpoch) return this.state

      const targetUrl = this.resolveLaunchUrl(this.prefs.service, options?.url)
      if (this.window && !this.window.isDestroyed()) {
        const existing = this.window
        if (existing.isMinimized()) existing.restore()
        existing.show()
        existing.focus()
        if (options?.url || options?.service) {
          existing.setTitle(`${getService(this.prefs.service).displayName} (Sidra Web Player)`)
          await existing.loadURL(targetUrl, { userAgent: this.userAgent }).catch((err) => {
            if (!this.disposed && myEpoch === this.openEpoch && this.window === existing && !existing.isDestroyed()) {
              this.error = err instanceof Error ? err.message : 'Failed to load Apple Music.'
            }
          })
        }
        this.publishState()
        return this.state
      }

      const win = this.createWindow()
      this.window = win
      await win.loadURL(targetUrl, { userAgent: this.userAgent }).catch((err) => {
        if (!this.disposed && myEpoch === this.openEpoch && this.window === win && !win.isDestroyed()) {
          this.error = err instanceof Error ? err.message : 'Failed to load Apple Music.'
        }
      })
      this.publishState()
      return this.state
    }

    const promise = run()
    this.openingPromise = promise
    try {
      return await promise
    } finally {
      if (this.openingPromise === promise) {
        this.openingPromise = null
      }
    }
  }

  async close(): Promise<SidraRuntimeState> {
    this.openEpoch += 1
    this.docGeneration += 1
    this.error = null
    const win = this.window
    this.window = null
    if (win && !win.isDestroyed()) {
      win.close()
    }
    this.resetPlayerForDocument()
    return this.state
  }

  async openTrack(songId: string): Promise<SidraRuntimeState> {
    const url = buildSongUrl(songId, this.prefs.storefront)
    if (!url) {
      this.error = 'Invalid Apple Music song identifier.'
      this.publishState()
      return this.state
    }
    if (this.window && !this.window.isDestroyed() && this.player.hookReadyUrl) {
      try {
        const readyOrigin = new URL(this.player.hookReadyUrl).origin
        if (readyOrigin === 'https://music.apple.com') {
          this.window.show()
          this.window.focus()
          this.sendCommand('player:openUri', url)
          return this.state
        }
      } catch {
        // Fall through to full navigation.
      }
    }
    return this.open({ service: 'music', url })
  }

  async switchService(serviceId: SidraServiceId): Promise<SidraRuntimeState> {
    if (!isMusicServiceId(serviceId)) return this.state
    this.prefs.service = serviceId
    this.persistPrefs()
    if (this.window && !this.window.isDestroyed()) {
      const win = this.window
      const myEpoch = this.openEpoch
      this.error = null
      win.setTitle(`${getService(serviceId).displayName} (Sidra Web Player)`)
      const targetUrl = this.resolveLaunchUrl(serviceId)
      await win.loadURL(targetUrl, { userAgent: this.userAgent }).catch((err) => {
        if (!this.disposed && myEpoch === this.openEpoch && this.window === win && !win.isDestroyed()) {
          this.error = err instanceof Error ? err.message : 'Failed to switch Apple Music service.'
        }
      })
    }
    this.publishState()
    return this.state
  }

  async setPrefs(patch: Partial<SidraPrefs>): Promise<SidraRuntimeState> {
    const prevFastQueue = this.prefs.fastPlaylistQueue
    this.prefs = normalizeSidraPrefs({ ...this.prefs, ...patch })
    if (this.window && !this.window.isDestroyed()) {
      this.window.webContents.setZoomFactor(this.prefs.zoomFactor)
      if (this.prefs.fastPlaylistQueue !== prevFastQueue) {
        try {
          if (this.prefs.fastPlaylistQueue) {
            await this.window.webContents.executeJavaScript('window.__sidraFastQueueDisabled = false;')
            await this.window.webContents.executeJavaScript(SIDRA_FAST_PLAYLIST_QUEUE_SCRIPT)
          } else {
            await this.window.webContents.executeJavaScript('window.__sidraFastQueueDisabled = true;')
          }
        } catch {
          // Non-fatal if page is still loading
        }
      }
    }
    this.persistPrefs()
    this.publishState()
    return this.state
  }

  sendCommand(channel: SidraReceiveChannel, ...args: unknown[]): boolean {
    const validated = validatePlaybackCommand(channel, args)
    if (!validated) return false
    if (!this.window || this.window.isDestroyed()) return false
    this.window.webContents.send(validated.channel, ...validated.args)
    return true
  }

  private registerHookListener(
    channel: SidraSendChannel,
    handler: (event: IpcMainEvent, data?: unknown, generation?: unknown) => void
  ): void {
    this.sendListeners.push([channel, handler])
    ipcMain.on(channel, handler)
  }

  private registerIpc(): void {
    this.registerHookListener('hookReady', (event, generation) => {
      if (!this.isTrustedSender(event, generation, true)) return
      const url = event.senderFrame?.url
      if (typeof url === 'string' && isAllowedServiceUrl(url)) {
        this.player.hookReadyUrl = url
        this.publishState()
      }
    })

    this.registerHookListener('playbackStateDidChange', (event, data, generation) => {
      if (!this.isTrustedSender(event, generation, true)) return
      if (!data || typeof data !== 'object' || Array.isArray(data)) return
      const record = data as { state?: unknown }
      if (typeof record.state !== 'number' || !Number.isInteger(record.state)) return
      this.player.state = record.state
      this.player.isPlaying = record.state === MusicKitPlaybackState.Playing
      this.updateTaskbarProgress()
      this.publishState()
    })

    this.registerHookListener('nowPlayingItemDidChange', (event, data, generation) => {
      if (!this.isTrustedSender(event, generation, true)) return
      if (data === null) {
        this.player.nowPlaying = null
        this.player.timedMetadata = null
        this.updateTaskbarProgress()
        this.publishState()
        return
      }
      const sanitized = sanitizeNowPlayingPayload(data)
      if (!sanitized) return
      this.player.nowPlaying = sanitized
      this.player.timedMetadata = null
      this.updateTaskbarProgress()
      this.publishState()
    })

    this.registerHookListener('timedMetadataDidChange', (event, data, generation) => {
      if (!this.isTrustedSender(event, generation, true)) return
      if (data === null) {
        if (this.player.timedMetadata !== null) {
          this.player.timedMetadata = null
          this.publishState()
        }
        return
      }
      const sanitized = sanitizeTimedMetadataPayload(data)
      if (!sanitized) return
      this.player.timedMetadata = sanitized
      this.publishState()
    })

    this.registerHookListener('playbackCapabilitiesDidChange', (event, data, generation) => {
      if (!this.isTrustedSender(event, generation, true)) return
      const sanitized = sanitizeCapabilitiesPayload(data)
      if (!sanitized) return
      this.player.capabilities = sanitized
      this.publishState()
    })

    this.registerHookListener('playbackTimeDidChange', (event, data, generation) => {
      if (!this.isTrustedSender(event, generation, true)) return
      if (typeof data !== 'number' || !Number.isFinite(data) || data < 0) return
      this.player.positionUs = data
      this.updateTaskbarProgress()
      this.publishState()
    })

    this.registerHookListener('repeatModeDidChange', (event, data, generation) => {
      if (!this.isTrustedSender(event, generation, true)) return
      if (data === null || data === 0 || data === 1 || data === 2) {
        this.player.repeatMode = data
        this.publishState()
      }
    })

    this.registerHookListener('shuffleModeDidChange', (event, data, generation) => {
      if (!this.isTrustedSender(event, generation, true)) return
      if (data === null || data === 0 || data === 1) {
        this.player.shuffleMode = data
        this.publishState()
      }
    })

    this.registerHookListener('volumeDidChange', (event, data, generation) => {
      if (!this.isTrustedSender(event, generation, true)) return
      if (data === null || (typeof data === 'number' && Number.isFinite(data) && data >= 0 && data <= 1)) {
        this.player.volume = data
        this.publishState()
      }
    })

    this.registerHookListener('playbackStopped', (event, _data, generation) => {
      if (!this.isTrustedSender(event, generation, true)) return
      this.player.isPlaying = false
      this.player.state = MusicKitPlaybackState.Stopped
      this.updateTaskbarProgress()
      this.publishState()
    })

    this.registerHookListener('queueDidChange', (event, _data, generation) => {
      if (!this.isTrustedSender(event, generation, true)) return
    })

    this.registerHookListener('nav:back', (event) => {
      if (!this.isTrustedSender(event, undefined, false)) return
      if (this.window?.webContents.navigationHistory.canGoBack()) {
        this.window.webContents.navigationHistory.goBack()
      }
    })

    this.registerHookListener('nav:forward', (event) => {
      if (!this.isTrustedSender(event, undefined, false)) return
      if (this.window?.webContents.navigationHistory.canGoForward()) {
        this.window.webContents.navigationHistory.goForward()
      }
    })

    this.registerHookListener('nav:reload', (event) => {
      if (!this.isTrustedSender(event, undefined, false)) return
      this.window?.webContents.reload()
    })

    const assertMainSender = (event: IpcMainInvokeEvent): void => {
      const main = this.options.getMainWindow()
      if (!main || main.isDestroyed() || event.sender !== main.webContents) {
        throw new Error('Invalid sidra sender')
      }
    }

    ipcMain.handle('sidra:getState', (event) => {
      assertMainSender(event)
      return this.state
    })
    ipcMain.handle('sidra:open', (event, options?: unknown) => {
      assertMainSender(event)
      const safeOptions = options && typeof options === 'object' && !Array.isArray(options)
        ? {
            url: typeof (options as { url?: unknown }).url === 'string' ? (options as { url: string }).url : undefined,
            service: isMusicServiceId((options as { service?: unknown }).service)
              ? (options as { service: SidraServiceId }).service
              : undefined
          }
        : undefined
      return this.open(safeOptions)
    })
    ipcMain.handle('sidra:close', (event) => {
      assertMainSender(event)
      return this.close()
    })
    ipcMain.handle('sidra:openTrack', (event, songId: unknown) => {
      assertMainSender(event)
      if (typeof songId !== 'string') return this.state
      return this.openTrack(songId)
    })
    ipcMain.handle('sidra:switchService', (event, service: unknown) => {
      assertMainSender(event)
      if (!isMusicServiceId(service)) return this.state
      return this.switchService(service)
    })
    ipcMain.handle('sidra:setPrefs', (event, patch: unknown) => {
      assertMainSender(event)
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return this.state
      return this.setPrefs(patch as Partial<SidraPrefs>)
    })
    ipcMain.handle('sidra:command', (event, channel: unknown, ...args: unknown[]) => {
      assertMainSender(event)
      return this.sendCommand(channel as SidraReceiveChannel, ...args)
    })
  }

  dispose(): void {
    this.disposed = true
    this.openEpoch += 1
    for (const [channel, listener] of this.sendListeners) {
      ipcMain.removeListener(channel, listener)
    }
    this.sendListeners.length = 0
    for (const channel of [
      'sidra:getState',
      'sidra:open',
      'sidra:close',
      'sidra:openTrack',
      'sidra:switchService',
      'sidra:setPrefs',
      'sidra:command'
    ]) {
      ipcMain.removeHandler(channel)
    }
    const win = this.window
    this.window = null
    if (win && !win.isDestroyed()) {
      win.destroy()
    }
  }
}
