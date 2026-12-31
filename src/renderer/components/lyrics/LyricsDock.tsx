import {
  type CSSProperties,
  type Dispatch,
  type ReactElement,
  type SetStateAction,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import { createPortal } from 'react-dom'
import { useLyricsDisplaySettingsStore, type LyricsAnimationSettingKey } from '../../stores/lyricsDisplaySettingsStore'
import { useLyricsStore } from '../../stores/lyricsStore'
import { usePlayerStore } from '../../stores/playerStore'
import { buildLyricsQuery, getLyricsRequestKey } from '../../utils/lyricsPresentation'
import LyricsAnimationPicker from './LyricsAnimationPicker'
import {
  describeLyricsAvailability,
  toLyricsSourceCandidate,
  type LyricsPayload,
  type LyricsSourceCandidate,
  type LyricsSyncType
} from '../../../types/lyrics'

type SyncTypeKey = LyricsSyncType

const SYNC_TYPE_COLORS: Record<SyncTypeKey, string> = {
  syllable: '#fde69b',
  word: '#aad1ff',
  line: '#c9f8da',
  unsynced: 'rgba(255, 255, 255, 0.7)'
}

const OFFSET_STEP_SEC = 0.25
const OFFSET_STEP_LARGE_SEC = 0.5

function resolveSyncTypeKey(rawType?: string | null): SyncTypeKey {
  if (!rawType) return 'unsynced'
  const normalized = rawType.toLowerCase()
  if (normalized.includes('unsync') || normalized.includes('plain')) return 'unsynced'
  if (normalized.includes('syllable')) return 'syllable'
  if (normalized.includes('word') || normalized.includes('rich')) return 'word'
  if (normalized.includes('line') || normalized.includes('sync')) return 'line'
  return 'unsynced'
}

function formatOffset(value: number): string {
  if (!Number.isFinite(value) || Math.abs(value) < 0.001) return '0.0s'
  const sign = value > 0 ? '+' : '-'
  const abs = Math.abs(value)
  const decimals = Math.abs(abs * 10 - Math.round(abs * 10)) > 0.01 ? 2 : 1
  return `${sign}${abs.toFixed(decimals)}s`
}

const SYNC_TYPE_LABELS: Record<SyncTypeKey, string> = {
  syllable: 'Syllable',
  word: 'Word',
  line: 'Line',
  unsynced: 'Plain'
}

function SyllableIcon(): ReactElement {
  return (
    <svg width="14" height="14" viewBox="0 0 1024 1024" fill="currentColor" aria-hidden="true">
      <rect x="636" y="239" width="389.981" height="233.271" rx="48" fillOpacity="0.5" />
      <path d="M0 335C0 289.745 0 267.118 14.0589 253.059C28.1177 239 50.7452 239 96 239H213C243.17 239 258.255 239 267.627 248.373C277 257.745 277 272.83 277 303V408C277 438.17 277 453.255 267.627 462.627C258.255 472 243.17 472 213 472H96C50.7452 472 28.1177 472 14.0589 457.941C0 443.882 0 421.255 0 376V335Z" />
      <path d="M337 304C337 273.83 337 258.745 346.373 249.373C355.745 240 370.83 240 401 240H460C505.255 240 527.882 240 541.941 254.059C556 268.118 556 290.745 556 336V377C556 422.255 556 444.882 541.941 458.941C527.882 473 505.255 473 460 473H401C370.83 473 355.745 473 346.373 463.627C337 454.255 337 439.17 337 409V304Z" fillOpacity="0.5" />
      <rect y="552.271" width="1024" height="233" rx="48" fillOpacity="0.5" />
    </svg>
  )
}

function WordIcon(): ReactElement {
  return (
    <svg width="14" height="14" viewBox="0 0 1024 1024" fill="currentColor" aria-hidden="true">
      <rect x="636" y="239" width="389.981" height="233.271" rx="48" fillOpacity="0.5" />
      <path d="M0 335C0 289.745 0 267.118 14.0589 253.059C28.1177 239 50.7452 239 96 239H213C243.17 239 258.255 239 267.627 248.373C277 257.745 277 272.83 277 303V408C277 438.17 277 453.255 267.627 462.627C258.255 472 243.17 472 213 472H96C50.7452 472 28.1177 472 14.0589 457.941C0 443.882 0 421.255 0 376V335Z" />
      <path d="M337 304C337 273.83 337 258.745 346.373 249.373C355.745 240 370.83 240 401 240H460C505.255 240 527.882 240 541.941 254.059C556 268.118 556 290.745 556 336V377C556 422.255 556 444.882 541.941 458.941C527.882 473 505.255 473 460 473H401C370.83 473 355.745 473 346.373 463.627C337 454.255 337 439.17 337 409V304Z" />
      <rect y="552.271" width="1024" height="233" rx="48" fillOpacity="0.5" />
    </svg>
  )
}

function LineIcon(): ReactElement {
  return (
    <svg width="14" height="14" viewBox="0 0 1024 1024" fill="currentColor" aria-hidden="true">
      <rect x="636" y="239" width="389.981" height="233.271" rx="48" />
      <path d="M0 335C0 289.745 0 267.118 14.0589 253.059C28.1177 239 50.7452 239 96 239H213C243.17 239 258.255 239 267.627 248.373C277 257.745 277 272.83 277 303V408C277 438.17 277 453.255 267.627 462.627C258.255 472 243.17 472 213 472H96C50.7452 472 28.1177 472 14.0589 457.941C0 443.882 0 421.255 0 376V335Z" />
      <path d="M337 304C337 273.83 337 258.745 346.373 249.373C355.745 240 370.83 240 401 240H460C505.255 240 527.882 240 541.941 254.059C556 268.118 556 290.745 556 336V377C556 422.255 556 444.882 541.941 458.941C527.882 473 505.255 473 460 473H401C370.83 473 355.745 473 346.373 463.627C337 454.255 337 439.17 337 409V304Z" />
      <rect y="552.271" width="1024" height="233" rx="48" fillOpacity="0.5" />
    </svg>
  )
}

function UnsyncedIcon(): ReactElement {
  return (
    <svg width="14" height="14" viewBox="0 0 1024 1024" fill="currentColor" aria-hidden="true">
      <rect x="636" y="239" width="389.981" height="233.271" rx="48" fillOpacity="0.5" />
      <path d="M0 335C0 289.745 0 267.118 14.0589 253.059C28.1177 239 50.7452 239 96 239H213C243.17 239 258.255 239 267.627 248.373C277 257.745 277 272.83 277 303V408C277 438.17 277 453.255 267.627 462.627C258.255 472 243.17 472 213 472H96C50.7452 472 28.1177 472 14.0589 457.941C0 443.882 0 421.255 0 376V335Z" fillOpacity="0.5" />
      <path d="M337 304C337 273.83 337 258.745 346.373 249.373C355.745 240 370.83 240 401 240H460C505.255 240 527.882 240 541.941 254.059C556 268.118 556 290.745 556 336V377C556 422.255 556 444.882 541.941 458.941C527.882 473 505.255 473 460 473H401C370.83 473 355.745 473 346.373 463.627C337 454.255 337 439.17 337 409V304Z" fillOpacity="0.5" />
      <rect y="552.271" width="1024" height="233" rx="48" fillOpacity="0.5" />
    </svg>
  )
}

function renderSyncTypeIcon(syncType: SyncTypeKey): ReactElement {
  switch (syncType) {
    case 'syllable':
      return <SyllableIcon />
    case 'word':
      return <WordIcon />
    case 'line':
      return <LineIcon />
    case 'unsynced':
    default:
      return <UnsyncedIcon />
  }
}

function TranslateIcon(): ReactElement {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path fill="currentColor" d="M9 3a1 1 0 0 1 .993.883L10 4v1h4a1 1 0 0 1 .116 1.993L14 7h-1.055c-.223 2.032-1.116 3.99-2.545 5.688q.785.683 1.735 1.266l.386.228l2.067-4.592a1 1 0 0 1 1.763-.115l.06.115l4.5 10a1 1 0 0 1-1.77.924l-.053-.104L18.003 18h-5.007l-1.084 2.41a1 1 0 0 1-1.866-.711l.042-.11l1.61-3.576a15.2 15.2 0 0 1-2.7-1.894c-1.287 1.136-2.848 2.098-4.627 2.81a1 1 0 1 1-.743-1.857c1.557-.623 2.887-1.441 3.972-2.382a11.5 11.5 0 0 1-1.978-3.34a1 1 0 0 1 1.873-.702A9.4 9.4 0 0 0 9 11.244c.989-1.227 1.625-2.576 1.877-3.931L10.928 7H4a1 1 0 0 1-.117-1.993L4 5h4V4a1 1 0 0 1 1-1m8.103 13L15.5 12.437L13.898 16z" />
    </svg>
  )
}

