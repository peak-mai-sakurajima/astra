import { useEffect, useState, useRef, useCallback } from 'react'
import { usePlayerStore, getCachedAppleMusicMetadata } from '../../stores/playerStore'
import { useUIStore } from '../../stores/uiStore'
import { useEQStore } from '../../stores/eqStore'
import { useLibraryStore } from '../../stores/libraryStore'
import {
  BIT_PERFECT_DSP_DISABLED_MESSAGE,
  resolveOutputDeviceLabel,
  useAudioSettingsStore
} from '../../stores/audioSettingsStore'
import { useOpenArtistInLibrary } from '../../hooks/useOpenArtistInLibrary'
import { useOpenAlbumInLibrary } from '../../hooks/useOpenAlbumInLibrary'
import { useJumpToNowPlaying } from '../../hooks/useJumpToNowPlaying'
import { usePlaybackClock } from '../../hooks/usePlaybackClock'
import { audioEngine } from '../../audio/AudioEngine'
import AlbumArtwork from '../library/AlbumArtwork'
import ArtistNameLinks from '../library/ArtistNameLinks'
import WaveformSeekBar from '../player/WaveformSeekBar'
import VolumeControl from '../player/VolumeControl'
import EQPopover from '../eq/EQPopover'
import { usePresence } from '../../hooks/usePresence'
import EQResponsePreview from '../eq/EQResponsePreview'
import AudioPipelineShelf from './AudioPipelineShelf'
import TransportLyricsShelf from './TransportLyricsShelf'
import { useLyricsPopoutStore } from '../../stores/lyricsPopoutStore'
import { useJamewiStore } from '../../stores/jamewiStore'
import { useSlowedReverbStore } from '../../stores/slowedReverbStore'
import { useParallaxStore } from '../../stores/parallaxStore'
import { resolveTransportInfoLine } from '../../utils/transportInfoLine'
import type { MiniPlayerWindowState } from '../../../types/miniPlayer'
import type { Track } from '../../types/audio'

function formatTime(seconds: number): string {
  if (!isFinite(seconds) || isNaN(seconds)) return '0:00'
  const mins = Math.floor(seconds / 60)
  const secs = Math.floor(seconds % 60)
  return `${mins}:${secs.toString().padStart(2, '0')}`
}

const QUALITY_TIERS: Array<{
  id: 'hires' | 'atmos' | 'hires-atmos' | 'lossless-atmos' | 'lossless' | 'normal'
  label: string
  sublabel: string
  badge: string
}> = [
  {
    id: 'hires',
    label: 'Hi-Res Lossless',
    sublabel: 'ALAC up to 24-bit / 192kHz',
    badge: 'HI-RES'
  },
  {
    id: 'atmos',
    label: 'Dolby Atmos',
    sublabel: '12-channel EC-3 7.1.4 discrete spatial audio',
    badge: 'ATMOS'
  },
  {
    id: 'hires-atmos',
    label: 'Hi-Res Lossless + Dolby Atmos',
    sublabel: 'Hi-Res decoded via Astra 7.1.4 virtual room / SOFA HRTF',
    badge: 'HI-RES + ATMOS'
  },
  {
    id: 'lossless-atmos',
    label: 'Lossless + Dolby Atmos',
    sublabel: 'Lossless ALAC spatialized via 7.1.4 virtual room',
    badge: 'LOSSLESS + ATMOS'
  },
  {
    id: 'lossless',
    label: 'Lossless',
    sublabel: 'ALAC 16-bit/44.1kHz or 24-bit/48kHz stereo',
    badge: 'LOSSLESS'
  },
  {
    id: 'normal',
    label: 'Normal / High',
    sublabel: 'AAC 256kbps or Opus 256kbps',
    badge: 'NORMAL'
  }
]

export type AudioQualityTierId = 'hires' | 'atmos' | 'hires-atmos' | 'lossless-atmos' | 'lossless' | 'normal'

export function isQualityTierAvailable(
  tierId: AudioQualityTierId,
  track: Track | null | undefined
): boolean {
  if (!track) return tierId === 'normal'
  if (tierId === 'normal') return true

  const isYt = track.sourceType === 'youtube_music' ||
    track.path.startsWith('youtube_music://') ||
    track.path.startsWith('ytm-') ||
    track.path.includes('youtube.com') ||
    track.path.includes('youtu.be')

  if (isYt) {
    // YouTube tracks only offer Opus 256k / AAC 256k standard quality
    return false
  }

  const isAm = track.sourceType === 'apple_music' ||
    track.path.startsWith('apple_music://') ||
    track.path.startsWith('am-')

  if (isAm) {
    const cached = getCachedAppleMusicMetadata(track.path)
    const traits = (Array.isArray(track.audioTraits) && track.audioTraits.length > 0)
      ? track.audioTraits
      : (Array.isArray(cached?.audioTraits) ? cached.audioTraits : [])
    const hasHires = traits.includes('hi-res-lossless') ||
      track.format === 'hi-res-lossless' ||
      (track.sampleRate ? track.sampleRate >= 88200 : false)
    const hasLossless = hasHires || traits.includes('lossless') || track.format === 'alac'
    const hasAtmos = traits.includes('atmos') || traits.includes('spatial') || Boolean(track.isAtmosJoc) || (track.channels ? track.channels >= 12 : false)

    switch (tierId) {
      case 'lossless':
        return hasLossless
      case 'hires':
        return hasHires
      case 'atmos':
        return hasAtmos
      case 'lossless-atmos':
        return hasLossless && hasAtmos
      case 'hires-atmos':
        return hasHires && hasAtmos
      default:
        return false
    }
  }

  // Local, Subsonic, Jellyfin or other network tracks
  const format = (track.format || '').toLowerCase()
  const isLosslessFormat = ['flac', 'alac', 'wav', 'wave', 'aiff', 'aif', 'dsd', 'dsf', 'dff', 'pcm', 'ape', 'wv'].includes(format)
  const isHiResSpec = Boolean(
    (track.sampleRate && track.sampleRate > 48000) ||
    (track.bitDepth && track.bitDepth > 16) ||
    format === 'dsd' ||
    format === 'dsf' ||
    format === 'dff'
  )
  const isAtmosSpec = Boolean(track.isAtmosJoc || track.isIamf || (track.channels && track.channels >= 6))

  const traits = Array.isArray(track.audioTraits) ? track.audioTraits : []
  const hasMatchedLossless = traits.includes('lossless') || traits.includes('hi-res-lossless')
  const hasMatchedHires = traits.includes('hi-res-lossless')
  const hasMatchedAtmos = traits.includes('atmos') || traits.includes('spatial')

  const hasLossless = isLosslessFormat || hasMatchedLossless
  const hasHires = (isLosslessFormat && isHiResSpec) || hasMatchedHires
  const hasAtmos = isAtmosSpec || hasMatchedAtmos

  switch (tierId) {
    case 'lossless':
      return hasLossless
    case 'hires':
      return hasHires
    case 'atmos':
      return hasAtmos
    case 'lossless-atmos':
      return hasLossless && hasAtmos
    case 'hires-atmos':
      return hasHires && hasAtmos
    default:
      return false
  }
}

