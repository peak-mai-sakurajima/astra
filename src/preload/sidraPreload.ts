// Dedicated sandboxed preload for the Sidra Apple Music Web Player window.
// Only imports electron at runtime so sandbox: true always works without bundling relative modules.

import { contextBridge, ipcRenderer } from 'electron'
import type { SidraReceiveChannel, SidraSendChannel } from '../types/sidra'

const SEND_CHANNELS = new Set<SidraSendChannel>([
  'playbackStateDidChange',
  'nowPlayingItemDidChange',
  'queueDidChange',
  'timedMetadataDidChange',
  'playbackCapabilitiesDidChange',
  'playbackStopped',
  'hookReady',
  'playbackTimeDidChange',
  'repeatModeDidChange',
  'shuffleModeDidChange',
  'volumeDidChange',
  'nav:back',
  'nav:forward',
  'nav:reload'
])

const RECEIVE_CHANNELS: readonly SidraReceiveChannel[] = [
  'player:play',
  'player:pause',
  'player:stop',
  'player:playPause',
  'player:next',
  'player:previous',
  'player:seek',
  'player:setVolume',
  'player:setRepeat',
  'player:setShuffle',
  'player:openUri'
]

for (const channel of RECEIVE_CHANNELS) {
  ipcRenderer.on(channel, (_event, ...args: unknown[]) => {
    window.postMessage(
      {
        type: 'sidra:command',
        channel,
        args
      },
      window.location.origin
    )
  })
}

contextBridge.exposeInMainWorld('AMWrapper', {
  ipcRenderer: {
    send: (channel: string, data?: unknown, generation?: number) => {
      if (!SEND_CHANNELS.has(channel as SidraSendChannel)) {
        console.warn(`AMWrapper: blocked send on unlisted channel "${channel}"`)
        return
      }
      ipcRenderer.send(channel, data, generation)
    }
  }
})
