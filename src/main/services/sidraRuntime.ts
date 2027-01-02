// Honest runtime capability detection for CastLabs Electron (+wvcus), Widevine CDM, and EVS VMP signing.
// Never fabricates Widevine or VMP signing status.

import type { SidraRuntimeCapabilities } from '../../types/sidra.ts'

export interface ElectronComponentsLike {
  whenReady?: () => Promise<void>
  status?: () => Record<string, { title?: string; version?: string; status?: string }>
}

export interface VmpStatusRecord {
  signed?: boolean
  signedAt?: string
  evsPackage?: string
}

export function detectSidraRuntimeCapabilities(params: {
  electronVersion: string
  chromeVersion: string
  platform: NodeJS.Platform
  components?: ElectronComponentsLike | null
  vmpStatus?: VmpStatusRecord | null
}): SidraRuntimeCapabilities {
  const hasComponentsApi = Boolean(
    params.components &&
    typeof params.components.whenReady === 'function' &&
    typeof params.components.status === 'function'
  )

  let widevineTitle: string | null = null
  let widevineVersion: string | null = null
  let widevineStatus: string | null = null
  let widevineAvailable = false

  if (hasComponentsApi && params.components?.status) {
    try {
      const entries = Object.values(params.components.status())
      const first = entries[0]
      if (first) {
        widevineTitle = typeof first.title === 'string' ? first.title : null
        widevineVersion = typeof first.version === 'string' ? first.version : null
        widevineStatus = typeof first.status === 'string' ? first.status : null
        widevineAvailable = typeof widevineStatus === 'string' && /ready|new|updated/i.test(widevineStatus)
      }
    } catch {
      widevineAvailable = false
    }
  }

  const isCastLabsElectron = hasComponentsApi || /\+wvcus/i.test(params.electronVersion)
  const vmpSigned = Boolean(params.vmpStatus?.signed && isCastLabsElectron)

  let vmpStatusLabel: string
  if (!isCastLabsElectron) {
    vmpStatusLabel = 'Standard Electron (requires CastLabs +wvcus)'
  } else if (vmpSigned) {
    vmpStatusLabel = 'EVS VMP signed'
  } else if (params.platform === 'linux') {
    vmpStatusLabel = 'Linux Widevine (lossy only per Apple web player)'
  } else {
    vmpStatusLabel = 'Unsigned (run scripts/sidra/sign-vmp.cjs with EVS)'
  }

  const webPlayerLosslessEligible = Boolean(
    isCastLabsElectron &&
    widevineAvailable &&
    vmpSigned &&
    (params.platform === 'win32' || params.platform === 'darwin')
  )
  // Sidra 1.3.5 docs explicitly state Dolby Atmos / Spatial Audio is NOT supported
  // by the music.apple.com web playback path in Chromium/Electron (only Lossless ALAC 16/44.1-48).
  const dolbyAtmosSupported = false
  const losslessFormatLabel = 'ALAC 16-bit/44.1-48 kHz'

  let audioQualitySummary: string
  if (webPlayerLosslessEligible) {
    audioQualitySummary = 'Lossless ready (ALAC 16-bit/44.1-48 kHz): Widevine CDM and EVS VMP signing are active so Apple serves lossless directly in Sidra Web Player. Dolby Atmos is not supported by music.apple.com in Electron/Sidra; use the native Apple Music app on Windows/macOS for Atmos.'
  } else if (!isCastLabsElectron) {
    audioQualitySummary = 'Running standard Electron without Widevine CDM or CastLabs EVS production VMP signing, so Lossless (ALAC 16-bit/44.1-48 kHz) cannot play here until packaged with CastLabs Electron (+wvcus) and EVS signing (Windows afterSign). Dolby Atmos is also not supported by Sidra Web Player; use the native Apple Music app for Atmos. Hi-Res is not targeted.'
  } else if (!widevineAvailable) {
    audioQualitySummary = 'CastLabs Electron detected, waiting for Widevine CDM initialization. Lossless requires ready Widevine CDM plus EVS VMP signing. Dolby Atmos is not supported by Sidra Web Player.'
  } else if (params.platform === 'linux') {
    audioQualitySummary = 'CastLabs Electron with Widevine CDM is active, though Apple Music web player does not offer Lossless or Dolby Atmos on Linux.'
  } else {
    audioQualitySummary = 'CastLabs Electron and Widevine CDM are ready, but production EVS VMP signing is missing. Run scripts/sidra/sign-vmp.cjs in Windows afterSign with CastLabs EVS credentials for Lossless (ALAC 16-bit/44.1-48 kHz). Dolby Atmos is not supported by Sidra Web Player; use the native Apple Music app for Atmos.'
  }

  return {
    electronVersion: params.electronVersion,
    chromeVersion: params.chromeVersion,
    platform: params.platform,
    isCastLabsElectron,
    widevineAvailable,
    widevineTitle,
    widevineVersion,
    widevineStatus,
    vmpSigned,
    vmpStatusLabel,
    webPlayerLosslessEligible,
    losslessFormatLabel,
    dolbyAtmosSupported,
    audioQualitySummary
  }
}
