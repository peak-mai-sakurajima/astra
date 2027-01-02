import { create } from 'zustand'
import {
  APPLE_MUSIC_DEV_TOKEN_STORAGE_KEY,
  APPLE_MUSIC_MUT_STORAGE_KEY,
  YOUTUBE_MUSIC_AUTH_STORAGE_KEY
} from '../constants/settingsStorageKeys'
import { useLibraryStore, type DbTrack } from './libraryStore'
import type {
  YouTubeMusicAccountInfo,
  YouTubeMusicFeedSyncState
} from '../../types/remoteStream'

export interface CatalogMatchState {
  status: 'idle' | 'matching' | 'complete' | 'cancelled' | 'error'
  total: number
  processed: number
  matched: number
  losslessCount: number
  hiresCount: number
  atmosCount: number
  currentTrackTitle?: string
  error?: string
}

interface StreamingAccountsState {
  appleMusicConnected: boolean
  appleMusicDevToken: string | null
  appleMusicMut: string | null
  appleMusicIsConnecting: boolean
  appleMusicError: string | null
  matchState: CatalogMatchState

  youtubeMusicConnected: boolean
  youtubeMusicSapisid: string | null
  youtubeMusicOauthToken: string | null
  youtubeMusicIsConnecting: boolean
  youtubeMusicError: string | null
  youtubeMusicAccount: YouTubeMusicAccountInfo | null
  youtubeMusicSyncState: YouTubeMusicFeedSyncState

  isInitialized: boolean

  init: () => Promise<void>
  connectAppleMusic: () => Promise<boolean>
  connectAppleMusicWithToken: (cookieOrToken: string, developerToken?: string) => Promise<boolean>
  disconnectAppleMusic: () => Promise<void>
  matchLibrary: () => Promise<void>
  cancelMatch: () => void

  connectYouTubeMusic: (cookieOrSapisid: string) => Promise<boolean>
  connectYouTubeMusicInteractive: () => Promise<boolean>
  disconnectYouTubeMusic: () => Promise<void>
  syncYouTubeMusicFeed: (force?: boolean) => Promise<boolean>
  refreshYouTubeMusicSyncState: () => Promise<void>
}

let activeMatchAbort = false
let ytmSessionEpoch = 0

export function summarizeToken(token: string | null): string {
  if (!token) return 'None'
  if (token.length <= 16) return token
  return `${token.slice(0, 8)}...${token.slice(-6)}`
}

export function parseTokenExpiry(token: string | null): string | null {
  if (!token || typeof token !== 'string') return null
  try {
    const parts = token.split('.')
    if (parts.length < 2) return null
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/')
    const decoded = typeof atob === 'function' ? atob(base64) : Buffer.from(base64, 'base64').toString('utf8')
    const payload = JSON.parse(decoded)
    if (payload && typeof payload.exp === 'number') {
      const expDate = new Date(payload.exp * 1000)
      return expDate.toLocaleDateString()
    }
  } catch {
    return null
  }
  return null
}