function RomanizeIcon(): ReactElement {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path fill="currentColor" d="M17 11a1 1 0 0 1 1 1v1h1.5a1.5 1.5 0 0 1 1.5 1.5v3a1.5 1.5 0 0 1-1.5 1.5H18v1a1 1 0 1 1-2 0v-1h-1.5a1.5 1.5 0 0 1-1.5-1.5v-3a1.5 1.5 0 0 1 1.5-1.5H16v-1a1 1 0 0 1 1-1M5 15a1 1 0 0 1 1 1v1a1 1 0 0 0 1 1h3a1 1 0 1 1 0 2H7a3 3 0 0 1-3-3v-1a1 1 0 0 1 1-1m14 0h-1v2h1zm-3 0h-1v2h1zM9.5 3a1 1 0 1 1 0 2H5v2h4a1 1 0 0 1 0 2H5v2h5a1 1 0 1 1 0 2H4.1A1.1 1.1 0 0 1 3 11.9V4.1A1.1 1.1 0 0 1 4.1 3ZM17 4a3 3 0 0 1 3 3v2a1 1 0 1 1-2 0V7a1 1 0 0 0-1-1h-3a1 1 0 1 1 0-2Z" />
    </svg>
  )
}

function EffectsIcon(): ReactElement {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path fill="currentColor" d="M12 2l1.8 5.2L19 9l-5.2 1.8L12 16l-1.8-5.2L5 9l5.2-1.8zM19 14l.9 2.6L22.5 17.5l-2.6.9L19 21l-.9-2.6-2.6-.9 2.6-.9zM5 15l.7 2 2 .7-2 .7L5 20.4l-.7-2-2-.7 2-.7z" />
    </svg>
  )
}

const EFFECT_TOGGLES: ReadonlyArray<{
  key: LyricsAnimationSettingKey
  label: string
  hint: string
}> = [
  { key: 'sustainedVocalEnabled', label: 'Held note emphasis', hint: 'Scale, vibrato and glow on long notes' },
  { key: 'lyricThreadEnabled', label: 'Lyric thread', hint: 'Glowing line that follows the sung word' },
  { key: 'lyricThreadParticlesEnabled', label: 'Thread particles', hint: 'Sparks along the thread' },
  { key: 'threadWordHitEnabled', label: 'Word hit pulse', hint: 'Brief pulse as each word starts' },
  { key: 'stylizedAnimationsEnabled', label: 'Glow and wobble', hint: 'Word glow bloom and wobble' },
  { key: 'letterWaveEnabled', label: 'Letter wave', hint: 'Per-letter rise on long words' },
  { key: 'hdrHighlightEnabled', label: 'HDR highlight', hint: 'Needs an HDR display' }
]

function isHdrDisplaySupported(): boolean {
  try {
    return typeof window !== 'undefined' && window.matchMedia('(dynamic-range: high)').matches
  } catch {
    return false
  }
}

function OffsetClockIcon(): ReactElement {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" aria-hidden="true">
      <g fill="none">
        <circle cx="12" cy="12" r="9" fill="currentColor" opacity=".16" />
        <circle cx="12" cy="12" r="9" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" />
        <path stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M11 8v5h5" />
      </g>
    </svg>
  )
}

