import { app, BrowserWindow, ipcMain, screen, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'
import { join } from 'path'
import type { MiniPlayerCommand, MiniPlayerSnapshot } from '../../types/miniPlayer'
import type { LyricsPopoutCommand, LyricsPopoutSnapshot } from '../../types/lyricsPopout'
import {
  DEFAULT_JAMEWI_PREFS,
  JAMEWI_GEOMETRY,
  type JamewiPrefs,
  type JamewiRuntimeState
} from '../../types/jamewi'
import { loadJamewiPrefs, normalizeJamewiPrefs, saveJamewiPrefs } from './jamewiPrefs'

interface Options {
  getMainWindow(): BrowserWindow | null
  openAstra(): void
  sendCommand(command: MiniPlayerCommand): void
  sendLyricsCommand(command: LyricsPopoutCommand): void
  preload: string
  rendererFile: string
  rendererUrl?: string
}

export class JamewiController {
  private options: Options
  private prefs: JamewiPrefs = { ...DEFAULT_JAMEWI_PREFS }
  private window: BrowserWindow | null = null
  private snapshot: MiniPlayerSnapshot | null = null
  private lyricsSnapshot: LyricsPopoutSnapshot | null = null
  private minimized = false
  private error: string | null = null
  private disposed = false
  private listening = false
  private writes: Promise<unknown> = Promise.resolve()

  constructor(options: Options) {
    this.options = options
    this.registerIpc()
  }

  private get prefsPath(): string {
    return join(app.getPath('userData'), 'jamewi-island.json')
  }

  get state(): JamewiRuntimeState {
    return {
      prefs: { ...this.prefs },
      isOpen: Boolean(this.window && !this.window.isDestroyed()),
      minimized: this.minimized,
      error: this.error
    }
  }

  async initialize(): Promise<void> {
    this.prefs = await loadJamewiPrefs(this.prefsPath)
    this.reconcile()
  }

  private publishState(): void {
    const next = this.state
    const main = this.options.getMainWindow()
    if (main && !main.isDestroyed()) {
      main.webContents.send('jamewi:state', next)
    }
    if (this.window && !this.window.isDestroyed()) {
      this.window.webContents.send('jamewi:state', next)
    }
  }

  publishSnapshot(snapshot: MiniPlayerSnapshot): void {
    this.snapshot = snapshot
    if (this.window && !this.window.isDestroyed()) {
      this.window.webContents.send('jamewi:snapshot', snapshot)
    }
  }

  publishLyricsSnapshot(snapshot: LyricsPopoutSnapshot): void {
    this.lyricsSnapshot = snapshot
    if (this.window && !this.window.isDestroyed()) {
      this.window.webContents.send('jamewi:lyricsSnapshot', snapshot)
    }
  }

  private getTopCenterBounds(): { x: number; y: number; width: number; height: number } {
    const display = screen.getPrimaryDisplay()
    const area = display.bounds
    const width = Math.min(JAMEWI_GEOMETRY.windowWidth, area.width)
    const height = Math.min(JAMEWI_GEOMETRY.windowHeight, area.height)
    const x = Math.round(area.x + (area.width - width) / 2)
    const y = Math.round(area.y)
    return { x, y, width, height }
  }

  private positionWindow(): void {
    if (!this.window || this.window.isDestroyed()) return
    this.window.setBounds(this.getTopCenterBounds(), false)
  }

  private onDisplayChange = (): void => {
    this.positionWindow()
  }

  private observeDisplays(enabled: boolean): void {
    if (enabled === this.listening) return
    this.listening = enabled
    const method = enabled ? 'on' : 'removeListener'
    screen[method]('display-added', this.onDisplayChange)
    screen[method]('display-removed', this.onDisplayChange)
    screen[method]('display-metrics-changed', this.onDisplayChange)
  }

  private closeWindow(): void {
    const win = this.window
    this.window = null
    this.minimized = false
    if (win && !win.isDestroyed()) {
      win.destroy()
    }
    this.publishState()
  }

  reconcile(): void {
    if (this.disposed) return
    this.observeDisplays(this.prefs.enabled)
    if (!this.prefs.enabled || !this.options.getMainWindow()) {
      this.closeWindow()
      return
    }
    if (this.window && !this.window.isDestroyed()) {
      if (this.prefs.alwaysOnTop) {
        this.window.setAlwaysOnTop(true, 'screen-saver')
      } else {
        this.window.setAlwaysOnTop(false)
      }
      this.positionWindow()
      this.publishState()
      return
    }

    const bounds = this.getTopCenterBounds()
    const win = new BrowserWindow({
      ...bounds,
      title: 'JAMeWi Dynamic Island',
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      show: false,
      hasShadow: false,
      roundedCorners: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: this.prefs.alwaysOnTop,
      focusable: false,
      webPreferences: {
        preload: this.options.preload,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
        backgroundThrottling: false
      }
    })

    this.window = win
    this.error = null
    if (this.prefs.alwaysOnTop) {
      win.setAlwaysOnTop(true, 'screen-saver')
    }
    win.setVisibleOnAllWorkspaces?.(true, { visibleOnFullScreen: true })
    win.setIgnoreMouseEvents(true, { forward: true })
    win.on('page-title-updated', (event) => {
      event.preventDefault()
      win.setTitle('JAMeWi Dynamic Island')
    })
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-navigate', (event) => event.preventDefault())
    win.webContents.on('render-process-gone', () => {
      if (this.window !== win) return
      this.error = 'The JAMeWi Dynamic Island stopped unexpectedly.'
      this.closeWindow()
    })
    win.on('closed', () => {
      if (this.window === win) {
        this.window = null
        this.publishState()
      }
    })

    const loading = this.options.rendererUrl
      ? win.loadURL(`${this.options.rendererUrl}?window=jamewi`)
      : win.loadFile(this.options.rendererFile, { query: { window: 'jamewi' } })

    void loading.catch((err) => {
      console.warn('[jamewi] Load failed:', err)
      if (this.window === win) {
        this.error = 'Could not load JAMeWi Dynamic Island view.'
        this.closeWindow()
      }
    })
    this.publishState()
  }

  mainWindowClosed(): void {
    this.snapshot = null
    this.lyricsSnapshot = null
    this.closeWindow()
  }

  dispose(): void {
    this.disposed = true
    this.observeDisplays(false)
    this.closeWindow()
  }

  private allowed(event: IpcMainEvent | IpcMainInvokeEvent, source: 'main' | 'jamewi' | 'either'): boolean {
    return (
      (source !== 'jamewi' && event.sender === this.options.getMainWindow()?.webContents) ||
      (source !== 'main' && event.sender === this.window?.webContents)
    )
  }

  private updatePrefs(patch: unknown): Promise<JamewiRuntimeState> {
    const operation = this.writes.catch(() => {}).then(async () => {
      const next = normalizeJamewiPrefs({
        ...this.prefs,
        ...(patch && typeof patch === 'object' ? patch : {})
      })
      await saveJamewiPrefs(this.prefsPath, next)
      this.prefs = next
      this.error = null
      this.reconcile()
      return this.state
    })
    this.writes = operation
    return operation
  }

  private registerIpc(): void {
    ipcMain.handle('jamewi:getState', (event) => {
      if (!this.allowed(event, 'either')) throw new Error('Invalid jamewi sender')
      return this.state
    })

    ipcMain.handle('jamewi:setPrefs', (event, patch: unknown) => {
      if (!this.allowed(event, 'either')) throw new Error('Invalid jamewi sender')
      return this.updatePrefs(patch)
    })

    ipcMain.handle('jamewi:toggle', (event) => {
      if (!this.allowed(event, 'main')) throw new Error('Invalid jamewi sender')
      return this.updatePrefs({ enabled: !this.prefs.enabled })
    })

    ipcMain.handle('jamewi:getSnapshot', (event) => {
      if (!this.allowed(event, 'jamewi')) return null
      return this.snapshot
    })

    ipcMain.handle('jamewi:getLyricsSnapshot', (event) => {
      if (!this.allowed(event, 'jamewi')) return null
      return this.lyricsSnapshot
    })

    ipcMain.on('jamewi:publishLyricsSnapshot', (event, snapshot: LyricsPopoutSnapshot) => {
      if (!this.allowed(event, 'main')) return
      this.publishLyricsSnapshot(snapshot)
    })

    ipcMain.on('jamewi:ready', (event) => {
      if (!this.allowed(event, 'jamewi') || !this.window || this.window.isDestroyed()) return
      this.window.showInactive()
      this.positionWindow()
      this.publishState()
      if (this.snapshot) this.window.webContents.send('jamewi:snapshot', this.snapshot)
      if (this.lyricsSnapshot) this.window.webContents.send('jamewi:lyricsSnapshot', this.lyricsSnapshot)
    })

    ipcMain.on('jamewi:setInteractive', (event, interactive: unknown) => {
      if (!this.allowed(event, 'jamewi') || !this.window || this.window.isDestroyed()) return
      if (typeof interactive !== 'boolean') return
      this.window.setIgnoreMouseEvents(!interactive, { forward: true })
    })

    ipcMain.on('jamewi:setMinimized', (event, minimized: unknown) => {
      if (!this.allowed(event, 'either') || typeof minimized !== 'boolean') return
      this.minimized = minimized
      this.publishState()
    })

    ipcMain.on('jamewi:openAstra', (event) => {
      if (!this.allowed(event, 'jamewi')) return
      this.options.openAstra()
    })

    ipcMain.on('jamewi:command', (event, command: MiniPlayerCommand) => {
      if (!this.allowed(event, 'jamewi') || !command || typeof command !== 'object') return
      if (['togglePlay', 'toggleMute', 'playNext', 'playPrevious'].includes(command.type)) {
        this.options.sendCommand({ type: command.type } as MiniPlayerCommand)
      } else if (command.type === 'seek' && Number.isFinite(command.time)) {
        this.options.sendCommand({ type: 'seek', time: Math.max(0, Math.min(this.snapshot?.duration ?? 0, command.time)) })
      } else if (command.type === 'setVolume' && Number.isFinite(command.volume)) {
        this.options.sendCommand({ type: 'setVolume', volume: Math.max(0, Math.min(1, command.volume)) })
      }
    })

    ipcMain.on('jamewi:lyricsCommand', (event, command: LyricsPopoutCommand) => {
      if (!this.allowed(event, 'jamewi') || !command || typeof command !== 'object') return
      if (command.type === 'refresh') {
        this.options.sendLyricsCommand({ type: 'refresh' })
      } else if (command.type === 'seek' && Number.isFinite(command.time)) {
        this.options.sendLyricsCommand({ type: 'seek', time: Math.max(0, command.time) })
      }
    })
  }
}
