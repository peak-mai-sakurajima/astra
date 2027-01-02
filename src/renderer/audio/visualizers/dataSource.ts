import { audioEngine } from '../AudioEngine'
import { isPlaybackAnalyzerActive } from '../visualizerSilence'

// Session-level signals shared by every visualizer's data source.
// In Astra these are driven by the playback AudioEngine (Prism drove them from a
// system-audio capture router); the scope classes only need sample rate, a
// "should the loop run" flag, and a reset signal on track/state changes.
export interface VisualizerSessionSource {
  getSampleRate: () => number
  isPlaying: () => boolean
  shouldAnimate?: () => boolean
  subscribeToSessionChanges: (listener: () => void) => () => void
  subscribeToAnimationChanges?: (listener: () => void) => () => void
}

export function shouldAnimateVisualizerSession(source: VisualizerSessionSource): boolean {
  return source.shouldAnimate ? source.shouldAnimate() : source.isPlaying()
}

export const defaultVisualizerSessionSource: VisualizerSessionSource = {
  getSampleRate: () => audioEngine.getSampleRate(),
  // Keep the scopes "alive" while paused (analyzer active = playing OR paused) so they
  // hold their last frame instead of blanking; they only reset/blank once stopped.
  isPlaying: () => isPlaybackAnalyzerActive(audioEngine.playbackState),
  // Stop continuous requestAnimationFrame loops while paused so idle scopes stop repainting.
  shouldAnimate: () => audioEngine.playbackState === 'playing',
  subscribeToSessionChanges: (listener) => {
    const offTrackChange = audioEngine.onTrackChange(() => listener())
    let previousState: string = audioEngine.playbackState
    const offStateChange = audioEngine.on('stateChange', (nextState) => {
      const state = typeof nextState === 'string' ? nextState : audioEngine.playbackState
      const isPauseTransition = state === 'paused' || (previousState === 'paused' && state === 'playing')
      previousState = state
      if (!isPauseTransition) {
        listener()
      }
    })
    return () => {
      offTrackChange?.()
      offStateChange?.()
    }
  },
  subscribeToAnimationChanges: (listener) => {
    const offStateChange = audioEngine.on('stateChange', () => listener())
    return () => {
      offStateChange?.()
    }
  },
}
