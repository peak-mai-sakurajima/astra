import { create } from 'zustand'
import { EMPTY_JAMEWI_STATE, type JamewiRuntimeState } from '../../types/jamewi'

interface JamewiStore {
  state: JamewiRuntimeState
  setState: (state: JamewiRuntimeState) => void
}

export const useJamewiStore = create<JamewiStore>((set) => ({
  state: { ...EMPTY_JAMEWI_STATE },
  setState: (state) => set({ state })
}))