function TransportWaveformSection({
  loadingLabel,
  loadingPercent
}: {
  loadingLabel: string | null
  loadingPercent: number | null
}) {
  const waveformData = usePlayerStore((s) => s.waveformData)
  const waveformBufferedRatio = usePlayerStore((s) => s.waveformBufferedRatio)
  const waveformAnalyzedRatio = usePlayerStore((s) => s.waveformAnalyzedRatio)
  const remoteBufferedSeconds = usePlayerStore((s) => s.remoteBufferedSeconds)
  // 30Hz keeps the waveform playhead visually smooth without re-rendering
  // the transport section at display refresh rate.
  const currentTime = usePlaybackClock(1 / 30)
  const duration = usePlayerStore((s) => s.duration)
  const seek = usePlayerStore((s) => s.seek)
  const currentTrack = usePlayerStore((s) => s.currentTrack)
  const effectiveDelayMs = useAudioSettingsStore((s) => s.effectiveDelayMs)
  const waveformTimeDisplayMode = useUIStore((s) => s.waveformTimeDisplayMode)
  const toggleWaveformTimeDisplayMode = useUIStore((s) => s.toggleWaveformTimeDisplayMode)

  const effectiveDelaySec = Math.max(0, effectiveDelayMs / 1000)
  const compensatedTime = duration > 0
    ? Math.max(0, Math.min(duration, currentTime - effectiveDelaySec))
    : 0
  const progress = duration > 0 ? (compensatedTime / duration) * 100 : 0
  const remaining = duration > 0 ? duration - compensatedTime : 0
  const showingRemainingTime = waveformTimeDisplayMode === 'remaining'
  const rightTimeLabel = showingRemainingTime ? `-${formatTime(remaining)}` : formatTime(duration)
  const rightTimeToggleLabel = showingRemainingTime ? 'Show track duration' : 'Show remaining time'

  return (
    <div className="transport-waveform-wrap">
      <span className="waveform-time waveform-time-current">{formatTime(compensatedTime)}</span>
      <button
        type="button"
        className="waveform-time waveform-time-remaining waveform-time-toggle"
        onClick={toggleWaveformTimeDisplayMode}
        aria-label={rightTimeToggleLabel}
        title={rightTimeToggleLabel}
      >
        {rightTimeLabel}
      </button>
      <WaveformSeekBar
        waveformData={waveformData}
        waveformKey={currentTrack?.path ?? null}
        progress={progress}
        duration={duration}
        currentTime={compensatedTime}
        bufferedRatio={waveformBufferedRatio}
        analyzedRatio={waveformAnalyzedRatio}
        seekableDuration={currentTrack?.sourceType && currentTrack.sourceType !== 'local' ? remoteBufferedSeconds : duration}
        onSeek={(time) => {
          const rawSeekTime = Math.max(0, Math.min(duration, time + effectiveDelaySec))
          void seek(rawSeekTime)
        }}
      />
      {loadingLabel && (
        <div className="transport-loading-hint" role="status" aria-live="polite">
          <span className="transport-loading-hint-label">{loadingLabel}</span>
          <span
            className={`transport-loading-hint-bar ${loadingPercent === null ? 'indeterminate' : ''}`}
            aria-hidden="true"
          >
            <span
              className="transport-loading-hint-fill"
              style={loadingPercent === null ? undefined : { width: `${Math.round(loadingPercent * 100)}%` }}
            />
          </span>
        </div>
      )}
    </div>
  )
}

