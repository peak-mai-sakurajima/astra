import { create } from 'zustand'
import { GLIDE_CURSOR_STORAGE_KEY } from '../constants/settingsStorageKeys'
import { DEFAULT_GLIDE_PREFS, normalizeGlidePrefs, type GlidePrefs } from '../../shared/glide/types'

function readStoredPrefs(): GlidePrefs {
  try {
    const raw = localStorage.getItem(GLIDE_CURSOR_STORAGE_KEY)
    if (!raw) return { ...DEFAULT_GLIDE_PREFS }
    return normalizeGlidePrefs(JSON.parse(raw))
  } catch {
    return { ...DEFAULT_GLIDE_PREFS }
  }
}

function writeStoredPrefs(prefs: GlidePrefs): void {
  try {
    localStorage.setItem(GLIDE_CURSOR_STORAGE_KEY, JSON.stringify(prefs))
  } catch {
    // Non-fatal if storage is unavailable
  }
}

interface GlideCursorStoreState {
  prefs: GlidePrefs
  initFromSaved: () => void
  updatePrefs: (patch: Partial<GlidePrefs>) => void
  resetPrefs: () => void
}

export const useGlideCursorStore = create<GlideCursorStoreState>((set, get) => ({
  prefs: { ...DEFAULT_GLIDE_PREFS },

  initFromSaved: () => {
    set({ prefs: readStoredPrefs() })
  },

  updatePrefs: (patch) => {
    const next = normalizeGlidePrefs({ ...get().prefs, ...patch })
    writeStoredPrefs(next)
    set({ prefs: next })
  },

  resetPrefs: () => {
    const next = { ...DEFAULT_GLIDE_PREFS }
    writeStoredPrefs(next)
    set({ prefs: next })
  }
}))

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key !== GLIDE_CURSOR_STORAGE_KEY) return
    useGlideCursorStore.setState({ prefs: readStoredPrefs() })
  })
}