export const useStreamingAccountsStore = create<StreamingAccountsState>((set, get) => ({
  appleMusicConnected: false,
  appleMusicDevToken: null,
  appleMusicMut: null,
  appleMusicIsConnecting: false,
  appleMusicError: null,
  matchState: {
    status: 'idle',
    total: 0,
    processed: 0,
    matched: 0,
    losslessCount: 0,
    hiresCount: 0,
    atmosCount: 0
  },

  youtubeMusicConnected: false,
  youtubeMusicSapisid: null,
  youtubeMusicOauthToken: null,
  youtubeMusicIsConnecting: false,
  youtubeMusicError: null,
  youtubeMusicAccount: null,
  youtubeMusicSyncState: {
    overallStatus: 'idle',
    currentOperation: '',
    lastSyncedAt: null,
    authenticated: false,
    account: null,
    shelvesCount: 0,
    historyCount: 0,
    playlistsCount: 0,
    likedSongsCount: 0,
    error: null
  },

  isInitialized: false,

  init: async () => {
    if (get().isInitialized) return

    try {
      const storedMut = localStorage.getItem(APPLE_MUSIC_MUT_STORAGE_KEY)
      const storedDevToken = localStorage.getItem(APPLE_MUSIC_DEV_TOKEN_STORAGE_KEY)
      const storedYtm = localStorage.getItem(YOUTUBE_MUSIC_AUTH_STORAGE_KEY)

      // Restore Apple Music in main if stored
      if (storedMut && window.electronAPI?.appleMusicAuth) {
        try {
          let authRes = await window.electronAPI.appleMusicAuth({
            token: storedMut,
            ...(storedDevToken ? { developerToken: storedDevToken } : {})
          })
          if (!authRes?.authenticated && storedDevToken) {
            authRes = await window.electronAPI.appleMusicAuth({ token: storedMut })
            if (authRes?.authenticated) {
              if (authRes.developerToken) {
                localStorage.setItem(APPLE_MUSIC_DEV_TOKEN_STORAGE_KEY, authRes.developerToken)
              } else {
                localStorage.removeItem(APPLE_MUSIC_DEV_TOKEN_STORAGE_KEY)
              }
            }
          }
          if (authRes?.authenticated) {
            set({
              appleMusicConnected: true,
              appleMusicMut: storedMut,
              appleMusicDevToken: authRes.developerToken || null
            })
          }
        } catch {
          // Keep unauthenticated if restore failed
        }
      } else if (window.electronAPI?.appleMusicStatus) {
        try {
          const status = await window.electronAPI.appleMusicStatus()
          if (status?.authenticated) {
            set({
              appleMusicConnected: true,
              appleMusicMut: status.mediaUserToken,
              appleMusicDevToken: status.developerToken
            })
          }
        } catch {}
      }

      // Restore YouTube Music if stored
      if (storedYtm && window.electronAPI?.youtubeMusicAuth) {
        try {
          const ytmRes = await window.electronAPI.youtubeMusicAuth({ cookieHeader: storedYtm, sapisid: storedYtm })
          if (ytmRes?.authenticated) {
            set({
              youtubeMusicConnected: true,
              youtubeMusicSapisid: ytmRes.sapisid,
              youtubeMusicOauthToken: ytmRes.oauthToken
            })
            void get().refreshYouTubeMusicSyncState()
          }
        } catch {}
      } else if (window.electronAPI?.youtubeMusicStatus) {
        try {
          const ytmStatus = await window.electronAPI.youtubeMusicStatus()
          if (ytmStatus?.authenticated) {
            set({
              youtubeMusicConnected: true,
              youtubeMusicSapisid: ytmStatus.sapisid,
              youtubeMusicOauthToken: ytmStatus.oauthToken
            })
            void get().refreshYouTubeMusicSyncState()
          }
        } catch {}
      }
    } finally {
      set({ isInitialized: true })
    }
  },

  connectAppleMusic: async () => {
    if (!window.electronAPI?.appleMusicLoginWindow) {
      set({ appleMusicError: 'Apple Music login is unavailable in this environment.' })
      return false
    }

    set({ appleMusicIsConnecting: true, appleMusicError: null })

    try {
      const result = await window.electronAPI.appleMusicLoginWindow()
      if (result?.authenticated && result.mediaUserToken) {
        localStorage.setItem(APPLE_MUSIC_MUT_STORAGE_KEY, result.mediaUserToken)
        if (result.developerToken) {
          localStorage.setItem(APPLE_MUSIC_DEV_TOKEN_STORAGE_KEY, result.developerToken)
        }

        set({
          appleMusicConnected: true,
          appleMusicMut: result.mediaUserToken,
          appleMusicDevToken: result.developerToken || null,
          appleMusicIsConnecting: false,
          appleMusicError: null
        })
        return true
      } else {
        const errorMsg = result?.error || 'Authentication window was closed without completing sign-in.'
        set({
          appleMusicConnected: false,
          appleMusicIsConnecting: false,
          appleMusicError: errorMsg
        })
        return false
      }
    } catch (err: any) {
      set({
        appleMusicConnected: false,
        appleMusicIsConnecting: false,
        appleMusicError: err?.message || 'Failed to open Apple Music login window.'
      })
      return false
    }
  },

  connectAppleMusicWithToken: async (cookieOrToken: string, developerToken?: string) => {
    const trimmed = cookieOrToken.trim()
    if (!trimmed) {
      set({ appleMusicError: 'Please provide a media-user-token or Apple Music cookie header.' })
      return false
    }
    if (!window.electronAPI?.appleMusicAuth) {
      set({ appleMusicError: 'Apple Music auth API is unavailable in this environment.' })
      return false
    }
    set({ appleMusicIsConnecting: true, appleMusicError: null })
    try {
      const cleanDevToken = developerToken?.trim()
      const result = await window.electronAPI.appleMusicAuth({
        cookieHeader: trimmed,
        ...(cleanDevToken ? { developerToken: cleanDevToken } : {})
      })
      if (result?.authenticated && result.mediaUserToken) {
        localStorage.setItem(APPLE_MUSIC_MUT_STORAGE_KEY, result.mediaUserToken)
        if (result.developerToken) {
          localStorage.setItem(APPLE_MUSIC_DEV_TOKEN_STORAGE_KEY, result.developerToken)
        }
        set({
          appleMusicConnected: true,
          appleMusicMut: result.mediaUserToken,
          appleMusicDevToken: result.developerToken || null,
          appleMusicIsConnecting: false,
          appleMusicError: null
        })
        return true
      }
      set({
        appleMusicConnected: false,
        appleMusicIsConnecting: false,
        appleMusicError: result?.error || 'Could not authenticate with the provided token or cookie.'
      })
      return false
    } catch (err: any) {
      set({
        appleMusicConnected: false,
        appleMusicIsConnecting: false,
        appleMusicError: err?.message || 'Failed to authenticate Apple Music token.'
      })
      return false
    }
  },

  disconnectAppleMusic: async () => {
    localStorage.removeItem(APPLE_MUSIC_MUT_STORAGE_KEY)
    localStorage.removeItem(APPLE_MUSIC_DEV_TOKEN_STORAGE_KEY)

    try {
      if (window.electronAPI?.appleMusicDisconnect) {
        await window.electronAPI.appleMusicDisconnect()
      } else if (window.electronAPI?.appleMusicAuth) {
        await window.electronAPI.appleMusicAuth({ disconnect: true })
      }
    } catch {}

    set({
      appleMusicConnected: false,
      appleMusicMut: null,
      appleMusicDevToken: null,
      appleMusicError: null
    })
  },

  matchLibrary: async () => {
    if (!window.electronAPI?.appleMusicMatch) {
      set({
        matchState: {
          ...get().matchState,
          status: 'error',
          error: 'Apple Music match API is unavailable.'
        }
      })
      return
    }

    const trackMap = useLibraryStore.getState().trackByPath
    let tracks: DbTrack[] = []
    if (trackMap && trackMap.size > 0) {
      tracks = Array.from(trackMap.values())
    } else if (window.electronAPI?.library?.getTracks) {
      try {
        tracks = (await window.electronAPI.library.getTracks()) || []
      } catch {
        tracks = []
      }
    }

    if (!tracks || tracks.length === 0) {
      set({
        matchState: {
          status: 'complete',
          total: 0,
          processed: 0,
          matched: 0,
          losslessCount: 0,
          hiresCount: 0,
          atmosCount: 0
        }
      })
      return
    }

    activeMatchAbort = false
    set({
      matchState: {
        status: 'matching',
        total: tracks.length,
        processed: 0,
        matched: 0,
        losslessCount: 0,
        hiresCount: 0,
        atmosCount: 0,
        error: undefined
      }
    })

    let matched = 0
    let losslessCount = 0
    let hiresCount = 0
    let atmosCount = 0

    // Process tracks with controlled concurrency
    const total = tracks.length
    const batchSize = 4

    for (let i = 0; i < total; i += batchSize) {
      if (activeMatchAbort) {
        set((state) => ({
          matchState: {
            ...state.matchState,
            status: 'cancelled'
          }
        }))
        return
      }

      const batch = tracks.slice(i, i + batchSize)
      const results = await Promise.all(
        batch.map(async (track: DbTrack) => {
          try {
            const res = await window.electronAPI.appleMusicMatch({
              isrc: (track as any).isrc || null,
              title: track.title,
              artist: track.artist
            })
            return res
          } catch {
            return null
          }
        })
      )

      for (const res of results) {
        if (res?.matched) {
          matched++
          if (res.hasLossless) losslessCount++
          if (res.hasHires) hiresCount++
          if (res.hasAtmos) atmosCount++
        }
      }

      const processed = Math.min(i + batch.length, total)
      const lastTrack = batch[batch.length - 1]

      set({
        matchState: {
          status: 'matching',
          total,
          processed,
          matched,
          losslessCount,
          hiresCount,
          atmosCount,
          currentTrackTitle: lastTrack ? `${lastTrack.title} - ${lastTrack.artist}` : undefined
        }
      })
    }

    set({
      matchState: {
        status: 'complete',
        total,
        processed: total,
        matched,
        losslessCount,
        hiresCount,
        atmosCount
      }
    })
  },

  cancelMatch: () => {
    activeMatchAbort = true
    set((state) => ({
      matchState: {
        ...state.matchState,
        status: 'cancelled'
      }
    }))
  },

  connectYouTubeMusic: async (cookieOrSapisid: string) => {
    if (!cookieOrSapisid || !cookieOrSapisid.trim()) {
      set({ youtubeMusicError: 'Please provide a valid session cookie or SAPISID.' })
      return false
    }

    if (!window.electronAPI?.youtubeMusicAuth) {
      set({ youtubeMusicError: 'YouTube Music auth API is unavailable in this environment.' })
      return false
    }

    set({ youtubeMusicIsConnecting: true, youtubeMusicError: null })

    try {
      const cleanInput = cookieOrSapisid.trim()
      const res = await window.electronAPI.youtubeMusicAuth({
        cookieHeader: cleanInput,
        sapisid: cleanInput
      })

      if (res?.authenticated) {
        localStorage.setItem(YOUTUBE_MUSIC_AUTH_STORAGE_KEY, cleanInput)
        set({
          youtubeMusicConnected: true,
          youtubeMusicSapisid: res.sapisid || null,
          youtubeMusicOauthToken: res.oauthToken || null,
          youtubeMusicIsConnecting: false,
          youtubeMusicError: null
        })
        void get().syncYouTubeMusicFeed(true)
        return true
      } else {
        set({
          youtubeMusicConnected: false,
          youtubeMusicIsConnecting: false,
          youtubeMusicError: res?.error || 'Failed to authenticate YouTube Music session.'
        })
        return false
      }
    } catch (err: any) {
      set({
        youtubeMusicConnected: false,
        youtubeMusicIsConnecting: false,
        youtubeMusicError: err?.message || 'Failed to connect YouTube Music.'
      })
      return false
    }
  },

  connectYouTubeMusicInteractive: async () => {
    if (!window.electronAPI?.youtubeMusicLoginWindow) {
      set({ youtubeMusicError: 'YouTube Music sign-in window is unavailable in this environment.' })
      return false
    }
    set({ youtubeMusicIsConnecting: true, youtubeMusicError: null })
    try {
      const res = await window.electronAPI.youtubeMusicLoginWindow()
      if (res?.authenticated) {
        const persisted = res.cookieHeader || res.sapisid || res.oauthToken
        if (persisted) {
          localStorage.setItem(YOUTUBE_MUSIC_AUTH_STORAGE_KEY, persisted)
        }
        set({
          youtubeMusicConnected: true,
          youtubeMusicSapisid: res.sapisid || null,
          youtubeMusicOauthToken: res.oauthToken || null,
          youtubeMusicIsConnecting: false,
          youtubeMusicError: null
        })
        void get().syncYouTubeMusicFeed(true)
        return true
      }
      set({
        youtubeMusicConnected: false,
        youtubeMusicIsConnecting: false,
        youtubeMusicError: res?.error || 'Sign-in window closed before YouTube Music authentication finished.'
      })
      return false
    } catch (err: any) {
      set({
        youtubeMusicConnected: false,
        youtubeMusicIsConnecting: false,
        youtubeMusicError: err?.message || 'Failed to open YouTube Music sign-in window.'
      })
      return false
    }
  },

  disconnectYouTubeMusic: async () => {
    ytmSessionEpoch++
    localStorage.removeItem(YOUTUBE_MUSIC_AUTH_STORAGE_KEY)

    try {
      if (window.electronAPI?.youtubeMusicDisconnect) {
        await window.electronAPI.youtubeMusicDisconnect()
      } else if (window.electronAPI?.youtubeMusicAuth) {
        await window.electronAPI.youtubeMusicAuth({ disconnect: true })
      }
    } catch {}

    set({
      youtubeMusicConnected: false,
      youtubeMusicSapisid: null,
      youtubeMusicOauthToken: null,
      youtubeMusicError: null,
      youtubeMusicAccount: null,
      youtubeMusicSyncState: {
        overallStatus: 'idle',
        currentOperation: '',
        lastSyncedAt: null,
        authenticated: false,
        account: null,
        shelvesCount: 0,
        historyCount: 0,
        playlistsCount: 0,
        likedSongsCount: 0,
        error: null
      }
    })
  },

  refreshYouTubeMusicSyncState: async () => {
    if (!window.electronAPI?.getYouTubeMusicSyncState) return
    const startEpoch = ytmSessionEpoch
    try {
      const state = await window.electronAPI.getYouTubeMusicSyncState()
      if (startEpoch !== ytmSessionEpoch || !get().youtubeMusicConnected) return
      if (state) {
        set({
          youtubeMusicSyncState: state,
          youtubeMusicAccount: state.account ?? null
        })
      }
    } catch {}
  },

  syncYouTubeMusicFeed: async (force = true) => {
    if (!window.electronAPI?.syncYouTubeMusicFeed) {
      return false
    }
    const startEpoch = ytmSessionEpoch
    set((state) => ({
      youtubeMusicError: null,
      youtubeMusicSyncState: {
        ...state.youtubeMusicSyncState,
        overallStatus: 'syncing',
        currentOperation: 'Syncing YouTube Music feed',
        error: null
      }
    }))
    try {
      const snapshot = await window.electronAPI.syncYouTubeMusicFeed({ force })
      if (startEpoch !== ytmSessionEpoch || !get().youtubeMusicConnected) {
        return false
      }
      if (snapshot?.syncState) {
        set({
          youtubeMusicAccount: snapshot.account ?? snapshot.syncState.account ?? null,
          youtubeMusicSyncState: snapshot.syncState
        })
        return snapshot.syncState.overallStatus !== 'error'
      }
      await get().refreshYouTubeMusicSyncState()
      return true
    } catch (err: any) {
      if (startEpoch !== ytmSessionEpoch || !get().youtubeMusicConnected) {
        return false
      }
      const message = err?.message || 'Failed to sync YouTube Music feed.'
      set((state) => ({
        youtubeMusicError: message,
        youtubeMusicSyncState: {
          ...state.youtubeMusicSyncState,
          overallStatus: 'error',
          currentOperation: '',
          error: message
        }
      }))
      return false
    }
  }
}))