export default function TransportBar() {
  const currentTrack = usePlayerStore((s) => s.currentTrack)
  const playbackState = usePlayerStore((s) => s.playbackState)
  const togglePlay = usePlayerStore((s) => s.togglePlay)
  const shuffle = usePlayerStore((s) => s.shuffle)
  const repeat = usePlayerStore((s) => s.repeat)
  const playNext = usePlayerStore((s) => s.playNext)
  const playPrevious = usePlayerStore((s) => s.playPrevious)
  const toggleShuffle = usePlayerStore((s) => s.toggleShuffle)
  const toggleRepeat = usePlayerStore((s) => s.toggleRepeat)
  const remoteLoadProgress = usePlayerStore((s) => s.remoteLoadProgress)
  const loadingStatus = usePlayerStore((s) => s.loadingStatus)
  const resolvedQueueLength = usePlayerStore((s) => s.getResolvedQueueLength())

  const showQueue = useUIStore((s) => s.showQueue)
  const toggleQueue = useUIStore((s) => s.toggleQueue)
  const showInfoSidebar = useUIStore((s) => s.showInfoSidebar)
  const toggleInfoSidebar = useUIStore((s) => s.toggleInfoSidebar)
  const showRightSidebar = useUIStore((s) => s.showRightSidebar)
  const toggleRightSidebar = useUIStore((s) => s.toggleRightSidebar)
  const showPipelineShelf = useUIStore((s) => s.showPipelineShelf)
  const showLyricsShelf = useUIStore((s) => s.showLyricsShelf)
  const togglePipelineShelf = useUIStore((s) => s.togglePipelineShelf)
  const toggleLyricsShelf = useUIStore((s) => s.toggleLyricsShelf)
  const closeLyricsShelf = useUIStore((s) => s.closeLyricsShelf)
  const transportInfoLineMode = useUIStore((s) => s.transportInfoLineMode)
  const setFullscreen = useUIStore((s) => s.setFullscreen)
  const lyricsPopoutIsOpen = useLyricsPopoutStore((s) => s.windowState.isOpen)
  const jamewiIsOpen = useJamewiStore((s) => s.state.isOpen)
  const eqEnabled = useEQStore((s) => s.enabled)
  const favorites = useLibraryStore((s) => s.favorites)
  const toggleFavorite = useLibraryStore((s) => s.toggleFavorite)
  const openArtistInLibrary = useOpenArtistInLibrary()
  const openAlbumInLibrary = useOpenAlbumInLibrary()
  const selectedOutputDeviceId = useAudioSettingsStore((s) => s.selectedDeviceId)
  const availableOutputDevices = useAudioSettingsStore((s) => s.availableDevices)
  const normalizationEnabled = useAudioSettingsStore((s) => s.normalizationEnabled)
  const replayGainScanEnabled = useAudioSettingsStore((s) => s.replayGainScanEnabled)
  const playbackOutputMode = useAudioSettingsStore((s) => s.playbackOutputMode)
  const nativeAudioCapabilities = useAudioSettingsStore((s) => s.nativeAudioCapabilities)
  const nativeAudioOutputStatus = useAudioSettingsStore((s) => s.nativeAudioOutputStatus)
  const playbackModeStatusMessage = useAudioSettingsStore((s) => s.playbackModeStatusMessage)
  const parallaxSinkConnected = useParallaxStore((s) => Boolean(s.status?.sink.connected))
  const jumpToNowPlaying = useJumpToNowPlaying()

  const isAssociationTrack = currentTrack?.origin === 'associated-external'
  const isFavorite = currentTrack && !isAssociationTrack ? favorites.has(currentTrack.path) : false

  const [showEQPopover, setShowEQPopover] = useState(false)
  const eqPopoverPresence = usePresence(showEQPopover)
  const slowedReverbEnabled = useSlowedReverbStore((s) => s.settings.enabled)
  const toggleSlowedReverb = useSlowedReverbStore((s) => s.toggleOpen)
  const toggleSlowedReverbEnabled = useSlowedReverbStore((s) => s.toggleEnabled)
  const [qualityMenuOpen, setQualityMenuOpen] = useState(false)
  const qualityMenuRef = useRef<HTMLDivElement>(null)
  const setAudioQualityTier = usePlayerStore((s) => s.setAudioQualityTier)
  const selectedAudioQualityTier = usePlayerStore((s) => s.selectedAudioQualityTier)

  useEffect(() => {
    if (!qualityMenuOpen) return
    const handleClickOutside = (e: MouseEvent) => {
      if (qualityMenuRef.current && !qualityMenuRef.current.contains(e.target as Node)) {
        setQualityMenuOpen(false)
      }
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setQualityMenuOpen(false)
    }
    document.addEventListener('mousedown', handleClickOutside)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [qualityMenuOpen])

  const [miniWindowState, setMiniWindowState] = useState<MiniPlayerWindowState>({
    isOpen: false,
    alwaysOnTop: true,
    visualizerMode: 'spectrum'
  })

  // Marquee scroll for long titles
  const titleOuterRef = useRef<HTMLButtonElement>(null)
  const titleInnerRef = useRef<HTMLSpanElement>(null)
  const [titleOverflows, setTitleOverflows] = useState(false)

  const checkTitleOverflow = useCallback(() => {
    const outer = titleOuterRef.current
    const inner = titleInnerRef.current
    if (!outer || !inner) return
    const overflows = inner.scrollWidth > outer.clientWidth
    setTitleOverflows(overflows)
    if (overflows) {
      outer.style.setProperty('--marquee-offset', `${outer.clientWidth - inner.scrollWidth}px`)
    }
  }, [])

  useEffect(() => {
    checkTitleOverflow()
  }, [currentTrack, checkTitleOverflow])

  useEffect(() => {
    const outer = titleOuterRef.current
    if (!outer) return
    const ro = new ResizeObserver(checkTitleOverflow)
    ro.observe(outer)
    return () => ro.disconnect()
  }, [checkTitleOverflow])

  useEffect(() => {
    let isMounted = true

    void window.electronAPI.miniPlayer.getWindowState().then((state) => {
      if (!isMounted) return
      setMiniWindowState(state)
    })

    const unsubscribe = window.electronAPI.miniPlayer.onWindowState((state) => {
      setMiniWindowState(state)
    })

    return () => {
      isMounted = false
      unsubscribe()
    }
  }, [])

  useEffect(() => {
    if (playbackOutputMode !== 'bitperfect') return
    if (!showEQPopover) return
    setShowEQPopover(false)
  }, [playbackOutputMode, showEQPopover])

  const bitPerfectModeActive = playbackOutputMode === 'bitperfect'
  const exclusiveDspModeActive = playbackOutputMode === 'exclusive'
  const disabledControlMessage = playbackModeStatusMessage ?? BIT_PERFECT_DSP_DISABLED_MESSAGE
  const eqControlDisabled = bitPerfectModeActive
  const transportControlsLocked = parallaxSinkConnected

  const isPlaying = playbackState === 'playing'
  const isLoadingTrack = playbackState === 'loading'
  const activeRemoteLoadProgress = isLoadingTrack
    && currentTrack
    && remoteLoadProgress
    && remoteLoadProgress.path === currentTrack.path
    ? remoteLoadProgress
    : null
  const loadingPercent = typeof activeRemoteLoadProgress?.percent === 'number'
    ? Math.max(0, Math.min(1, activeRemoteLoadProgress.percent))
    : null
  const loadingLabel = (() => {
    if (!isLoadingTrack || !currentTrack) return null
    if (loadingStatus) return loadingStatus
    if (!activeRemoteLoadProgress) return null
    if (activeRemoteLoadProgress?.stage === 'streaming') {
      const readySeconds = Math.max(0, activeRemoteLoadProgress.bufferedSeconds)
      const readyLabel = formatTime(readySeconds)
      const streamingLabel = currentTrack.sourceType && currentTrack.sourceType !== 'local' ? 'Streaming' : 'Buffering'
      if (loadingPercent !== null) {
        return `${streamingLabel} • ${readyLabel} ready • ${Math.round(loadingPercent * 100)}% downloaded`
      }
      return `${streamingLabel} • ${readyLabel} ready`
    }
    if (loadingPercent !== null) {
      return `Buffering ${Math.round(loadingPercent * 100)}% • ${activeRemoteLoadProgress?.chunkCount ?? 0} chunks`
    }
    if ((activeRemoteLoadProgress?.chunkCount ?? 0) > 0) {
      return `Buffering ${activeRemoteLoadProgress!.chunkCount} chunks`
    }
    return currentTrack.sourceType && currentTrack.sourceType !== 'local'
      ? 'Buffering remote track...'
      : 'Buffering track...'
  })()
  const resolvedChannelCount = currentTrack?.channels ?? null
  const isMultichannel = (resolvedChannelCount ?? 0) > 2
  const currentCodecProfile = currentTrack?.codecProfile?.toLowerCase() ?? ''
  const currentCodec = currentTrack?.codec?.toLowerCase() ?? ''
  const currentFormat = currentTrack?.format?.toLowerCase() ?? ''
  const showAtmosBadge = Boolean(
    currentTrack?.isAtmosJoc ||
    currentCodecProfile.includes('atmos') ||
    currentCodecProfile.includes('joc') ||
    currentCodec.includes('atmos') ||
    currentCodec.includes('joc') ||
    (currentTrack?.channels ?? 0) >= 12
  )
  const showEclipsaBadge = Boolean(currentTrack?.isIamf || currentCodec === 'iamf')
  const isHiRes = Boolean(
    (currentTrack?.sampleRate && currentTrack.sampleRate >= 88200) ||
    currentFormat === 'hi-res-lossless' ||
    currentCodec.includes('hi-res')
  )
  const isLossless = Boolean(
    !isHiRes && (
      currentFormat === 'flac' ||
      currentFormat === 'alac' ||
      currentFormat === 'wav' ||
      currentFormat === 'aiff' ||
      currentFormat === 'dsd' ||
      currentFormat === 'pcm' ||
      currentCodec.includes('flac') ||
      currentCodec.includes('alac')
    )
  )
  const isOpus = Boolean(
    !isLossless && !isHiRes && (
      currentFormat === 'opus' ||
      currentCodec.includes('opus') ||
      currentTrack?.sourceType === 'youtube_music'
    )
  )
  const isAac = Boolean(
    !isLossless && !isHiRes && !isOpus && !showAtmosBadge && (
      currentFormat === 'aac' ||
      currentFormat === 'm4a' ||
      currentCodec.includes('aac')
    )
  )
  const spatialMode = useAudioSettingsStore((s) => s.spatialMode)
  const isSpatialActive = spatialMode === 'binaural'
  const currentActiveTierId = (() => {
    if (selectedAudioQualityTier && isQualityTierAvailable(selectedAudioQualityTier, currentTrack)) {
      return selectedAudioQualityTier
    }
    if (isSpatialActive) {
      if (isHiRes && isQualityTierAvailable('hires-atmos', currentTrack)) return 'hires-atmos'
      if (isLossless && isQualityTierAvailable('lossless-atmos', currentTrack)) return 'lossless-atmos'
      if (isQualityTierAvailable('atmos', currentTrack)) return 'atmos'
    }
    if (showAtmosBadge && isQualityTierAvailable('atmos', currentTrack)) return 'atmos'
    if (isHiRes && isQualityTierAvailable('hires', currentTrack)) return 'hires'
    if (isLossless && isQualityTierAvailable('lossless', currentTrack)) return 'lossless'
    return 'normal'
  })()
  const outputDeviceLabel = (() => {
    return resolveOutputDeviceLabel(selectedOutputDeviceId, availableOutputDevices, {
      defaultRouteFallbackLabel: 'System Default Output',
      selectedFallbackLabel: 'Selected Output'
    }).label
  })()
  const transportInfoLine = resolveTransportInfoLine(
    transportInfoLineMode,
    outputDeviceLabel,
    currentTrack?.album
  )
  const bitPerfectStatusLabel = (() => {
    if (!bitPerfectModeActive || !nativeAudioOutputStatus?.bitPerfectActive) return null

    const backendLabel = (() => {
      switch (nativeAudioCapabilities.activeBackend) {
        case 'coreaudio':
          return 'CoreAudio'
        case 'wasapi-exclusive':
          return 'WASAPI Exclusive'
        case 'alsa-hw':
          return 'ALSA hw'
        default:
          return 'Native Output'
      }
    })()

    const sampleRate = nativeAudioOutputStatus.wireFormat.sampleRate ?? audioEngine.getSampleRate()
    const sampleRateLabel = sampleRate > 0 ? `${(sampleRate / 1000).toFixed(1)} kHz` : 'native rate'
    const exclusivityLabel = nativeAudioOutputStatus.transport ?? 'Native transport'
    return `${backendLabel} • ${sampleRateLabel} • ${exclusivityLabel}`
  })()
  const exclusiveDspStatusLabel = (() => {
    if (!exclusiveDspModeActive || !nativeAudioOutputStatus?.processing.exclusiveActive) return null
    const sampleRate = nativeAudioOutputStatus.processing.targetSampleRate
      ?? nativeAudioOutputStatus.wireFormat.sampleRate
    const rateLabel = sampleRate ? `${(sampleRate / 1000).toFixed(1)} kHz` : 'native rate'
    const resamplerLabel = nativeAudioOutputStatus.processing.resamplingActive ? 'Resampling' : 'Source rate'
    return `${rateLabel} • ${resamplerLabel} • ${nativeAudioOutputStatus.transport ?? 'Native transport'}`
  })()
  const normalizationReadout = (() => {
    if (bitPerfectModeActive) {
      return { value: 'BYP', dim: false, accent: false, off: true }
    }

    const gainMode = audioEngine.getNormalizationMode()
    if (!currentTrack) {
      return { value: '-', dim: true, accent: false, off: false }
    }
    if (!normalizationEnabled) {
      return { value: 'OFF', dim: false, accent: false, off: true }
    }

    const gainDb = audioEngine.getNormalizationGainDb()
    const rounded = Math.round(gainDb * 10) / 10
    const displayDb = Math.abs(rounded) < 0.05 ? 0 : rounded
    const sign = displayDb > 0 ? '+' : ''
    const approxPrefix = audioEngine.isNormalizationApproximate() ? '~' : ''
    return {
      value: `${approxPrefix}${sign}${displayDb.toFixed(1)}dB`,
      dim: false,
      accent: replayGainScanEnabled && gainMode === 'replaygain',
      off: false
    }
  })()

  const transportBarClassName = [
    'transport-bar',
    showPipelineShelf ? 'transport-has-pipeline-open' : '',
    showLyricsShelf ? 'transport-has-lyrics-open' : ''
  ].join(' ').trim()

  const handleLyricsToggle = () => {
    if (showLyricsShelf && lyricsPopoutIsOpen) {
      void window.electronAPI.lyricsPopout.close()
      closeLyricsShelf()
      return
    }
    toggleLyricsShelf()
  }

  return (
    <div
      className={transportBarClassName}
      data-controller-region="true"
      data-controller-region-id="transport"
      data-controller-group="transport-items"
      data-controller-axis="horizontal"
      data-controller-auto-items="true"
    >
      <button
        className={`pipeline-shelf-toggle${showPipelineShelf ? ' pipeline-shelf-toggle-open' : ''}`}
        onClick={togglePipelineShelf}
        title={showPipelineShelf ? 'Hide audio pipeline' : 'Show audio pipeline'}
        aria-label="Toggle audio pipeline shelf"
      >
        <svg width="14" height="8" viewBox="0 0 14 8" fill="none">
          <path
            d="M1 7l6-5 6 5"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      <AudioPipelineShelf />
      <TransportLyricsShelf />

      {/* Left: Track info */}
      <div className="transport-info">
        <div
          className="transport-artwork"
          onClick={() => setFullscreen(true)}
          data-controller-focusable="true"
          tabIndex={-1}
          role="button"
          aria-label="Open fullscreen player"
        >
          {currentTrack?.artworkHash ? (
            <AlbumArtwork hash={currentTrack.artworkHash} alt="Album art" variant="card" />
          ) : currentTrack?.artworkData ? (
            <img src={currentTrack.artworkData} alt="Album art" />
          ) : (
            <div className="artwork-placeholder">&#9835;</div>
          )}
          <div className="transport-artwork-overlay">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
              <path d="M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z"/>
            </svg>
          </div>
        </div>
        <div className="transport-text">
          <button
            type="button"
            ref={titleOuterRef}
            className={`now-playing-title now-playing-title-button${titleOverflows ? ' marquee-active' : ''}`}
            onClick={() => {
              void jumpToNowPlaying()
            }}
            disabled={!currentTrack}
            title="Jump to playing (J)"
            aria-label="Jump to playing (J)"
          >
            <span ref={titleInnerRef} className="now-playing-title-inner">
              {currentTrack?.title ?? 'No track playing'}
            </span>
          </button>
          <div className="transport-subline">
            <div className="now-playing-artist">
              {currentTrack?.artist?.trim()
                ? (
                  <ArtistNameLinks
                    artistText={currentTrack.artist}
                    artistNames={currentTrack.artistNames}
                    browseArtistText={currentTrack.albumArtist}
                    browseArtistNames={currentTrack.albumArtistNames}
                    onArtistClick={openArtistInLibrary}
                    className="now-playing-artist-links"
                    linkClassName="artist-name-link-inline"
                  />
                )
                : '-'}
            </div>
            <div className="transport-audio-quality-container" ref={qualityMenuRef}>
              <button
                type="button"
                className="transport-audio-badges-btn"
                onClick={() => setQualityMenuOpen((prev) => !prev)}
                title="Audio Quality - Click to switch tiers"
                aria-haspopup="menu"
                aria-expanded={qualityMenuOpen}
              >
                <div className="transport-audio-badges">
                  {showAtmosBadge && (
                    <span
                      className="transport-audio-badge transport-audio-badge-atmos"
                      title={
                        currentTrack?.sourceType === 'apple_music' || currentTrack?.path?.startsWith('apple_music://')
                          ? 'Apple Music catalog trait: Dolby Atmos (NOT supported by Astra internal fallback or Sidra Web Player; requires the native Apple Music app on Windows/macOS)'
                          : 'Dolby Atmos Spatial Audio'
                      }
                    >
                      ATMOS
                    </span>
                  )}
                  {showEclipsaBadge && (
                    <span
                      className="transport-audio-badge transport-audio-badge-eclipsa"
                      title="Eclipsa Audio (IAMF) source, decoded to 7.1.4"
                    >
                      ECL
                    </span>
                  )}
                  {isHiRes && (
                    <span
                      className="transport-audio-badge transport-audio-badge-hires"
                      title={
                        currentTrack?.sourceType === 'apple_music' || currentTrack?.path?.startsWith('apple_music://')
                          ? 'Apple Music catalog trait: Hi-Res (not targeted; Astra internal fallback plays lossy audio or 30s preview, and Sidra Web Player targets standard 16-bit/44.1-48 kHz Lossless)'
                          : `Hi-Res Audio${currentTrack?.bitDepth ? ` - ${currentTrack.bitDepth}-bit` : ''}${currentTrack?.sampleRate ? ` - ${(currentTrack.sampleRate / 1000).toFixed(1)}kHz` : ''}`
                      }
                    >
                      HI-RES
                    </span>
                  )}
                  {!isHiRes && isLossless && (
                    <span
                      className="transport-audio-badge transport-audio-badge-lossless"
                      title={
                        currentTrack?.sourceType === 'apple_music' || currentTrack?.path?.startsWith('apple_music://')
                          ? 'Apple Music catalog trait: Lossless (Astra internal fallback plays lossy audio or 30s preview; use Sidra Web Player on CastLabs + EVS build for real ALAC 16-bit/44.1-48 kHz Lossless)'
                          : `Lossless Audio - ${currentTrack?.format?.toUpperCase() ?? 'PCM'}`
                      }
                    >
                      LOSSLESS
                    </span>
                  )}
                  {isOpus && (
                    <span
                      className="transport-audio-badge transport-audio-badge-opus"
                      title="Opus 256kbps streaming"
                    >
                      OPUS
                    </span>
                  )}
                  {isAac && (
                    <span
                      className="transport-audio-badge transport-audio-badge-format"
                      title="AAC streaming"
                    >
                      AAC
                    </span>
                  )}
                  {isMultichannel && (
                    <span
                      className="transport-audio-badge transport-audio-badge-ch"
                      title={`${resolvedChannelCount} discrete channels`}
                    >
                      <span>{resolvedChannelCount}CH</span>
                    </span>
                  )}
                  {!showAtmosBadge && !showEclipsaBadge && !isHiRes && !isLossless && !isOpus && !isAac && !isMultichannel && (
                    <span
                      className="transport-audio-badge transport-audio-badge-format"
                      title="Standard Audio Quality"
                    >
                      NORMAL
                    </span>
                  )}
                  <svg
                    className={`transport-quality-chevron ${qualityMenuOpen ? 'open' : ''}`}
                    viewBox="0 0 12 12"
                    width="8"
                    height="8"
                  >
                    <path
                      d="M3 4.5L6 7.5L9 4.5"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      fill="none"
                    />
                  </svg>
                </div>
              </button>
              {qualityMenuOpen && (
                <div className="transport-quality-popover" role="menu" aria-label="Select Audio Quality Tier">
                  <div className="transport-quality-header">Audio Quality Tier</div>
                  {QUALITY_TIERS.map((tier) => {
                    const isAvailable = isQualityTierAvailable(tier.id, currentTrack)
                    const isActive = currentActiveTierId === tier.id && isAvailable
                    return (
                      <button
                        key={tier.id}
                        type="button"
                        className={`transport-quality-option ${isActive ? 'active' : ''} ${!isAvailable ? 'unavailable' : ''}`}
                        role="menuitem"
                        disabled={!isAvailable}
                        aria-disabled={!isAvailable}
                        onClick={async () => {
                          if (!isAvailable) return
                          setQualityMenuOpen(false)
                          await setAudioQualityTier(tier.id)
                        }}
                      >
                        <div className="transport-quality-option-info">
                          <div className="transport-quality-option-title-row">
                            <span className="transport-quality-option-name">{tier.label}</span>
                            {!isAvailable && (
                              <span className="transport-quality-unavailable-badge">Unavailable</span>
                            )}
                          </div>
                          <span className="transport-quality-option-desc">{tier.sublabel}</span>
                        </div>
                        {isActive && (
                          <svg className="transport-quality-check" viewBox="0 0 16 16" width="14" height="14">
                            <path
                              d="M3 8.5L6.5 12L13 4.5"
                              stroke="currentColor"
                              strokeWidth="2"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              fill="none"
                            />
                          </svg>
                        )}
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
          {transportInfoLine && (
            transportInfoLine.action === 'open-album' && currentTrack ? (
              <button
                type="button"
                className="transport-output-line transport-output-line-button"
                title={transportInfoLine.title}
                aria-label={transportInfoLine.title}
                onClick={() => {
                  void openAlbumInLibrary(
                    currentTrack.album,
                    currentTrack.artist,
                    currentTrack.albumArtist,
                    currentTrack.albumIdentityKey
                  )
                }}
              >
                {transportInfoLine.prefix && (
                  <span className="transport-output-line-prefix">{transportInfoLine.prefix}</span>
                )}
                <span className="transport-output-line-value">{transportInfoLine.value}</span>
              </button>
            ) : (
              <div className="transport-output-line" title={transportInfoLine.title}>
                {transportInfoLine.prefix && (
                  <span className="transport-output-line-prefix">{transportInfoLine.prefix}</span>
                )}
                <span className="transport-output-line-value">{transportInfoLine.value}</span>
              </div>
            )
          )}
          {bitPerfectStatusLabel && (
            <div className="transport-output-line" title={disabledControlMessage}>
              <span className="transport-output-line-prefix">BP</span>
              <span className="transport-output-line-value">{bitPerfectStatusLabel}</span>
            </div>
          )}
          {exclusiveDspStatusLabel && (
            <div className="transport-output-line" title="Verified native exclusive ownership with DSP processing active">
              <span className="transport-output-line-prefix">EX</span>
              <span className="transport-output-line-value">{exclusiveDspStatusLabel}</span>
            </div>
          )}
        </div>
        <button
          className={`transport-fav-btn ${isFavorite ? 'active' : ''}`}
          title={isAssociationTrack
            ? 'Unavailable for files opened from your file explorer'
            : isFavorite
              ? 'Remove from favorites'
              : 'Add to favorites'}
          onClick={() => currentTrack && toggleFavorite(currentTrack.path)}
          disabled={!currentTrack || isAssociationTrack}
        >
          {isFavorite ? (
            <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
              <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/>
            </svg>
          ) : (
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/>
            </svg>
          )}
        </button>
      </div>

      {/* Center: Controls + Waveform + Volume - single row */}
      <div className="transport-center">
        <div className="transport-controls">
          <button
            className={`control-btn control-btn-shuffle ${shuffle ? 'active' : ''}`}
            aria-label="Shuffle"
            onClick={toggleShuffle}
            disabled={transportControlsLocked}
            title={shuffle ? 'Shuffle on' : 'Shuffle off'}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
              <path d="M16 3h5v5" />
              <path d="M4 20 21 3" />
              <path d="M21 16v5h-5" />
              <path d="M15 15 21 21" />
              <path d="M4 4 9 9" />
            </svg>
          </button>
          <button
            className="control-btn control-btn-skip"
            aria-label="Previous"
            onClick={playPrevious}
            disabled={transportControlsLocked || resolvedQueueLength === 0}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <line x1="6" y1="5" x2="6" y2="19" />
              <polygon points="18,5 8,12 18,19" />
            </svg>
          </button>
          <button
            className="control-btn control-btn-play"
            onClick={togglePlay}
            disabled={transportControlsLocked || !currentTrack || isLoadingTrack}
            aria-label={isPlaying ? 'Pause' : 'Play'}
          >
            {isLoadingTrack ? (
              <div className="loading-spinner" />
            ) : isPlaying ? (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                <path d="M6 4h4v16H6V4zm8 0h4v16h-4V4z"/>
              </svg>
            ) : (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                <path d="M8 5v14l11-7z"/>
              </svg>
            )}
          </button>
          <button
            className="control-btn control-btn-skip"
            aria-label="Next"
            onClick={playNext}
            disabled={transportControlsLocked || resolvedQueueLength === 0}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <line x1="18" y1="5" x2="18" y2="19" />
              <polygon points="6,5 16,12 6,19" />
            </svg>
          </button>
          <button
            className={`control-btn control-btn-repeat ${repeat !== 'none' ? 'active' : ''}`}
            aria-label="Repeat"
            onClick={toggleRepeat}
            disabled={transportControlsLocked}
            title={repeat === 'none' ? 'Repeat off' : repeat === 'all' ? 'Repeat all' : 'Repeat one'}
          >
            {repeat === 'one' ? (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 7h13a4 4 0 0 1 4 4v1" />
                <polyline points="17 4 20 7 17 10" />
                <path d="M21 17H8a4 4 0 0 1-4-4v-1" />
                <polyline points="7 20 4 17 7 14" />
                <path d="M12 8v8" />
              </svg>
            ) : (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 7h13a4 4 0 0 1 4 4v1" />
                <polyline points="17 4 20 7 17 10" />
                <path d="M21 17H8a4 4 0 0 1-4-4v-1" />
                <polyline points="7 20 4 17 7 14" />
              </svg>
            )}
          </button>
        </div>

        {/* Waveform with floating time labels */}
        <TransportWaveformSection loadingLabel={loadingLabel} loadingPercent={loadingPercent} />

        {/* Volume */}
        <VolumeControl className="transport-volume" />
      </div>

      {/* Right: EQ + Queue/Info + File readout */}
      <div className="transport-right">
        <div className="transport-mini-lyrics-stack">
          <button
            className={`transport-mini-btn transport-mini-btn-split-top ${miniWindowState.isOpen ? 'active' : ''} ${miniWindowState.alwaysOnTop ? 'pinned' : ''}`}
            onClick={() => void (miniWindowState.isOpen
              ? window.electronAPI.miniPlayer.close()
              : window.electronAPI.miniPlayer.open())}
            title={miniWindowState.isOpen ? 'Close mini player' : 'Open mini player'}
            aria-label={miniWindowState.isOpen ? 'Close mini player' : 'Open mini player'}
            aria-pressed={miniWindowState.isOpen}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
              <line x1="7" y1="8.5" x2="17" y2="8.5" />
              <line x1="7" y1="12.5" x2="14" y2="12.5" />
            </svg>
          </button>
          <button
            className={`transport-lyrics-btn ${showLyricsShelf ? 'active' : ''}`}
            onClick={handleLyricsToggle}
            title={showLyricsShelf && lyricsPopoutIsOpen ? 'Close popped out lyrics' : 'Toggle lyrics shelf'}
            aria-label="Toggle lyrics shelf"
            aria-pressed={showLyricsShelf}
            disabled={!currentTrack}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <path d="M4 7h16" />
              <path d="M4 12h12" />
              <path d="M4 17h9" />
            </svg>
          </button>
        </div>
        <button
          className={`transport-eq-btn ${jamewiIsOpen ? 'enabled active' : ''}`}
          onClick={() => void window.electronAPI.jamewi?.toggle()}
          title={jamewiIsOpen ? 'Hide JAMeWi Dynamic Island' : 'Show JAMeWi Dynamic Island'}
          aria-label={jamewiIsOpen ? 'Hide JAMeWi Dynamic Island' : 'Show JAMeWi Dynamic Island'}
          aria-pressed={jamewiIsOpen}
          style={{ width: 38, minWidth: 38, padding: 0, justifyContent: 'center' }}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <rect x="2" y="7" width="20" height="10" rx="5" />
            <circle cx="7.5" cy="12" r="2" fill="currentColor" stroke="none" />
            <line x1="12" y1="12" x2="17" y2="12" />
          </svg>
        </button>

        {/* EQ toggle button with mini curve */}
        <button
          className={`transport-eq-btn ${showEQPopover ? 'active' : ''} ${eqEnabled ? 'enabled' : ''}${eqControlDisabled ? ' disabled' : ''}`}
          onClick={eqControlDisabled ? undefined : (() => setShowEQPopover(!showEQPopover))}
          title={eqControlDisabled ? disabledControlMessage : 'Toggle equalizer'}
          disabled={eqControlDisabled}
        >
          <span className="transport-eq-label">EQ</span>
          <EQResponsePreview className="transport-eq-curve" width={80} height={30} showFill={false} />
        </button>

        {/* Slowed & Reverb toggle button */}
        <button
          className={`transport-eq-btn ${slowedReverbEnabled ? 'enabled' : ''}`}
          onClick={toggleSlowedReverb}
          onContextMenu={(e) => {
            e.preventDefault()
            toggleSlowedReverbEnabled()
          }}
          title={
            slowedReverbEnabled
              ? 'Slowed & Reverb (Active) - Click to open settings, right-click to bypass'
              : 'Slowed & Reverb (Bypassed) - Click to open settings, right-click to enable'
          }
          style={{
            minWidth: 44,
            padding: '3px 8px',
            borderRadius: 6,
            background: slowedReverbEnabled ? 'rgba(168, 85, 247, 0.22)' : 'rgba(255, 255, 255, 0.04)',
            border: slowedReverbEnabled ? '1px solid #a855f7' : '1px solid rgba(255, 255, 255, 0.08)',
            color: slowedReverbEnabled ? '#d8b4fe' : '#94a3b8',
            fontWeight: 700,
            fontSize: '0.72rem',
            cursor: 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            letterSpacing: '0.04em',
            transition: 'all 0.15s ease',
          }}
        >
          S&R
        </button>

        {/* Queue + Info stacked vertically */}
        <div className="transport-qi-stack">
          <button
            className={`transport-qi-btn ${showQueue ? 'active' : ''}`}
            onClick={toggleQueue}
            title="Toggle queue"
            data-track-drop-queue-toggle
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
              <path d="M15 6H3v2h12V6zm0 4H3v2h12v-2zM3 16h8v-2H3v2zM17 6v8.18c-.31-.11-.65-.18-1-.18-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3V8h3V6h-5z"/>
            </svg>
          </button>
          <button
            className={`transport-qi-btn ${showInfoSidebar ? 'active' : ''}`}
            onClick={toggleInfoSidebar}
            title="Toggle track info"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
              <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-6h2v6zm0-8h-2V7h2v2z"/>
            </svg>
          </button>
          <button
            className={`transport-qi-btn ${showRightSidebar ? 'active' : ''}`}
            onClick={toggleRightSidebar}
            title="Toggle Right Sidebar (Queue & Synced Lyrics)"
            aria-label="Toggle Right Sidebar"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <rect x="3" y="3" width="18" height="18" rx="2" />
              <line x1="15" y1="3" x2="15" y2="21" />
            </svg>
          </button>
        </div>

        {/* File info readout - 2x2 grid */}
        <div className="transport-file-readout">
          <div className="readout-cell">
            <span className="readout-label">FMT</span>
            <span className="readout-value">{currentTrack?.format?.toUpperCase() ?? '-'}</span>
          </div>
          <div className="readout-cell">
            <span className="readout-label">BIT</span>
            <span className="readout-value">{currentTrack?.bitDepth ?? '-'}</span>
          </div>
          <div className="readout-cell">
            <span className="readout-label">KHZ</span>
            <span className="readout-value">{currentTrack?.sampleRate ? (currentTrack.sampleRate / 1000).toFixed(1) : '-'}</span>
          </div>
          <div className="readout-cell">
            <span className="readout-label">NORM</span>
            <span
              className={`readout-value${normalizationReadout.dim ? ' readout-value-dim' : ''}${normalizationReadout.accent ? ' readout-value-replaygain' : ''}${normalizationReadout.off ? ' readout-value-off' : ''}`}
            >
              {normalizationReadout.value}
            </span>
          </div>
        </div>
      </div>

      {/* EQ Popover */}
      {eqPopoverPresence.shouldRender && (
        <EQPopover
          presencePhase={eqPopoverPresence.phase}
          onClose={() => setShowEQPopover(false)}
        />
      )}
    </div>
  )
}
