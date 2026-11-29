import { create } from 'zustand'
import {
  DEFAULT_SLOWED_REVERB_SETTINGS,
  SLOWED_REVERB_PRESETS,
  type SlowedReverbPreset,
  type SlowedReverbSettings,
} from '../audio/SlowedReverbProcessor'
import { audioEngine } from '../audio/AudioEngine'

const STORAGE_KEY = 'astra-slowed-reverb-settings-v1'

function loadSavedSettings(): SlowedReverbSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return DEFAULT_SLOWED_REVERB_SETTINGS
    const parsed = JSON.parse(raw) as Partial<SlowedReverbSettings>
    return { ...DEFAULT_SLOWED_REVERB_SETTINGS, ...parsed }
  } catch {
    return DEFAULT_SLOWED_REVERB_SETTINGS
  }
}

function persistSettings(settings: SlowedReverbSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings))
  } catch {
    // Ignore storage errors
  }
}

interface SlowedReverbStore {
  settings: SlowedReverbSettings
  activePresetId: string | null
  presets: SlowedReverbPreset[]
  isOpen: boolean

  setEnabled: (enabled: boolean) => void
  toggleEnabled: () => void
  setSetting: <K extends keyof SlowedReverbSettings>(key: K, value: SlowedReverbSettings[K]) => void
  applyPreset: (preset: SlowedReverbPreset) => void
  resetToDefaults: () => void
  toggleOpen: () => void
  setOpen: (isOpen: boolean) => void
}

const initialSettings = loadSavedSettings()
try {
  audioEngine.updateSlowedReverb(initialSettings)
} catch {
  // AudioEngine may initialize later
}

export const useSlowedReverbStore = create<SlowedReverbStore>((set, get) => ({
  settings: initialSettings,
  activePresetId: null,
  presets: SLOWED_REVERB_PRESETS,
  isOpen: false,

  setEnabled: (enabled: boolean) => {
    const newSettings = { ...get().settings, enabled }
    set({ settings: newSettings })
    persistSettings(newSettings)
    audioEngine.updateSlowedReverb(newSettings)
  },

  toggleEnabled: () => {
    const enabled = !get().settings.enabled
    get().setEnabled(enabled)
  },

  setSetting: (key, value) => {
    const current = get().settings
    const newSettings = { ...current, [key]: value, enabled: true }
    set({ settings: newSettings, activePresetId: null })
    persistSettings(newSettings)
    audioEngine.updateSlowedReverb(newSettings)
  },

  applyPreset: (preset: SlowedReverbPreset) => {
    const newSettings: SlowedReverbSettings = {
      ...get().settings,
      ...preset.settings,
      enabled: true,
    }
    set({ settings: newSettings, activePresetId: preset.id })
    persistSettings(newSettings)
    audioEngine.updateSlowedReverb(newSettings)
  },

  resetToDefaults: () => {
    set({ settings: { ...DEFAULT_SLOWED_REVERB_SETTINGS }, activePresetId: null })
    persistSettings(DEFAULT_SLOWED_REVERB_SETTINGS)
    audioEngine.updateSlowedReverb(DEFAULT_SLOWED_REVERB_SETTINGS)
  },

  toggleOpen: () => set((s) => ({ isOpen: !s.isOpen })),
  setOpen: (isOpen: boolean) => set({ isOpen }),
}))