function OffsetEarlierIcon(): ReactElement {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="currentColor" d="M6 13q-.425 0-.712-.288T5 12t.288-.712T6 11h12q.425 0 .713.288T19 12t-.288.713T18 13z" />
    </svg>
  )
}

function OffsetLaterIcon(): ReactElement {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="currentColor" d="M11 13H6q-.425 0-.712-.288T5 12t.288-.712T6 11h5V6q0-.425.288-.712T12 5t.713.288T13 6v5h5q.425 0 .713.288T19 12t-.288.713T18 13h-5v5q0 .425-.288.713T12 19t-.712-.288T11 18z" />
    </svg>
  )
}

function ChevronIcon(): ReactElement {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
      <path fillRule="evenodd" d="M5.22 8.22a.75.75 0 0 1 1.06 0L10 11.94l3.72-3.72a.75.75 0 1 1 1.06 1.06l-4.25 4.25a.75.75 0 0 1-1.06 0L5.22 9.28a.75.75 0 0 1 0-1.06Z" clipRule="evenodd" />
    </svg>
  )
}

function RefreshIcon(): ReactElement {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20 11a8.1 8.1 0 0 0 -15.5 -2m-.5 -4v4h4" />
      <path d="M4 13a8.1 8.1 0 0 0 15.5 2m.5 4v-4h-4" />
    </svg>
  )
}

function DockIcon(): ReactElement {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="4" width="18" height="6" rx="2" />
      <rect x="3" y="14" width="18" height="6" rx="2" />
      <path d="M8 7h8M8 17h5" />
    </svg>
  )
}

function resolvePayloadSyncType(lyrics?: LyricsPayload | null): SyncTypeKey {
  if (!lyrics || !lyrics.syncedLines || lyrics.syncedLines.length === 0) return 'unsynced'
  const hasWords = lyrics.syncedLines.some((line) => line.words && line.words.length > 0)
  return hasWords ? 'word' : 'line'
}

interface LyricsDockProps {
  syncOffsetSec: number
  onSyncOffsetSecChange: Dispatch<SetStateAction<number>>
  onExpand?: () => void
  onCollapse?: () => void
  compact?: boolean
  bottom?: number
  right?: number
  className?: string
  defaultCollapsed?: boolean
}

export default function LyricsDock({
  syncOffsetSec,
  onSyncOffsetSecChange,
  onExpand: _onExpand,
  onCollapse: _onCollapse,
  compact = false,
  bottom = 24,
  right = 24,
  className = '',
  defaultCollapsed = false
}: LyricsDockProps): ReactElement {
  const [isCollapsed, setIsCollapsed] = useState(defaultCollapsed)
  const [sourceMenuOpen, setSourceMenuOpen] = useState(false)
  const [showUnavailableSources, setShowUnavailableSources] = useState(false)
  const [offsetMenuOpen, setOffsetMenuOpen] = useState(false)
  const [sourceMenuCoords, setSourceMenuCoords] = useState<{ top?: number; bottom?: number; left: number } | null>(null)
  const [offsetMenuCoords, setOffsetMenuCoords] = useState<{ top?: number; bottom?: number; left: number } | null>(null)
  const [effectsMenuOpen, setEffectsMenuOpen] = useState(false)
  const [effectsMenuCoords, setEffectsMenuCoords] = useState<{ top?: number; bottom?: number; left: number; maxHeight: number } | null>(null)
  const effectsTriggerRef = useRef<HTMLButtonElement | null>(null)
  const effectsMenuRef = useRef<HTMLDivElement | null>(null)
  const hdrSupported = useMemo(() => isHdrDisplaySupported(), [])
  const setAnimationSetting = useLyricsDisplaySettingsStore((state) => state.setAnimationSetting)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [flashClass, setFlashClass] = useState('')
  const [offsetDraft, setOffsetDraft] = useState('')
  const skipOffsetCommitRef = useRef(false)

  const dockRef = useRef<HTMLDivElement | null>(null)
  const sourceTriggerRef = useRef<HTMLButtonElement | null>(null)
  const offsetIconRef = useRef<HTMLButtonElement | null>(null)
  const sourceMenuRef = useRef<HTMLDivElement | null>(null)
  const offsetMenuRef = useRef<HTMLDivElement | null>(null)
  const prevOffsetRef = useRef(syncOffsetSec)

  const settings = useLyricsDisplaySettingsStore((state) => state.settings)
  const toggleTranslations = useLyricsDisplaySettingsStore((state) => state.toggleTranslations)
  const toggleRomanization = useLyricsDisplaySettingsStore((state) => state.toggleRomanization)
  const togglePronunciationLead = useLyricsDisplaySettingsStore((state) => state.togglePronunciationLead)

  const currentResult = useLyricsStore((state) => state.currentResult)
  const currentTrackPath = useLyricsStore((state) => state.currentTrackPath)
  const discoveredSources = useLyricsStore((state) => state.discoveredSources)
  const sourceReports = useLyricsStore((state) => state.sourceReports)
  const discoveredTrackPath = useLyricsStore((state) => state.discoveredTrackPath)
  const isDiscoveringSources = useLyricsStore((state) => state.isDiscoveringSources)
  const discoverSources = useLyricsStore((state) => state.discoverSources)
  const applyDiscoveredSource = useLyricsStore((state) => state.applyDiscoveredSource)
  const refreshForTrack = useLyricsStore((state) => state.refreshForTrack)
  useEffect(() => {
    if (!effectsMenuOpen) return
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node
      if (effectsMenuRef.current?.contains(target) || effectsTriggerRef.current?.contains(target)) return
      setEffectsMenuOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setEffectsMenuOpen(false)
    }
    const onResize = () => setEffectsMenuOpen(false)
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKey)
    window.addEventListener('resize', onResize)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', onResize)
    }
  }, [effectsMenuOpen])

  const toggleEffectsMenu = useCallback((event?: React.MouseEvent) => {
    event?.stopPropagation()
    const trigger = effectsTriggerRef.current
    if (!trigger) return
    const rect = trigger.getBoundingClientRect()
    const spaceAbove = rect.top - 16
    const spaceBelow = window.innerHeight - rect.bottom - 16
    const openBelow = spaceAbove < 280 && spaceBelow > spaceAbove
    const bottom = openBelow ? undefined : Math.max(8, window.innerHeight - rect.top + 8)
    const top = openBelow ? Math.max(8, rect.bottom + 8) : undefined
    const maxHeight = Math.max(240, openBelow ? spaceBelow : spaceAbove)
    setSourceMenuOpen(false)
    setOffsetMenuOpen(false)
    setEffectsMenuCoords({
      top,
      bottom,
      left: Math.max(8, Math.min(window.innerWidth - 328, rect.left + rect.width / 2 - 160)),
      maxHeight
    })
    setEffectsMenuOpen((open) => !open)
  }, [])

  const currentTrack = usePlayerStore((state) => state.currentTrack)

  const lyricsQuery = useMemo(
    () => (currentTrack ? buildLyricsQuery(currentTrack) : null),
    [currentTrack]
  )
  const lyricsQueryKey = useMemo(() => getLyricsRequestKey(lyricsQuery), [lyricsQuery])

  useEffect(() => {
    if (!lyricsQuery?.path) return
    void discoverSources(lyricsQuery)
  }, [lyricsQuery, lyricsQueryKey, discoverSources])

  useEffect(() => {
    if (!sourceMenuOpen || !lyricsQuery) return
    if (sourceReports.length === 0) {
      void discoverSources(lyricsQuery)
    }
  }, [sourceMenuOpen, lyricsQuery, lyricsQueryKey, sourceReports.length, discoverSources])

  const availableSources = discoveredSources

  const activeLyricsSource = currentResult?.status === 'hit'
    ? currentResult.lyrics.sourceKey ?? currentResult.lyrics.source ?? null
    : null
  const activeSourceIndex = useMemo(() => {
    if (availableSources.length === 0) return -1
    const index = availableSources.findIndex((candidate) => candidate.source === activeLyricsSource)
    if (index >= 0) return index
    const providerIndex = availableSources.findIndex((c) =>
      c.provider === activeLyricsSource || c.source.startsWith(activeLyricsSource ?? '')
    )
    return providerIndex >= 0 ? providerIndex : 0
  }, [availableSources, activeLyricsSource])

  const currentProviderSyncType: SyncTypeKey = useMemo(() => {
    if (activeLyricsSource) {
      const candidate = availableSources.find((entry) => entry.source === activeLyricsSource)
      if (candidate?.syncType) return resolveSyncTypeKey(candidate.syncType)
    }
    if (currentResult?.status === 'hit') {
      return resolvePayloadSyncType(currentResult.lyrics)
    }
    const candidate = activeSourceIndex >= 0 ? availableSources[activeSourceIndex] : null
    return resolveSyncTypeKey(candidate?.syncType)
  }, [activeLyricsSource, currentResult, activeSourceIndex, availableSources])

  const sourceName = useMemo(() => {
    if (activeLyricsSource) {
      const match = availableSources.find((candidate) => candidate.source === activeLyricsSource)
      if (match?.label) return match.label
      return activeLyricsSource
    }
    if (currentResult?.status === 'hit') return 'Lyrics'
    return isDiscoveringSources ? 'Searching...' : 'No lyrics'
  }, [activeLyricsSource, availableSources, currentResult?.status, isDiscoveringSources])

  const positionLabel = availableSources.length > 0
    ? `${(activeSourceIndex >= 0 ? activeSourceIndex : 0) + 1}/${availableSources.length}`
    : ''

  const canCycle = availableSources.length > 1

  const handleCycleSource = useCallback((delta: number) => {
    if (availableSources.length === 0) return
    const path = currentTrackPath ?? discoveredTrackPath
    if (!path) return
    const base = activeSourceIndex >= 0 ? activeSourceIndex : 0
    const next = (base + delta + availableSources.length) % availableSources.length
    const candidate = availableSources[next]
    if (candidate) applyDiscoveredSource(path, candidate)
  }, [activeSourceIndex, applyDiscoveredSource, availableSources, currentTrackPath, discoveredTrackPath])

  const handleSelectSource = useCallback((candidate: LyricsSourceCandidate) => {
    const path = currentTrackPath ?? discoveredTrackPath
    if (path) applyDiscoveredSource(path, candidate)
    setSourceMenuOpen(false)
  }, [applyDiscoveredSource, currentTrackPath, discoveredTrackPath])

  const handleRefresh = useCallback(async () => {
    if (isRefreshing) return
    setIsRefreshing(true)
    try {
      await refreshForTrack(lyricsQuery)
    } finally {
      setIsRefreshing(false)
    }
  }, [isRefreshing, lyricsQuery, refreshForTrack])

  const adjustOffset = useCallback((delta: number) => {
    onSyncOffsetSecChange((current) => {
      const next = current + delta
      if (!Number.isFinite(next)) return current
      const rounded = Number(next.toFixed(2))
      return Object.is(rounded, -0) ? 0 : rounded
    })
  }, [onSyncOffsetSecChange])

  const commitOffsetDraft = useCallback(() => {
    if (skipOffsetCommitRef.current) {
      skipOffsetCommitRef.current = false
      return
    }
    const parsed = Number.parseFloat(offsetDraft.trim().replace(/s$/i, ''))
    if (Number.isFinite(parsed)) {
      const rounded = Number(parsed.toFixed(2))
      onSyncOffsetSecChange(Object.is(rounded, -0) ? 0 : rounded)
    }
  }, [offsetDraft, onSyncOffsetSecChange])

  // Hold-to-repeat steppers
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const isPointerDownRef = useRef(false)

  const stopHold = useCallback(() => {
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current)
      holdTimerRef.current = null
    }
    isPointerDownRef.current = false
  }, [])

  const startHold = useCallback((delta: number, event: React.PointerEvent) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    isPointerDownRef.current = true
    const baseStep = event.altKey || event.shiftKey ? OFFSET_STEP_LARGE_SEC : OFFSET_STEP_SEC
    const sign = delta > 0 ? 1 : -1
    adjustOffset(sign * baseStep)

    let interval = 180
    let ticks = 0
    const repeat = () => {
      if (!isPointerDownRef.current) return
      ticks += 1
      const multiplier = ticks >= 30 ? 20 : ticks >= 18 ? 8 : ticks >= 8 ? 2 : 1
      adjustOffset(sign * baseStep * multiplier)
      interval = Math.max(45, interval * 0.82)
      holdTimerRef.current = setTimeout(repeat, interval)
    }
    holdTimerRef.current = setTimeout(repeat, 400)
  }, [adjustOffset])

  useEffect(() => {
    setOffsetDraft(syncOffsetSec === 0 ? '0' : String(syncOffsetSec))
  }, [syncOffsetSec, offsetMenuOpen])

  // Offset flash animation
  useEffect(() => {
    if (syncOffsetSec !== prevOffsetRef.current) {
      const goingUp = syncOffsetSec >= prevOffsetRef.current
      prevOffsetRef.current = syncOffsetSec
      setFlashClass(
        goingUp
          ? 'blyrics-dock__offset-value--flash-up'
          : 'blyrics-dock__offset-value--flash-down'
      )
      const timer = setTimeout(() => setFlashClass(''), 320)
      return () => clearTimeout(timer)
    }
  }, [syncOffsetSec])

  // Close menus on outside click or escape
  useEffect(() => {
    if (!sourceMenuOpen && !offsetMenuOpen) return
    const handleOutsideClick = (event: MouseEvent) => {
      const target = event.target as Node
      if (
        (sourceMenuRef.current && sourceMenuRef.current.contains(target)) ||
        (offsetMenuRef.current && offsetMenuRef.current.contains(target)) ||
        (dockRef.current && dockRef.current.contains(target))
      ) {
        return
      }
      setSourceMenuOpen(false)
      setOffsetMenuOpen(false)
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setSourceMenuOpen(false)
        setOffsetMenuOpen(false)
      }
    }
    const handleResize = () => {
      setSourceMenuOpen(false)
      setOffsetMenuOpen(false)
    }
    document.addEventListener('click', handleOutsideClick)
    document.addEventListener('keydown', handleKeyDown)
    window.addEventListener('resize', handleResize)
    return () => {
      document.removeEventListener('click', handleOutsideClick)
      document.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('resize', handleResize)
    }
  }, [sourceMenuOpen, offsetMenuOpen])

  const handleToggleSourceMenu = useCallback((event: React.MouseEvent) => {
    event.stopPropagation()
    setOffsetMenuOpen(false)
    setSourceMenuOpen((open) => {
      const next = !open
      if (next && sourceTriggerRef.current) {
        const rect = sourceTriggerRef.current.getBoundingClientRect()
        const dock = dockRef.current
        const opensDown = dock?.getAttribute('data-position')?.startsWith('top') ?? false
        const menuWidth = 280
        const maxLeft = Math.max(8, window.innerWidth - menuWidth - 8)
        const left = Math.min(Math.max(8, rect.left - 4), maxLeft)
        setSourceMenuCoords({
          left,
          top: opensDown ? rect.bottom + 8 : undefined,
          bottom: opensDown ? undefined : window.innerHeight - rect.top + 8
        })
      }
      return next
    })
  }, [])

  // Double click reset for offset clock icon
  const clickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => {
    if (clickTimerRef.current) {
      clearTimeout(clickTimerRef.current)
      clickTimerRef.current = null
    }
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current)
      holdTimerRef.current = null
    }
  }, [])

  const handleOffsetIconClick = useCallback((event: React.MouseEvent) => {
    event.stopPropagation()
    if (clickTimerRef.current) return
    clickTimerRef.current = setTimeout(() => {
      clickTimerRef.current = null
      setSourceMenuOpen(false)
      setOffsetMenuOpen((open) => {
        const next = !open
        if (next && offsetIconRef.current) {
          const rect = offsetIconRef.current.getBoundingClientRect()
          const dock = dockRef.current
          const opensDown = dock?.getAttribute('data-position')?.startsWith('top') ?? false
          const menuWidth = 200
          const maxLeft = Math.max(8, window.innerWidth - menuWidth - 8)
          const left = Math.min(Math.max(8, rect.left - 4), maxLeft)
          setOffsetMenuCoords({
            left,
            top: opensDown ? rect.bottom + 8 : undefined,
            bottom: opensDown ? undefined : window.innerHeight - rect.top + 8
          })
        }
        return next
      })
    }, 220)
  }, [])

  const handleOffsetIconDoubleClick = useCallback((event: React.MouseEvent) => {
    event.preventDefault()
    if (clickTimerRef.current) {
      clearTimeout(clickTimerRef.current)
      clickTimerRef.current = null
    }
    onSyncOffsetSecChange(0)
  }, [onSyncOffsetSecChange])

  const accentColor = SYNC_TYPE_COLORS[currentProviderSyncType]

  const dockStyle: CSSProperties = {
    position: 'absolute',
    bottom,
    right,
    zIndex: 60,
    ['--dock-accent' as string]: accentColor
  }

  const groupedReports = useMemo(() => {
    const available: typeof sourceReports = []
    const unavailable: typeof sourceReports = []
    for (const report of sourceReports) {
      if (report.availability === 'available' && report.lyrics) available.push(report)
      else unavailable.push(report)
    }
    return { available, unavailable }
  }, [sourceReports])

  const romanizeTitle = [
    `Romanization: ${settings.romanizationEnabled ? 'Enabled' : 'Disabled'}`,
    `Lead mode: ${settings.pronunciationLeadEnabled ? 'Pronunciation lead' : 'Original text lead'}`,
    '(Right-click to toggle pronunciation lead)'
  ].join(' - ')

  if (isCollapsed) {
    return (
      <div
        ref={dockRef}
        className={`blyrics-dock blyrics-dock--collapsed ${compact ? 'blyrics-dock--compact' : ''} ${className}`.trim()}
        data-position="bottom-right"
        style={dockStyle}
        onDoubleClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className="blyrics-dock__control blyrics-dock__collapsed-trigger"
          aria-label="Expand lyrics dock"
          title="Expand dock"
          onClick={(e) => {
            e.stopPropagation()
            setIsCollapsed(false)
          }}
        >
          <DockIcon />
        </button>
      </div>
    )
  }

  return (
    <div
      ref={dockRef}
      className={`blyrics-dock ${compact ? 'blyrics-dock--compact' : ''} ${className}`.trim()}
      data-position="bottom-right"
      style={dockStyle}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      {/* Source menu dropdown portaled to body to match Sorona backdrop blur and escape clipping */}
      {sourceMenuOpen && sourceMenuCoords && typeof document !== 'undefined' && createPortal(
        <div
          ref={sourceMenuRef}
          className="blyrics-dock__menu blyrics-dock__menu--open"
          style={{
            position: 'fixed',
            boxSizing: 'border-box',
            maxWidth: 'min(280px, calc(100vw - 16px))',
            left: `${sourceMenuCoords.left}px`,
            top: sourceMenuCoords.top !== undefined ? `${sourceMenuCoords.top}px` : undefined,
            bottom: sourceMenuCoords.bottom !== undefined ? `${sourceMenuCoords.bottom}px` : undefined,
            ['--dock-accent' as string]: accentColor
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {sourceReports.length === 0 ? (
            <div className="blyrics-dock__menu-item" style={{ opacity: 0.6, cursor: 'default' }}>
              {isDiscoveringSources ? 'Searching sources...' : 'No online sources checked'}
            </div>
          ) : (
            <>
              {groupedReports.available.length === 0 ? (
                <div className="blyrics-dock__menu-item" style={{ opacity: 0.6, cursor: 'default' }}>
                  {isDiscoveringSources ? 'Searching sources...' : 'No available sources'}
                </div>
              ) : (
                groupedReports.available.map((report) => {
                  const candidate = toLyricsSourceCandidate(report)
                  const isActive = report.source === activeLyricsSource
                  const syncKey = resolveSyncTypeKey(report.syncType)
                  const reportColor = SYNC_TYPE_COLORS[syncKey]
                  return (
                    <button
                      key={report.source}
                      type="button"
                      title={`${report.label} (${SYNC_TYPE_LABELS[syncKey]})`}
                      className={`blyrics-dock__menu-item ${isActive ? 'blyrics-dock__menu-item--active' : ''}`}
                      onClick={(e) => {
                        e.stopPropagation()
                        if (candidate) handleSelectSource(candidate)
                      }}
                    >
                      <span className="blyrics-dock__menu-icon" style={{ color: reportColor }}>
                        {renderSyncTypeIcon(syncKey)}
                      </span>
                      <span>{report.label}</span>
                      <span style={{ marginLeft: 'auto', fontSize: '0.68rem', opacity: 0.72 }}>
                        {SYNC_TYPE_LABELS[syncKey]}
                      </span>
                    </button>
                  )
                })
              )}
              {groupedReports.unavailable.length > 0 && (
                <>
                  <button
                    type="button"
                    className="blyrics-dock__menu-item"
                    style={{ opacity: 0.6, fontSize: '0.72rem', marginTop: 2 }}
                    onClick={(e) => {
                      e.stopPropagation()
                      setShowUnavailableSources((open) => !open)
                    }}
                  >
                    <span>{showUnavailableSources ? 'Hide' : 'Show'} unavailable ({groupedReports.unavailable.length})</span>
                  </button>
                  {showUnavailableSources && groupedReports.unavailable.map((report) => {
                    const syncKey = resolveSyncTypeKey(report.syncType)
                    const reportColor = SYNC_TYPE_COLORS[syncKey]
                    const statusText = describeLyricsAvailability(report)
                    return (
                      <button
                        key={report.source}
                        type="button"
                        disabled
                        title={`${report.label} (${SYNC_TYPE_LABELS[syncKey]}): ${statusText}`}
                        className="blyrics-dock__menu-item"
                        style={{ opacity: 0.45, cursor: 'default' }}
                      >
                        <span className="blyrics-dock__menu-icon" style={{ color: reportColor, flexShrink: 0 }}>
                          {renderSyncTypeIcon(syncKey)}
                        </span>
                        <span style={{ flexShrink: 0 }}>{report.label}</span>
                        <span
                          style={{
                            marginLeft: 'auto',
                            minWidth: 0,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                            fontSize: '0.68rem',
                            opacity: 0.8
                          }}
                        >
                          {SYNC_TYPE_LABELS[syncKey]} · {statusText}
                        </span>
                      </button>
                    )
                  })}
                </>
              )}
            </>
          )}
        </div>,
        document.body
      )}

      {/* Offset quick menu dropdown portaled to body */}
      {offsetMenuOpen && offsetMenuCoords && typeof document !== 'undefined' && createPortal(
        <div
          ref={offsetMenuRef}
          className="blyrics-dock__menu blyrics-dock__menu--offset blyrics-dock__menu--open"
          style={{
            position: 'fixed',
            left: `${offsetMenuCoords.left}px`,
            top: offsetMenuCoords.top !== undefined ? `${offsetMenuCoords.top}px` : undefined,
            bottom: offsetMenuCoords.bottom !== undefined ? `${offsetMenuCoords.bottom}px` : undefined,
            ['--dock-accent' as string]: accentColor
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="blyrics-dock__offset-row">
            <span
              className="blyrics-dock__offset-row-label"
              onDoubleClick={() => onSyncOffsetSecChange(0)}
              title="Double-click to reset"
            >
              Sync Offset
            </span>
            <div className="blyrics-dock__offset-row-controls">
              <button
                type="button"
                className="blyrics-dock__offset-row-step"
                aria-label="Shift earlier"
                title="Shift earlier (-0.25s)"
                onClick={(e) => {
                  e.stopPropagation()
                  adjustOffset(-OFFSET_STEP_SEC)
                }}
              >
                <OffsetEarlierIcon />
              </button>
              <span className={`blyrics-dock__offset-value ${flashClass}`}>
                {formatOffset(syncOffsetSec)}
              </span>
              <button
                type="button"
                className="blyrics-dock__offset-row-step"
                aria-label="Shift later"
                title="Shift later (+0.25s)"
                onClick={(e) => {
                  e.stopPropagation()
                  adjustOffset(OFFSET_STEP_SEC)
                }}
              >
                <OffsetLaterIcon />
              </button>
            </div>
          </div>
          <div
            className="blyrics-dock__offset-row"
            style={{ paddingTop: 2, paddingBottom: 2 }}
          >
            <label
              htmlFor="blyrics-dock-offset-input"
              className="blyrics-dock__offset-row-label"
              style={{ opacity: 0.72, fontSize: '11px' }}
            >
              Custom (sec)
            </label>
            <input
              id="blyrics-dock-offset-input"
              type="number"
              step="0.1"
              aria-label="Custom lyrics sync offset in seconds"
              value={offsetDraft}
              onFocus={() => { skipOffsetCommitRef.current = false }}
              onChange={(e) => {
                skipOffsetCommitRef.current = false
                setOffsetDraft(e.target.value)
              }}
              onBlur={commitOffsetDraft}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  skipOffsetCommitRef.current = false
                  commitOffsetDraft()
                } else if (e.key === 'Escape') {
                  e.preventDefault()
                  skipOffsetCommitRef.current = true
                  setOffsetDraft(syncOffsetSec === 0 ? '0' : String(syncOffsetSec))
                  setOffsetMenuOpen(false)
                }
              }}
              onClick={(e) => e.stopPropagation()}
              style={{
                width: 84,
                padding: '3px 7px',
                borderRadius: 6,
                border: '1px solid rgba(255, 255, 255, 0.16)',
                background: 'rgba(255, 255, 255, 0.08)',
                color: '#fff',
                fontSize: 12,
                fontWeight: 600,
                fontVariantNumeric: 'tabular-nums',
                textAlign: 'right',
                outline: 'none'
              }}
            />
          </div>
          <button
            type="button"
            className="blyrics-dock__offset-reset"
            onClick={(e) => {
              e.stopPropagation()
              onSyncOffsetSecChange(0)
            }}
          >
            Reset
          </button>
        </div>,
        document.body
      )}

      <div className="blyrics-dock__inner">
        <div className="blyrics-dock__controls">
          {/* Source Slot */}
          <div className={`blyrics-dock__source ${isDiscoveringSources ? 'blyrics-dock__source--busy' : ''}`}>
            {canCycle && (
              <button
                type="button"
                className="blyrics-dock__cycle blyrics-dock__cycle--prev"
                aria-label="Previous lyrics source"
                title="Previous lyrics source"
                onClick={(e) => {
                  e.stopPropagation()
                  handleCycleSource(-1)
                }}
              >
                <ChevronIcon />
              </button>
            )}

            <button
              ref={sourceTriggerRef}
              type="button"
              className="blyrics-dock__source-trigger"
              aria-label="Choose lyrics source"
              title="Choose lyrics source"
              onClick={handleToggleSourceMenu}
            >
              <span
                className="blyrics-dock__source-icon"
                style={{ color: accentColor }}
              >
                {renderSyncTypeIcon(currentProviderSyncType)}
              </span>
              <span className="blyrics-dock__source-label">
                <span className="blyrics-dock__source-name">{sourceName}</span>
                {positionLabel && (
                  <span className="blyrics-dock__source-position">{positionLabel}</span>
                )}
              </span>
            </button>

            {canCycle && (
              <button
                type="button"
                className="blyrics-dock__cycle blyrics-dock__cycle--next"
                aria-label="Next lyrics source"
                title="Next lyrics source"
                onClick={(e) => {
                  e.stopPropagation()
                  handleCycleSource(1)
                }}
              >
                <ChevronIcon />
              </button>
            )}
          </div>

          <span className="blyrics-dock__divider" aria-hidden="true" />

          {/* Translation Toggle */}
          <button
            type="button"
            className={`blyrics-dock__control ${settings.translationsEnabled ? 'blyrics-dock__control--active' : ''}`}
            aria-label="Toggle translation"
            aria-pressed={settings.translationsEnabled}
            title={settings.translationsEnabled ? 'Hide translation' : 'Show translation'}
            onClick={toggleTranslations}
          >
            <TranslateIcon />
          </button>

          {/* Romanize / Pronunciation Toggle (right click for pronunciation lead) */}
          <button
            type="button"
            className={`blyrics-dock__control ${
              settings.romanizationEnabled || settings.pronunciationLeadEnabled
                ? 'blyrics-dock__control--active'
                : ''
            }`}
            aria-label="Toggle romanization"
            aria-pressed={settings.romanizationEnabled || settings.pronunciationLeadEnabled}
            title={romanizeTitle}
            onClick={toggleRomanization}
            onContextMenu={(event) => {
              event.preventDefault()
              togglePronunciationLead()
            }}
          >
            <RomanizeIcon />
          </button>

          <button
            ref={effectsTriggerRef}
            type="button"
            className={`blyrics-dock__control ${effectsMenuOpen ? 'blyrics-dock__control--active' : ''}`}
            aria-label="Lyrics animations"
            aria-expanded={effectsMenuOpen}
            title="Lyrics animations"
            onClick={toggleEffectsMenu}
          >
            <EffectsIcon />
          </button>

          <span className="blyrics-dock__divider" aria-hidden="true" />

          {/* Sync Offset Controller */}
          <div className="blyrics-dock__offset">
            <button
              ref={offsetIconRef}
              type="button"
              className="blyrics-dock__offset-icon"
              aria-label="Lyrics sync offset (click for menu, double click to reset)"
              title="Lyrics sync offset (click for menu, double click to reset)"
              onClick={handleOffsetIconClick}
              onDoubleClick={handleOffsetIconDoubleClick}
            >
              <OffsetClockIcon />
            </button>

            <button
              type="button"
              className="blyrics-dock__offset-step"
              aria-label="Shift lyrics earlier"
              title="Shift lyrics earlier (-0.25s, Alt for -0.5s, hold to repeat)"
              onPointerDown={(e) => startHold(-OFFSET_STEP_SEC, e)}
              onPointerUp={stopHold}
              onPointerCancel={stopHold}
              onPointerLeave={stopHold}
              onClick={(e) => {
                if (e.detail === 0) adjustOffset(-OFFSET_STEP_SEC)
              }}
            >
              <OffsetEarlierIcon />
            </button>

            <span className={`blyrics-dock__offset-value ${flashClass}`} aria-live="polite">
              {formatOffset(syncOffsetSec)}
            </span>

            <button
              type="button"
              className="blyrics-dock__offset-step"
              aria-label="Shift lyrics later"
              title="Shift lyrics later (+0.25s, Alt for +0.5s, hold to repeat)"
              onPointerDown={(e) => startHold(OFFSET_STEP_SEC, e)}
              onPointerUp={stopHold}
              onPointerCancel={stopHold}
              onPointerLeave={stopHold}
              onClick={(e) => {
                if (e.detail === 0) adjustOffset(OFFSET_STEP_SEC)
              }}
            >
              <OffsetLaterIcon />
            </button>
          </div>

          <span className="blyrics-dock__divider" aria-hidden="true" />

          {/* Refresh Button */}
          <button
            type="button"
            className={`blyrics-dock__control blyrics-dock__refresh ${
              isRefreshing ? 'blyrics-dock__refresh--busy' : ''
            }`}
            aria-label="Refresh lyrics"
            title="Refresh lyrics"
            onClick={() => void handleRefresh()}
          >
            <RefreshIcon />
          </button>

          {/* Dock Collapse Button (replaces fullscreen button; collapses dock into single button) */}
          <button
            type="button"
            className="blyrics-dock__control blyrics-dock__collapse-btn"
            aria-label="Collapse lyrics dock"
            title="Collapse dock"
            onClick={(e) => {
              e.stopPropagation()
              setIsCollapsed(true)
              setSourceMenuOpen(false)
              setOffsetMenuOpen(false)
              setEffectsMenuOpen(false)
            }}
          >
            <DockIcon />
          </button>
        </div>
      </div>

      {effectsMenuOpen && effectsMenuCoords && createPortal(
        <div
          ref={effectsMenuRef}
          role="menu"
          aria-label="Lyrics animations"
          onClick={(e) => e.stopPropagation()}
          style={{
            position: 'fixed',
            top: effectsMenuCoords.top,
            bottom: effectsMenuCoords.bottom,
            left: effectsMenuCoords.left,
            width: 320,
            maxHeight: effectsMenuCoords.maxHeight,
            overflowY: 'auto',
            overscrollBehavior: 'contain',
            zIndex: 2147483000,
            padding: 8,
            borderRadius: 14,
            background: 'rgba(20, 20, 24, 0.94)',
            backdropFilter: 'blur(18px) saturate(1.4)',
            boxShadow: 'inset 0 0 0 1px rgba(255,255,255,0.08), 0 12px 32px rgba(0,0,0,0.45)',
            color: '#fff'
          }}
        >
          <LyricsAnimationPicker />
          <div
            aria-hidden="true"
            style={{ height: 1, margin: '0 2px 6px', background: 'rgba(255,255,255,0.08)' }}
          />
          <button
            type="button"
            role="menuitemcheckbox"
            aria-checked={settings.pronunciationLeadEnabled}
            title="Show pronunciation above original lyrics when available"
            onClick={togglePronunciationLead}
            style={{
              display: 'flex',
              width: '100%',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              padding: '7px 10px',
              border: 0,
              borderRadius: 9,
              background: 'transparent',
              color: 'inherit',
              cursor: 'pointer',
              font: 'inherit',
              fontSize: 12.5,
              textAlign: 'left'
            }}
          >
            <span>Pronunciation lead</span>
            <span
              aria-hidden="true"
              style={{
                width: 28,
                height: 16,
                borderRadius: 8,
                background: settings.pronunciationLeadEnabled ? '#d4a64a' : 'rgba(255,255,255,0.18)',
                position: 'relative',
                flex: '0 0 auto'
              }}
            >
              <span
                style={{
                  position: 'absolute',
                  top: 2,
                  left: settings.pronunciationLeadEnabled ? 14 : 2,
                  width: 12,
                  height: 12,
                  borderRadius: '50%',
                  background: '#fff',
                  transition: 'left 0.16s ease'
                }}
              />
            </span>
          </button>
          {EFFECT_TOGGLES.map((entry) => {
            const unsupported = entry.key === 'hdrHighlightEnabled' && !hdrSupported
            const checked = settings[entry.key]
            return (
              <button
                key={entry.key}
                type="button"
                role="menuitemcheckbox"
                aria-checked={checked}
                disabled={unsupported}
                title={unsupported ? 'This display does not report HDR support' : entry.hint}
                onClick={() => setAnimationSetting(entry.key, !checked)}
                style={{
                  display: 'flex',
                  width: '100%',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  padding: '7px 10px',
                  border: 0,
                  borderRadius: 9,
                  background: 'transparent',
                  color: unsupported ? 'rgba(255,255,255,0.35)' : 'inherit',
                  cursor: unsupported ? 'not-allowed' : 'pointer',
                  font: 'inherit',
                  fontSize: 12.5,
                  textAlign: 'left'
                }}
              >
                <span>{entry.label}</span>
                <span
                  aria-hidden="true"
                  style={{
                    width: 28,
                    height: 16,
                    borderRadius: 8,
                    background: checked && !unsupported ? '#d4a64a' : 'rgba(255,255,255,0.18)',
                    position: 'relative',
                    flex: '0 0 auto'
                  }}
                >
                  <span
                    style={{
                      position: 'absolute',
                      top: 2,
                      left: checked ? 14 : 2,
                      width: 12,
                      height: 12,
                      borderRadius: '50%',
                      background: '#fff',
                      transition: 'left 0.16s ease'
                    }}
                  />
                </span>
              </button>
            )
          })}
        </div>,
        document.body
      )}
    </div>
  )
}
