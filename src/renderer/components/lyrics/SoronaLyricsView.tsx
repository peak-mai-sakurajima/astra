import {
  type CSSProperties,
  type FC,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { usePlayerStore } from '../../stores/playerStore'
import { useLyricsStore } from '../../stores/lyricsStore'
import { useLyricsDisplaySettingsStore } from '../../stores/lyricsDisplaySettingsStore'
import { type DbTrack, useLibraryStore } from '../../stores/libraryStore'
import { usePlaybackClock } from '../../hooks/usePlaybackClock'
import AlbumArtwork from '../library/AlbumArtwork'
import {
  describeLyricsAvailability,
  toLyricsSourceCandidate,
  type LyricsFurigana,
  type LyricsLine
} from '../../../types/lyrics'
import {
  buildLyricsQuery,
  getLyricsRequestKey,
  getActiveLyricsResult,
  resolveLyricsBodyState,
  DEFAULT_LYRICS_BODY_COPY
} from '../../utils/lyricsPresentation'
import BraccatoLyrics from './BraccatoLyrics'
import LyricsAnimationPicker from './LyricsAnimationPicker'

interface SoronaLyricsViewProps {
  onClose?: () => void
  isFullscreen?: boolean
}

type TabType = 'UP NEXT' | 'LYRICS' | 'COMMENTS' | 'RELATED'

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00'
  const mins = Math.floor(seconds / 60)
  const secs = Math.floor(seconds % 60)
  return `${mins}:${secs.toString().padStart(2, '0')}`
}

// Kana to Romaji mapping for Japanese pronunciation fallback
export const KANA_MAP: Record<string, string> = {
  '\u304d\u3083': 'kya', '\u304d\u3085': 'kyu', '\u304d\u3087': 'kyo',
  '\u3057\u3083': 'sha', '\u3057\u3085': 'shu', '\u3057\u3087': 'sho',
  '\u3061\u3083': 'cha', '\u3061\u3085': 'chu', '\u3061\u3087': 'cho',
  '\u306b\u3083': 'nya', '\u306b\u3085': 'nyu', '\u306b\u3087': 'nyo',
  '\u3072\u3083': 'hya', '\u3072\u3085': 'hyu', '\u3072\u3087': 'hyo',
  '\u307f\u3083': 'mya', '\u307f\u3085': 'myu', '\u307f\u3087': 'myo',
  '\u308a\u3083': 'rya', '\u308a\u3085': 'ryu', '\u308a\u3087': 'ryo',
  '\u304e\u3083': 'gya', '\u304e\u3085': 'gyu', '\u304e\u3087': 'gyo',
  '\u3058\u3083': 'ja', '\u3058\u3085': 'ju', '\u3058\u3087': 'jo',
  '\u3073\u3083': 'bya', '\u3073\u3085': 'byu', '\u3073\u3087': 'byo',
  '\u3074\u3083': 'pya', '\u3074\u3085': 'pyu', '\u3074\u3087': 'pyo',
  '\u3042': 'a', '\u3044': 'i', '\u3046': 'u', '\u3048': 'e', '\u304a': 'o',
  '\u304b': 'ka', '\u304d': 'ki', '\u304f': 'ku', '\u3051': 'ke', '\u3053': 'ko',
  '\u3055': 'sa', '\u3057': 'shi', '\u3059': 'su', '\u305b': 'se', '\u305d': 'so',
  '\u305f': 'ta', '\u3061': 'chi', '\u3064': 'tsu', '\u3066': 'te', '\u3068': 'to',
  '\u306a': 'na', '\u306b': 'ni', '\u306c': 'nu', '\u306d': 'ne', '\u306e': 'no',
  '\u306f': 'ha', '\u3072': 'hi', '\u3075': 'fu', '\u3078': 'he', '\u307b': 'ho',
  '\u307e': 'ma', '\u307f': 'mi', '\u3080': 'mu', '\u3081': 'me', '\u3082': 'mo',
  '\u3084': 'ya', '\u3086': 'yu', '\u3088': 'yo',
  '\u3089': 'ra', '\u308a': 'ri', '\u308b': 'ru', '\u308c': 're', '\u308d': 'ro',
  '\u308f': 'wa', '\u3092': 'wo', '\u3093': 'n',
  '\u304c': 'ga', '\u304e': 'gi', '\u3050': 'gu', '\u3052': 'ge', '\u3054': 'go',
  '\u3056': 'za', '\u3058': 'ji', '\u305a': 'zu', '\u305c': 'ze', '\u305e': 'zo',
  '\u3060': 'da', '\u3062': 'ji', '\u3065': 'zu', '\u3067': 'de', '\u3069': 'do',
  '\u3070': 'ba', '\u3073': 'bi', '\u3076': 'bu', '\u3079': 'be', '\u307c': 'bo',
  '\u3071': 'pa', '\u3074': 'pi', '\u3077': 'pu', '\u307a': 'pe', '\u307d': 'po',
}

export function katakanaToHiragana(text: string): string {
  return text.replace(/[\u30a1-\u30f6]/g, (ch) =>
    String.fromCharCode(ch.charCodeAt(0) - 0x60)
  )
}

export function transliterateKana(text: string): string {
  const hira = katakanaToHiragana(text)
  let out = ''
  let i = 0
  let isSmallTsu = false

  while (i < hira.length) {
    if (hira[i] === '\u3063') {
      isSmallTsu = true
      i++
      continue
    }
    const pair = hira.slice(i, i + 2)
    if (KANA_MAP[pair]) {
      let rom = KANA_MAP[pair]
      if (isSmallTsu && rom.length > 0) {
        rom = rom[0] + rom
        isSmallTsu = false
      }
      out += (out.length > 0 ? ' ' : '') + rom
      i += 2
      continue
    }
    const single = hira[i]
    if (KANA_MAP[single]) {
      let rom = KANA_MAP[single]
      if (isSmallTsu && rom.length > 0) {
        rom = rom[0] + rom
        isSmallTsu = false
      }
      out += (out.length > 0 ? ' ' : '') + rom
      i++
      continue
    }
    isSmallTsu = false
    out += single
    i++
  }
  return out.trim()
}

export function hasJapaneseKana(text: string): boolean {
  return /[\u3040-\u309f\u30a0-\u30ff]/.test(text)
}

export function extractPronunciationText(line: LyricsLine, romanizationEnabled: boolean): string | null {
  if (line.furigana && line.furigana.length > 0) {
    let result = line.text
    const sorted = [...line.furigana].sort((a, b) => b.start - a.start)
    for (const entry of sorted) {
      if (entry.start >= 0 && entry.end <= result.length) {
        result = result.slice(0, entry.start) + entry.reading + result.slice(entry.end)
      }
    }
    if (result !== line.text) return result
  }
  if (romanizationEnabled && typeof line.romanization === 'string') {
    const rom = line.romanization.trim()
    if (rom && rom.toLowerCase() !== line.text.trim().toLowerCase()) return rom
  }
  if (romanizationEnabled && hasJapaneseKana(line.text)) {
    const rom = transliterateKana(line.text)
    if (rom && rom !== line.text) return rom
  }
  return null
}

export function renderTextWithFurigana(
  text: string,
  furigana: LyricsFurigana[] | undefined,
  enabled: boolean
): ReactNode {
  if (!enabled || !furigana || furigana.length === 0) return text

  const parts: ReactNode[] = []
  let cursor = 0
  const sorted = [...furigana].sort((a, b) => a.start - b.start)

  sorted.forEach((entry, index) => {
    if (entry.start < cursor || entry.end > text.length) return
    if (entry.start > cursor) {
      parts.push(text.slice(cursor, entry.start))
    }
    parts.push(
      <ruby key={`ruby-${entry.start}-${entry.end}-${index}`} style={{ rubyPosition: 'over' }}>
        {text.slice(entry.start, entry.end)}
        <rt style={{ fontSize: '0.52em', color: '#93c5fd', fontWeight: 600 }}>{entry.reading}</rt>
      </ruby>
    )
    cursor = entry.end
  })

  if (cursor < text.length) {
    parts.push(text.slice(cursor))
  }

  return parts.length > 0 ? parts : text
}

function DockExpand({
  expanded,
  width,
  children,
}: {
  expanded: boolean
  width: number
  children: ReactNode
}) {
  return (
    <span
      style={{
        display: 'flex',
        alignItems: 'center',
        overflow: 'hidden',
        maxWidth: expanded ? width : 0,
        opacity: expanded ? 1 : 0,
        transition: 'max-width 0.24s ease, opacity 0.16s ease',
        flex: '0 0 auto',
      }}
    >
      {children}
    </span>
  )
}

function DockDivider({ visible = true }: { visible?: boolean }) {
  return (
    <span
      aria-hidden
      style={{
        flex: '0 0 auto',
        width: visible ? 1 : 0,
        height: 24,
        margin: visible ? '0 1px' : 0,
        backgroundColor: 'rgba(255, 255, 255, 0.16)',
        opacity: visible ? 1 : 0,
        transition: 'width 0.22s ease, margin 0.22s ease, opacity 0.16s ease',
      }}
    />
  )
}

const DOCK_GOLD_STYLE: CSSProperties = {
  width: 34,
  height: 34,
  borderRadius: 11,
  border: '1px solid rgba(255, 231, 174, 0.45)',
  background: 'linear-gradient(180deg, #c9a24a 0%, #9c7826 55%, #7d5d18 100%)',
  boxShadow:
    'inset 0 1px 0 rgba(255, 248, 220, 0.55), inset 0 -1px 0 rgba(0, 0, 0, 0.28), 0 2px 6px rgba(0, 0, 0, 0.38)',
  color: '#fffdf2',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  cursor: 'pointer',
  padding: 0,
  transition: 'filter 0.15s ease, transform 0.15s ease',
}

const DOCK_GLASS_STYLE: CSSProperties = {
  width: 34,
  height: 34,
  borderRadius: 11,
  border: '1px solid transparent',
  backgroundColor: 'transparent',
  color: 'rgba(255, 255, 255, 0.68)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  cursor: 'pointer',
  padding: 0,
  transition: 'background-color 0.15s ease, color 0.15s ease',
}

const DOCK_GLASS_INACTIVE_STYLE: CSSProperties = {
  ...DOCK_GLASS_STYLE,
  border: '1px solid rgba(255, 255, 255, 0.13)',
  backgroundColor: 'rgba(255, 255, 255, 0.04)',
  color: 'rgba(255, 255, 255, 0.42)',
}

function DockChevron({ direction }: { direction: 'left' | 'right' }) {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      {direction === 'left' ? <path d="M15 18l-6-6 6-6" /> : <path d="M9 6l6 6-6 6" />}
    </svg>
  )
}

function DockSourceIcon({ color }: { color: string }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" style={{ color }}>
      <rect x="3" y="13" width="3.4" height="8" rx="1" />
      <rect x="8.2" y="9" width="3.4" height="12" rx="1" />
      <rect x="13.4" y="5" width="3.4" height="16" rx="1" />
      <rect x="18.6" y="2" width="3.4" height="19" rx="1" opacity="0.55" />
    </svg>
  )
}

function DockClockIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round">
      <circle cx="12" cy="12" r="8.4" />
      <path d="M12 7.5V12l3 1.8" />
    </svg>
  )
}

function DockAnimationIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 2l1.8 5.2L19 9l-5.2 1.8L12 16l-1.8-5.2L5 9l5.2-1.8zM19 14l.9 2.6L22.5 17.5l-2.6.9L19 21l-.9-2.6-2.6-.9 2.6-.9zM5 15l.7 2 2 .7-2 .7L5 20.4l-.7-2-2-.7 2-.7z" />
    </svg>
  )
}

function DockRefreshIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21.5 2v6h-6M2.5 22v-6h6M2 11.5a10 10 0 0 1 18.8-4.3M22 12.5a10 10 0 0 1-18.8 4.2" />
    </svg>
  )
}

function DockDockIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="6" rx="2" />
      <rect x="3" y="14" width="18" height="6" rx="2" />
      <path d="M8 7h8M8 17h5" />
    </svg>
  )
}

function SoronaScrubberFill({ duration }: { duration: number }) {
  const currentTime = usePlaybackClock(1 / 30)
  const progressRatio = duration > 0 ? Math.max(0, Math.min(1, currentTime / duration)) : 0
  return (
    <div
      style={{
        height: '100%',
        width: `${progressRatio * 100}%`,
        backgroundColor: '#ef4444',
        position: 'relative',
      }}
    >
      <div
        style={{
          position: 'absolute',
          right: -6,
          top: -3,
          width: 12,
          height: 12,
          borderRadius: '50%',
          backgroundColor: '#ef4444',
          boxShadow: '0 0 8px rgba(239, 68, 68, 0.8)',
          border: '2px solid #ffffff',
        }}
      />
    </div>
  )
}

function SoronaTimeReadout({ duration }: { duration: number }) {
  const currentTime = usePlaybackClock(0.25)
  return (
    <div style={{ fontSize: '0.85rem', color: '#94a3b8', fontFamily: 'monospace' }}>
      {formatTime(currentTime)} / {formatTime(duration)}
    </div>
  )
}

export const SoronaLyricsView: FC<SoronaLyricsViewProps> = ({ onClose, isFullscreen: _isFullscreen = false }) => {
  const currentTrack = usePlayerStore((s) => s.currentTrack)
  const duration = usePlayerStore((s) => s.duration)
  const seek = usePlayerStore((s) => s.seek)
  const playbackState = usePlayerStore((s) => s.playbackState)
  const togglePlay = usePlayerStore((s) => s.togglePlay)
  const playNext = usePlayerStore((s) => s.playNext)
  const playPrevious = usePlayerStore((s) => s.playPrevious)
  const shuffle = usePlayerStore((s) => s.shuffle)
  const toggleShuffle = usePlayerStore((s) => s.toggleShuffle)
  const repeat = usePlayerStore((s) => s.repeat)
  const toggleRepeat = usePlayerStore((s) => s.toggleRepeat)
  const volume = usePlayerStore((s) => s.volume)
  const setVolume = usePlayerStore((s) => s.setVolume)
  const queueItems = usePlayerStore((s) => s.queueItems)
  const upcomingQueueIds = usePlayerStore((s) => s.upcomingQueueIds)
  const getResolvedUpcomingEntries = usePlayerStore((s) => s.getResolvedUpcomingEntries)
  const playQueuedItem = usePlayerStore((s) => s.playQueuedItem)

  const isPlaying = playbackState === 'playing'

  const favorites = useLibraryStore((s) => s.favorites)
  const toggleFavorite = useLibraryStore((s) => s.toggleFavorite)
  const trackByPath = useLibraryStore((s) => s.trackByPath)

  const isFavorite = currentTrack ? favorites.has(currentTrack.path) : false
  const refreshForTrack = useLyricsStore((s) => s.refreshForTrack)
  const lyricsTrackPath = useLyricsStore((s) => s.currentTrackPath)
  const lyricsResult = useLyricsStore((s) => s.currentResult)
  const lyricsIsLoading = useLyricsStore((s) => s.isLoading)
  const lyricsStoreError = useLyricsStore((s) => s.errorMessage)

  const settings = useLyricsDisplaySettingsStore((s) => s.settings)
  const toggleTranslations = useLyricsDisplaySettingsStore((s) => s.toggleTranslations)
  const toggleRomanization = useLyricsDisplaySettingsStore((s) => s.toggleRomanization)
  const togglePronunciationLead = useLyricsDisplaySettingsStore((s) => s.togglePronunciationLead)

  const discoverSources = useLyricsStore((s) => s.discoverSources)
  const discoveredSources = useLyricsStore((s) => s.discoveredSources)
  const sourceReports = useLyricsStore((s) => s.sourceReports)
  const discoveredTrackPath = useLyricsStore((s) => s.discoveredTrackPath)
  const isDiscoveringSources = useLyricsStore((s) => s.isDiscoveringSources)
  const applyDiscoveredSource = useLyricsStore((s) => s.applyDiscoveredSource)

  const [activeTab, setActiveTab] = useState<TabType>('LYRICS')
  const [showVolumePopup, setShowVolumePopup] = useState(false)
  const [isDockExpanded, setIsDockExpanded] = useState(false)
  const [isDockPinned, setIsDockPinned] = useState(false)
  const [isDockExplicitlyCollapsed, setIsDockExplicitlyCollapsed] = useState(false)
  const [isSourcePanelOpen, setIsSourcePanelOpen] = useState(false)
  const [isAnimationPanelOpen, setIsAnimationPanelOpen] = useState(false)
  const syncOffsetSec = useLyricsDisplaySettingsStore((state) => state.settings.syncOffsetSec)
  const setSyncOffsetSec = useLyricsDisplaySettingsStore((state) => state.setSyncOffsetSec)
  const [isEditingOffset, setIsEditingOffset] = useState(false)
  const [offsetDraft, setOffsetDraft] = useState('')
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [scrubberHoverRatio, setScrubberHoverRatio] = useState<number | null>(null)
  const progressBarRef = useRef<HTMLDivElement | null>(null)

  const handleRefreshLyrics = async () => {
    if (!currentTrack || isRefreshing) return
    setIsRefreshing(true)
    try {
      const query = buildLyricsQuery(currentTrack)
      await refreshForTrack(query)
    } finally {
      setIsRefreshing(false)
    }
  }

  const handleOffsetNudge = (delta: number) => {
    setSyncOffsetSec((prev) => prev + delta)
  }

  const commitOffsetDraft = () => {
    setIsEditingOffset(false)
    const parsed = Number.parseFloat(offsetDraft.trim().replace(/s$/i, ''))
    if (Number.isFinite(parsed)) {
      const rounded = Number(parsed.toFixed(2))
      setSyncOffsetSec(Object.is(rounded, -0) ? 0 : rounded)
    }
  }

  // Upcoming queue items
  const upcomingEntries = useMemo(() => {
    try {
      if (typeof getResolvedUpcomingEntries === 'function') {
        return getResolvedUpcomingEntries(50) ?? []
      }
      return []
    } catch {
      return []
    }
  }, [getResolvedUpcomingEntries, queueItems, upcomingQueueIds])

  // Related tracks from same artist in library
  const relatedTracks = useMemo<DbTrack[]>(() => {
    if (!currentTrack?.artist || !trackByPath) return []
    const artistLower = currentTrack.artist.toLowerCase()
    const results: DbTrack[] = []
    for (const track of trackByPath.values()) {
      if (track.artist?.toLowerCase() === artistLower && track.path !== currentTrack.path) {
        results.push(track)
        if (results.length >= 30) break
      }
    }
    return results
  }, [currentTrack?.artist, currentTrack?.path, trackByPath])

  // Progress Bar Seek Interaction
  const handleProgressBarClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!progressBarRef.current || duration <= 0) return
    const rect = progressBarRef.current.getBoundingClientRect()
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
    void seek(ratio * duration)
  }

  const handleProgressBarMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!progressBarRef.current || duration <= 0) return
    const rect = progressBarRef.current.getBoundingClientRect()
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
    setScrubberHoverRatio(ratio)
  }

  // Compute lyrics body state to get real source label for dock
  const activeLyricsResult = getActiveLyricsResult(currentTrack?.path ?? null, lyricsTrackPath, lyricsResult)
  const bodyState = resolveLyricsBodyState({
    currentTrack,
    activeLyricsResult,
    isLoading: lyricsIsLoading,
    errorMessage: lyricsStoreError,
    copy: DEFAULT_LYRICS_BODY_COPY
  })
  const dockSourceLabel = bodyState.kind === 'hit_synced' || bodyState.kind === 'hit_plain' || bodyState.kind === 'hit_empty'
    ? bodyState.sourceLabel
    : lyricsIsLoading ? 'Loading...' : 'No lyrics'

  const dockVisible = !isDockExplicitlyCollapsed && (isDockExpanded || isDockPinned)
  const availableSources = discoveredSources
  const activeLyricsSource = lyricsResult?.status === 'hit'
    ? lyricsResult.lyrics.sourceKey ?? lyricsResult.lyrics.source ?? null
    : null
  const activeSourceIndex = useMemo(() => {
    if (availableSources.length === 0) return -1
    const index = availableSources.findIndex((candidate) => candidate.source === activeLyricsSource)
    if (index >= 0) return index
    const providerIndex = availableSources.findIndex((candidate) => (
      candidate.provider === activeLyricsSource || candidate.source.startsWith(activeLyricsSource ?? '')
    ))
    return providerIndex >= 0 ? providerIndex : 0
  }, [availableSources, activeLyricsSource])
  const sourceBadgeLabel = availableSources.length > 0
    ? `${(activeSourceIndex >= 0 ? activeSourceIndex : 0) + 1}/${availableSources.length}`
    : isDiscoveringSources ? '...' : '0/0'

  const lyricsQuery = useMemo(() => (currentTrack ? buildLyricsQuery(currentTrack) : null), [currentTrack])
  const lyricsQueryKey = useMemo(() => getLyricsRequestKey(lyricsQuery), [lyricsQuery])

  useEffect(() => {
    if (!lyricsQuery?.path) return
    void discoverSources(lyricsQuery)
  }, [lyricsQueryKey, discoverSources])

  useEffect(() => {
    if (!isSourcePanelOpen || !lyricsQuery) return
    if (sourceReports.length === 0) {
      void discoverSources(lyricsQuery)
    }
  }, [isSourcePanelOpen, lyricsQuery, lyricsQueryKey, sourceReports.length, discoverSources])

  const handleToggleSourcePanel = () => {
    const next = !isSourcePanelOpen
    setIsSourcePanelOpen(next)
    if (next) {
      setIsAnimationPanelOpen(false)
      setIsDockExplicitlyCollapsed(false)
      setIsDockPinned(true)
    }
  }

  const handleCycleSource = (delta: number) => {
    if (availableSources.length === 0) return
    const path = lyricsTrackPath ?? discoveredTrackPath
    if (!path) return
    const base = activeSourceIndex >= 0 ? activeSourceIndex : 0
    const next = (base + delta + availableSources.length) % availableSources.length
    const candidate = availableSources[next]
    if (candidate) applyDiscoveredSource(path, candidate)
  }

  const releaseYear = currentTrack?.year ?? 2025

  return (
    <div
      className="sorona-lyrics-root"
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        minHeight: 0,
        backgroundColor: '#030712',
        backgroundImage:
          'radial-gradient(circle at 18% 40%, rgba(15, 23, 42, 0.7) 0%, rgba(3, 7, 18, 0.98) 100%)',
        color: '#f8fafc',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        userSelect: 'none',
      }}
    >
      <style>{`
        .sorona-dock-btn:hover {
          background-color: rgba(255, 255, 255, 0.12) !important;
          color: #ffffff !important;
        }
        .sorona-transport-btn:hover {
          color: #ffffff !important;
          transform: scale(1.08);
        }
        .sorona-transport-btn:active {
          transform: scale(0.96);
        }
        .sorona-queue-row:hover {
          background-color: rgba(255, 255, 255, 0.06);
        }
      `}</style>

      {/* Top Header Tabs */}
      <header
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'flex-end',
          padding: '18px 56px 6px 56px',
          gap: 34,
          zIndex: 10,
        }}
      >
        {(['UP NEXT', 'LYRICS', 'COMMENTS', 'RELATED'] as TabType[]).map((tab) => {
          const isActive = activeTab === tab
          return (
            <button
              key={tab}
              onClick={() => setActiveTab(tab)}
              style={{
                background: 'transparent',
                border: 'none',
                color: isActive ? '#ffffff' : 'rgba(255, 255, 255, 0.4)',
                fontSize: '0.82rem',
                fontWeight: 700,
                letterSpacing: '0.08em',
                cursor: 'pointer',
                position: 'relative',
                paddingBottom: 8,
                transition: 'color 0.2s ease',
              }}
            >
              {tab}
              {isActive && (
                <div
                  style={{
                    position: 'absolute',
                    bottom: 0,
                    left: 0,
                    right: 0,
                    height: 2,
                    backgroundColor: '#ffffff',
                    borderRadius: 1,
                  }}
                />
              )}
            </button>
          )
        })}

        {onClose && (
          <button
            onClick={onClose}
            style={{
              background: 'transparent',
              border: 'none',
              color: 'rgba(255, 255, 255, 0.5)',
              cursor: 'pointer',
              marginLeft: 16,
              display: 'flex',
              alignItems: 'center',
            }}
            title="Close"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        )}
      </header>

      {/* Main Two-Column Content Workspace */}
      <div
        style={{
          flex: 1,
          minHeight: 0,
          display: 'grid',
          gridTemplateColumns: 'minmax(280px, 34vw) minmax(0, 1fr)',
          gap: 48,
          padding: '0 56px 0 56px',
          overflow: 'hidden',
          position: 'relative',
        }}
      >
        {/* Left Column: Cover Art Card */}
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            alignItems: 'center',
            minHeight: 0,
          }}
        >
          {/* Cover Art Card */}
          <div
            style={{
              width: 'min(100%, 46vh, 520px)',
              aspectRatio: '1 / 1',
              borderRadius: 16,
              overflow: 'hidden',
              boxShadow:
                '0 28px 60px rgba(0, 0, 0, 0.85), 0 0 40px rgba(0, 0, 0, 0.6), inset 0 0 0 1px rgba(255, 255, 255, 0.1)',
              position: 'relative',
              backgroundColor: '#1e293b',
              transition: 'transform 0.4s ease',
              transform: isPlaying ? 'scale(1)' : 'scale(0.97)',
            }}
          >
            {currentTrack?.artworkHash ? (
              <AlbumArtwork hash={currentTrack.artworkHash} alt={currentTrack.title} variant="card" />
            ) : currentTrack?.artworkData ? (
              <img
                src={currentTrack.artworkData}
                alt={currentTrack.title}
                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
              />
            ) : (
              <div
                style={{
                  width: '100%',
                  height: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: 'rgba(255, 255, 255, 0.2)',
                  fontSize: '4rem',
                }}
              >
                &#9835;
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Kinetic Lyrics Stream or Tab Content */}
        <div
          style={{
            height: '100%',
            minHeight: 0,
            overflow: activeTab === 'LYRICS' ? 'hidden' : 'hidden auto',
            paddingRight: activeTab === 'LYRICS' ? 0 : 32,
            paddingTop: activeTab === 'LYRICS' ? 0 : '24px',
            paddingBottom: activeTab === 'LYRICS' ? 0 : '32px',
            paddingLeft: 0,
            display: 'flex',
            flexDirection: 'column',
            gap: activeTab === 'LYRICS' ? 0 : 10,
            scrollbarWidth: 'none',
            position: 'relative',
          }}
        >
          {activeTab === 'LYRICS' ? (
            <BraccatoLyrics
              variant="pane"
              syncOffsetSec={syncOffsetSec}
              className="flex-1 min-h-0 w-full"
            />
          ) : activeTab === 'UP NEXT' ? (
            <div style={{ padding: '8px 0', display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ fontSize: '1.25rem', fontWeight: 700, color: '#ffffff', marginBottom: 8 }}>
                Up Next Queue
              </div>
              {upcomingEntries.length > 0 ? (
                upcomingEntries.map((item, idx) => {
                  const track = item.track
                  return (
                    <div
                      key={item.queueId || `upnext-${idx}`}
                      className="sorona-queue-row"
                      onClick={() => void playQueuedItem(item.queueId, { manualStart: true })}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 16,
                        padding: '10px 14px',
                        borderRadius: 8,
                        cursor: 'pointer',
                        transition: 'background 0.15s ease',
                      }}
                    >
                      <div style={{ width: 24, textAlign: 'center', color: '#64748b', fontSize: '0.85rem' }}>
                        {idx + 1}
                      </div>
                      <div style={{ width: 44, height: 44, borderRadius: 6, overflow: 'hidden', flexShrink: 0 }}>
                        {track.artworkData ? (
                          <img src={track.artworkData} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                        ) : (
                          <AlbumArtwork hash={track.artworkHash ?? null} alt="" />
                        )}
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ color: '#ffffff', fontWeight: 600, fontSize: '0.95rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {track.title || 'Unknown Track'}
                        </div>
                        <div style={{ color: '#94a3b8', fontSize: '0.82rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {track.artist || 'Unknown Artist'}
                        </div>
                      </div>
                      <div style={{ color: '#64748b', fontSize: '0.85rem' }}>
                        {formatTime(track.duration || 0)}
                      </div>
                    </div>
                  )
                })
              ) : (
                <div style={{ color: '#94a3b8', fontSize: '0.95rem' }}>No upcoming tracks in queue.</div>
              )}
            </div>
          ) : activeTab === 'COMMENTS' ? (
            <div style={{ padding: '8px 0', color: '#94a3b8' }}>
              <div style={{ fontSize: '1.25rem', fontWeight: 700, color: '#fff', marginBottom: 16 }}>
                Track Notes & Comments
              </div>
              <div style={{ fontSize: '0.95rem', lineHeight: 1.6 }}>
                Session notes and artist commentary for {currentTrack?.title ?? 'current track'}.
              </div>
            </div>
          ) : activeTab === 'RELATED' ? (
            <div style={{ padding: '8px 0', display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ fontSize: '1.25rem', fontWeight: 700, color: '#fff', marginBottom: 8 }}>
                More from {currentTrack?.artist ?? 'this artist'}
              </div>
              {relatedTracks.length > 0 ? (
                relatedTracks.map((track: DbTrack, idx: number) => (
                  <div
                    key={track.path || `related-${idx}`}
                    className="sorona-queue-row"
                    onClick={() => void usePlayerStore.getState().startPlaybackContextByPaths([track.path])}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 16,
                      padding: '10px 14px',
                      borderRadius: 8,
                      cursor: 'pointer',
                      transition: 'background 0.15s ease',
                    }}
                  >
                    <div style={{ width: 44, height: 44, borderRadius: 6, overflow: 'hidden', flexShrink: 0 }}>
                      <AlbumArtwork hash={track.artwork_hash ?? null} alt="" />
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ color: '#ffffff', fontWeight: 600, fontSize: '0.95rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {track.title}
                      </div>
                      <div style={{ color: '#94a3b8', fontSize: '0.82rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {track.album || track.artist}
                      </div>
                    </div>
                    <div style={{ color: '#64748b', fontSize: '0.85rem' }}>
                      {formatTime(track.duration || 0)}
                    </div>
                  </div>
                ))
              ) : (
                <div style={{ color: '#94a3b8', fontSize: '0.95rem' }}>No related tracks found in your library.</div>
              )}
            </div>
          ) : null}
        </div>
      </div>

      {/* Dock trigger + live source panel (bottom right, above transport bar) */}
      {(isSourcePanelOpen || isAnimationPanelOpen) ? (
        <div
          onClick={() => {
            setIsSourcePanelOpen(false)
            setIsAnimationPanelOpen(false)
          }}
          style={{ position: 'fixed', inset: 0, zIndex: 49, background: 'transparent' }}
        />
      ) : null}
      <div
        onMouseEnter={() => {
          if (!isDockExplicitlyCollapsed) setIsDockExpanded(true)
        }}
        onMouseLeave={() => setIsDockExpanded(false)}
        style={{
          position: 'absolute',
          bottom: 92,
          right: 36,
          zIndex: 50,
          display: 'flex',
          alignItems: 'center',
          gap: 8,
        }}
      >
        {isAnimationPanelOpen ? (
          <div
            role="dialog"
            aria-label="Lyrics animations"
            style={{
              position: 'absolute',
              bottom: '100%',
              right: 0,
              marginBottom: 10,
              width: 320,
              maxHeight: 'min(70vh, 520px)',
              overflowY: 'auto',
              overscrollBehavior: 'contain',
              padding: 8,
              borderRadius: 14,
              background: 'rgba(20, 20, 24, 0.94)',
              backdropFilter: 'blur(18px) saturate(1.4)',
              boxShadow: 'inset 0 0 0 1px rgba(255,255,255,0.08), 0 12px 32px rgba(0,0,0,0.45)',
              color: '#fff',
            }}
          >
            <LyricsAnimationPicker />
          </div>
        ) : null}
        {isSourcePanelOpen ? (
          <div
            className="sorona-dock-source-panel"
            style={{
              position: 'absolute',
              bottom: '100%',
              right: 0,
              marginBottom: 10,
              width: 268,
              maxHeight: 320,
              display: 'flex',
              flexDirection: 'column',
              backgroundColor: 'rgba(24, 17, 12, 0.94)',
              backgroundImage:
                'linear-gradient(180deg, rgba(88, 66, 46, 0.55) 0%, rgba(34, 24, 17, 0.94) 100%)',
              backdropFilter: 'blur(12px) saturate(1.2)',
              WebkitBackdropFilter: 'blur(12px) saturate(1.2)',
              border: '1px solid rgba(255, 240, 210, 0.16)',
              borderRadius: 14,
              boxShadow: '0 18px 44px rgba(0, 0, 0, 0.5), inset 0 1px 0 rgba(255, 255, 255, 0.14)',
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '9px 12px 7px',
                borderBottom: '1px solid rgba(255, 240, 210, 0.1)',
              }}
            >
              <span style={{ color: '#f6ead2', fontSize: '0.78rem', fontWeight: 700, letterSpacing: '0.04em', textTransform: 'uppercase' }}>
                Available lyrics
              </span>
              <span style={{ color: 'rgba(255, 255, 255, 0.55)', fontSize: '0.72rem', fontWeight: 600 }}>
                {isDiscoveringSources ? 'Checking' : `${availableSources.length}/${sourceReports.length} available`}
              </span>
            </div>
            <div style={{ overflowY: 'auto', padding: 4 }}>
              {isDiscoveringSources && sourceReports.length === 0 ? (
                <div style={{ padding: '12px 10px', color: 'rgba(255, 255, 255, 0.62)', fontSize: '0.8rem' }}>
                  Querying every lyrics source...
                </div>
              ) : sourceReports.length === 0 ? (
                <div style={{ padding: '12px 10px', color: 'rgba(255, 255, 255, 0.62)', fontSize: '0.8rem' }}>
                  No online sources were checked for this track.
                </div>
              ) : (
                sourceReports.map((report) => {
                  const candidate = toLyricsSourceCandidate(report)
                  const isActive = report.source === activeLyricsSource
                  const statusText = describeLyricsAvailability(report)
                  return (
                    <button
                      key={report.source}
                      disabled={!candidate}
                      title={statusText}
                      onClick={() => {
                        const path = lyricsTrackPath ?? discoveredTrackPath
                        if (path && candidate) applyDiscoveredSource(path, candidate)
                      }}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        width: '100%',
                        padding: '7px 9px',
                        borderRadius: 9,
                        border: 'none',
                        cursor: candidate ? 'pointer' : 'default',
                        opacity: candidate ? 1 : 0.45,
                        textAlign: 'left',
                        backgroundColor: isActive ? 'rgba(224, 191, 122, 0.16)' : 'transparent',
                        color: isActive ? '#ffe6b0' : '#f4f1ea',
                      }}
                    >
                      <span style={{ display: 'flex', flexDirection: 'column', gap: 1, minWidth: 0 }}>
                        <span style={{ fontSize: '0.82rem', fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {report.label}
                        </span>
                        <span style={{ fontSize: '0.68rem', fontWeight: 600, letterSpacing: '0.03em', textTransform: 'uppercase', color: isActive ? 'rgba(255, 230, 176, 0.7)' : 'rgba(255, 255, 255, 0.48)' }}>
                          {candidate ? report.syncType : statusText}
                        </span>
                      </span>
                    </button>
                  )
                })
              )}
            </div>
          </div>
        ) : null}

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            overflow: 'hidden',
            maxWidth: dockVisible ? 680 : 0,
            opacity: dockVisible ? 1 : 0,
            transform: dockVisible ? 'translateX(0)' : 'translateX(20px)',
            transition: 'max-width 0.3s cubic-bezier(0.25, 1, 0.5, 1), opacity 0.18s ease, transform 0.3s cubic-bezier(0.25, 1, 0.5, 1)',
            pointerEvents: dockVisible ? 'auto' : 'none',
          }}
        >
          <div
            className="sorona-dock-pill"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: isDockExpanded ? 4 : 3,
              backgroundColor: 'rgba(62, 45, 32, 0.52)',
              backgroundImage:
                'linear-gradient(180deg, rgba(126, 96, 68, 0.38) 0%, rgba(58, 42, 30, 0.55) 48%, rgba(34, 24, 17, 0.62) 100%)',
              backdropFilter: 'blur(18px) saturate(1.45)',
              WebkitBackdropFilter: 'blur(18px) saturate(1.45)',
              border: '1px solid rgba(255, 240, 210, 0.14)',
              borderRadius: 16,
              padding: isDockExpanded ? '4px 7px' : '4px 6px',
              boxShadow:
                '0 14px 36px rgba(0, 0, 0, 0.42), inset 0 1px 0 rgba(255, 255, 255, 0.18), inset 0 -1px 0 rgba(0, 0, 0, 0.22)',
              overflow: 'hidden',
              transition: 'padding 0.22s ease, gap 0.22s ease',
            }}
          >
        <DockExpand expanded={isDockExpanded} width={20}>
          <button
            className="sorona-dock-btn"
            style={{ ...DOCK_GLASS_STYLE, width: 20, height: 30 }}
            onClick={() => handleCycleSource(-1)}
            title="Previous lyrics source"
          >
            <DockChevron direction="left" />
          </button>
        </DockExpand>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '0 1px' }}>
          <DockSourceIcon color="#e0bf7a" />
          <DockExpand expanded={isDockExpanded} width={172}>
            <button
              type="button"
              className="sorona-dock-source-label"
              onClick={handleToggleSourcePanel}
              title="Show available lyrics sources"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 0,
                padding: 0,
                border: 'none',
                background: 'transparent',
                cursor: 'pointer',
                color: '#ffffff',
                fontSize: '0.86rem',
                fontWeight: 700,
                whiteSpace: 'nowrap',
                letterSpacing: '-0.01em',
              }}
            >
              {dockSourceLabel}
            </button>
            <span
              style={{
                marginLeft: 7,
                padding: '1px 5px',
                borderRadius: 5,
                backgroundColor: 'rgba(0, 0, 0, 0.24)',
                color: 'rgba(255, 255, 255, 0.72)',
                fontSize: '0.72rem',
                fontWeight: 600,
                whiteSpace: 'nowrap',
              }}
            >
              {sourceBadgeLabel}
            </span>
          </DockExpand>
        </div>

        <DockExpand expanded={isDockExpanded} width={20}>
          <button
            className="sorona-dock-btn"
            style={{ ...DOCK_GLASS_STYLE, width: 20, height: 30 }}
            onClick={() => handleCycleSource(1)}
            title="Next lyrics source"
          >
            <DockChevron direction="right" />
          </button>
        </DockExpand>

        <DockDivider />

        <button
          className="sorona-dock-btn"
          onClick={toggleTranslations}
          style={{
            ...(settings.translationsEnabled ? DOCK_GOLD_STYLE : DOCK_GLASS_INACTIVE_STYLE),
            fontSize: '0.82rem',
            fontWeight: 700,
            letterSpacing: '-0.02em',
          }}
          title={settings.translationsEnabled ? 'Hide translation' : 'Show translation'}
        >
          <span>{'\u6587'}A</span>
        </button>

        <DockDivider />

        <button
          className="sorona-dock-btn"
          onClick={toggleRomanization}
          style={{
            ...(settings.romanizationEnabled ? DOCK_GOLD_STYLE : DOCK_GLASS_INACTIVE_STYLE),
            fontSize: '0.7rem',
            fontWeight: 700,
          }}
          title={settings.romanizationEnabled ? 'Hide pronunciation' : 'Show pronunciation'}
        >
          <span>A{'\u3042'}</span>
        </button>

        <button
          className="sorona-dock-btn sorona-dock-lead-pronounce"
          onClick={togglePronunciationLead}
          style={{
            ...(settings.pronunciationLeadEnabled ? DOCK_GOLD_STYLE : DOCK_GLASS_INACTIVE_STYLE),
            fontSize: '0.68rem',
            fontWeight: 800,
            letterSpacing: '-0.04em',
          }}
          title={settings.pronunciationLeadEnabled ? 'Show native text first' : 'Lead with pronounce'}
        >
          <span>Aa</span>
        </button>

        <DockDivider />

        <div style={{ display: 'flex', alignItems: 'center', gap: 1 }} onDoubleClick={(e) => e.stopPropagation()}>
          <button
            className="sorona-dock-btn"
            style={{
              ...DOCK_GLASS_STYLE,
              width: 26,
              height: 30,
              color: 'rgba(255, 255, 255, 0.62)',
            }}
            onDoubleClick={(e) => {
              e.stopPropagation()
              setSyncOffsetSec(0)
            }}
            onClick={(e) => {
              e.stopPropagation()
              setOffsetDraft(syncOffsetSec === 0 ? '0' : String(syncOffsetSec))
              setIsEditingOffset((prev) => !prev)
            }}
            title="Lyrics timing offset (click to type custom offset, double-click to reset)"
          >
            <DockClockIcon />
          </button>
          <DockExpand expanded={isDockExpanded} width={16}>
            <button
              onClick={(e) => {
                e.stopPropagation()
                handleOffsetNudge(e.shiftKey || e.altKey ? -1.0 : -0.1)
              }}
              style={{
                background: 'transparent',
                border: 'none',
                color: 'rgba(255, 255, 255, 0.62)',
                cursor: 'pointer',
                padding: 0,
                fontSize: '0.95rem',
                lineHeight: 1,
              }}
              title="Nudge -0.1s (Shift for -1.0s)"
            >
              {'\u2212'}
            </button>
          </DockExpand>
          {isEditingOffset ? (
            <input
              type="number"
              step="0.1"
              autoFocus
              aria-label="Lyrics sync offset in seconds"
              value={offsetDraft}
              onChange={(e) => setOffsetDraft(e.target.value)}
              onBlur={commitOffsetDraft}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  commitOffsetDraft()
                } else if (e.key === 'Escape') {
                  setIsEditingOffset(false)
                }
              }}
              onClick={(e) => e.stopPropagation()}
              style={{
                width: 48,
                padding: '1px 4px',
                borderRadius: 5,
                border: '1px solid rgba(255, 240, 210, 0.25)',
                background: 'rgba(0, 0, 0, 0.35)',
                color: '#f3ecdf',
                fontSize: '0.78rem',
                fontFamily: "'JetBrains Mono', monospace",
                fontWeight: 700,
                textAlign: 'center',
                outline: 'none',
              }}
            />
          ) : (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                setOffsetDraft(syncOffsetSec === 0 ? '0' : String(syncOffsetSec))
                setIsEditingOffset(true)
              }}
              title="Click to enter custom sync offset (unlimited seconds)"
              style={{
                minWidth: 36,
                padding: '0 2px',
                border: 'none',
                background: 'transparent',
                cursor: 'text',
                textAlign: 'center',
                color: '#f3ecdf',
                fontSize: '0.82rem',
                fontFamily: "'JetBrains Mono', monospace",
                fontWeight: 700,
                letterSpacing: '-0.02em',
              }}
            >
              {syncOffsetSec > 0 ? `+${syncOffsetSec.toFixed(1)}s` : `${syncOffsetSec.toFixed(1)}s`}
            </button>
          )}
          <DockExpand expanded={isDockExpanded} width={16}>
            <button
              onClick={(e) => {
                e.stopPropagation()
                handleOffsetNudge(e.shiftKey || e.altKey ? 1.0 : 0.1)
              }}
              style={{
                background: 'transparent',
                border: 'none',
                color: 'rgba(255, 255, 255, 0.62)',
                cursor: 'pointer',
                padding: 0,
                fontSize: '0.95rem',
                lineHeight: 1,
              }}
              title="Nudge +0.1s (Shift for +1.0s)"
            >
              +
            </button>
          </DockExpand>
        </div>

        <DockDivider />

        <button
          className="sorona-dock-btn"
          onClick={() => {
            setIsAnimationPanelOpen((open) => {
              const next = !open
              if (next) {
                setIsSourcePanelOpen(false)
                setIsDockExplicitlyCollapsed(false)
                setIsDockPinned(true)
              }
              return next
            })
          }}
          aria-pressed={isAnimationPanelOpen}
          aria-expanded={isAnimationPanelOpen}
          style={{
            ...(isAnimationPanelOpen ? DOCK_GOLD_STYLE : DOCK_GLASS_STYLE),
            color: isAnimationPanelOpen ? '#e8c877' : 'rgba(255, 255, 255, 0.68)',
          }}
          title="Lyrics animations"
          aria-label="Lyrics animations"
        >
          <DockAnimationIcon />
        </button>

        <DockDivider />

        <button
          className="sorona-dock-btn"
          onClick={handleRefreshLyrics}
          disabled={isRefreshing}
          style={{
            ...DOCK_GLASS_STYLE,
            color: isRefreshing ? '#e8c877' : 'rgba(255, 255, 255, 0.68)',
            animation: isRefreshing ? 'spin 1s linear infinite' : 'none',
          }}
          title="Reload lyrics from source"
        >
          <DockRefreshIcon />
        </button>

        <DockDivider />

        <button
          className="sorona-dock-btn"
          onClick={(e) => {
            e.stopPropagation()
            setIsDockPinned(false)
            setIsDockExpanded(false)
            setIsSourcePanelOpen(false)
            setIsAnimationPanelOpen(false)
            setIsDockExplicitlyCollapsed(true)
          }}
          style={DOCK_GLASS_STYLE}
          title="Collapse dock"
          aria-label="Collapse lyrics dock"
        >
          <DockDockIcon />
        </button>
          </div>
        </div>

        <button
          className="sorona-dock-btn sorona-dock-trigger"
          onClick={(e) => {
            e.stopPropagation()
            if (dockVisible) {
              setIsDockPinned(false)
              setIsDockExpanded(false)
              setIsSourcePanelOpen(false)
              setIsAnimationPanelOpen(false)
              setIsDockExplicitlyCollapsed(true)
            } else {
              setIsDockExplicitlyCollapsed(false)
              setIsDockPinned(true)
            }
          }}
          aria-pressed={dockVisible}
          title={dockVisible ? 'Collapse dock' : 'Expand dock'}
          style={{
            ...(dockVisible ? DOCK_GOLD_STYLE : DOCK_GLASS_STYLE),
            width: 40,
            height: 40,
            borderRadius: 13,
            boxShadow: dockVisible
              ? '0 10px 26px rgba(0, 0, 0, 0.45), inset 0 1px 0 rgba(255, 255, 255, 0.35)'
              : '0 12px 30px rgba(0, 0, 0, 0.5), inset 0 1px 0 rgba(255, 255, 255, 0.18)',
          }}
        >
          <DockDockIcon />
        </button>
      </div>

      {/* Persistent Bottom Player Bar matching Screenshot 2026-11-08 023736.png */}
      <footer
        style={{
          width: '100%',
          backgroundColor: '#0a0d14',
          borderTop: '1px solid rgba(255, 255, 255, 0.08)',
          position: 'relative',
          display: 'flex',
          flexDirection: 'column',
          zIndex: 40,
        }}
      >
        {/* Red Scrubber Progress Line across the top edge */}
        <div
          ref={progressBarRef}
          onClick={handleProgressBarClick}
          onMouseMove={handleProgressBarMouseMove}
          onMouseLeave={() => setScrubberHoverRatio(null)}
          style={{
            position: 'absolute',
            top: -3,
            left: 0,
            right: 0,
            height: 6,
            cursor: 'pointer',
            backgroundColor: 'rgba(255, 255, 255, 0.12)',
            zIndex: 45,
          }}
        >
          {/* Active Played Fill (YouTube Red) via memoized subcomponent to prevent 25Hz page re-renders */}
          <SoronaScrubberFill duration={duration} />

          {/* Hover scrubber position preview */}
          {scrubberHoverRatio !== null && (
            <div
              style={{
                position: 'absolute',
                left: `${scrubberHoverRatio * 100}%`,
                top: -24,
                transform: 'translateX(-50%)',
                backgroundColor: 'rgba(0, 0, 0, 0.85)',
                color: '#ffffff',
                fontSize: '0.72rem',
                padding: '2px 6px',
                borderRadius: 4,
                pointerEvents: 'none',
              }}
            >
              {formatTime(scrubberHoverRatio * duration)}
            </div>
          )}
        </div>

        {/* Player Controls Row */}
        <div
          style={{
            height: 72,
            padding: '0 32px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          {/* Left: Track Info */}
          <div style={{ display: 'flex', flexDirection: 'column', maxWidth: '28%', minWidth: 160 }}>
            <div
              style={{
                fontSize: '0.96rem',
                fontWeight: 700,
                color: '#ffffff',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
              title={currentTrack?.title ?? 'No Track Playing'}
            >
              {currentTrack?.title ?? 'No Track Playing'}
            </div>
            <div
              style={{
                fontSize: '0.8rem',
                color: '#94a3b8',
                fontWeight: 500,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                marginTop: 2,
              }}
              title={`${currentTrack?.artist ?? 'Unknown Artist'} - ${currentTrack?.album ?? 'Unknown Album'} - ${releaseYear}`}
            >
              {currentTrack?.artist ?? 'Unknown Artist'} &bull; {currentTrack?.album ?? 'Unknown Album'} &bull;{' '}
              {releaseYear}
            </div>
          </div>

          {/* Center: Playback Transport Buttons */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 20 }}>
            {/* Shuffle */}
            <button
              className="sorona-transport-btn"
              onClick={toggleShuffle}
              style={{
                background: 'transparent',
                border: 'none',
                color: shuffle ? '#38bdf8' : 'rgba(255, 255, 255, 0.65)',
                cursor: 'pointer',
                padding: 6,
                display: 'flex',
                alignItems: 'center',
                position: 'relative',
              }}
              title={shuffle ? 'Shuffle on' : 'Shuffle off'}
            >
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <polyline points="16 3 21 3 21 8" />
                <line x1="4" y1="20" x2="21" y2="3" />
                <polyline points="21 16 21 21 16 21" />
                <line x1="15" y1="15" x2="21" y2="21" />
                <line x1="4" y1="4" x2="9" y2="9" />
              </svg>
            </button>

            {/* Previous */}
            <button
              className="sorona-transport-btn"
              onClick={() => void playPrevious()}
              style={{
                background: 'transparent',
                border: 'none',
                color: 'rgba(255, 255, 255, 0.85)',
                cursor: 'pointer',
                padding: 6,
                display: 'flex',
                alignItems: 'center',
              }}
              title="Previous"
            >
              <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
                <polygon points="19 20 9 12 19 4 19 20" />
                <line x1="5" y1="19" x2="5" y2="5" stroke="currentColor" strokeWidth="2.5" />
              </svg>
            </button>

            {/* Play/Pause Button (Round white pill matching screenshot) */}
            <button
              className="sorona-transport-btn"
              onClick={() => void togglePlay()}
              style={{
                width: 44,
                height: 44,
                borderRadius: '50%',
                backgroundColor: '#ffffff',
                border: 'none',
                color: '#000000',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                boxShadow: '0 4px 16px rgba(255, 255, 255, 0.25)',
              }}
              title={isPlaying ? 'Pause' : 'Play'}
            >
              {isPlaying ? (
                <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                  <rect x="6" y="4" width="4" height="16" />
                  <rect x="14" y="4" width="4" height="16" />
                </svg>
              ) : (
                <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" style={{ marginLeft: 2 }}>
                  <polygon points="6 4 20 12 6 20 6 4" />
                </svg>
              )}
            </button>

            {/* Next */}
            <button
              className="sorona-transport-btn"
              onClick={() => void playNext()}
              style={{
                background: 'transparent',
                border: 'none',
                color: 'rgba(255, 255, 255, 0.85)',
                cursor: 'pointer',
                padding: 6,
                display: 'flex',
                alignItems: 'center',
              }}
              title="Next"
            >
              <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
                <polygon points="5 4 15 12 5 20 5 4" />
                <line x1="19" y1="5" x2="19" y2="19" stroke="currentColor" strokeWidth="2.5" />
              </svg>
            </button>

            {/* Repeat */}
            <button
              className="sorona-transport-btn"
              onClick={toggleRepeat}
              style={{
                background: 'transparent',
                border: 'none',
                color: repeat !== 'none' ? '#38bdf8' : 'rgba(255, 255, 255, 0.65)',
                cursor: 'pointer',
                padding: 6,
                display: 'flex',
                alignItems: 'center',
                position: 'relative',
              }}
              title={repeat === 'none' ? 'Repeat off' : repeat === 'one' ? 'Repeat one' : 'Repeat all'}
            >
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <polyline points="17 1 21 5 17 9" />
                <path d="M3 11V9a4 4 0 0 1 4-4h14" />
                <polyline points="7 23 3 19 7 15" />
                <path d="M21 13v2a4 4 0 0 1-4 4H3" />
              </svg>
              {repeat === 'one' && (
                <span
                  style={{
                    position: 'absolute',
                    top: 2,
                    right: 2,
                    fontSize: '0.6rem',
                    fontWeight: 900,
                    color: '#38bdf8',
                  }}
                >
                  1
                </span>
              )}
            </button>
          </div>

          {/* Right: Duration, Like, Volume, More */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
            {/* Formatted Time Readout via memoized subcomponent */}
            <SoronaTimeReadout duration={duration} />

            {/* Favorite / Like (Thumbs Up with count in screenshot) */}
            <button
              className="sorona-transport-btn"
              onClick={() => currentTrack && void toggleFavorite(currentTrack.path)}
              style={{
                background: 'transparent',
                border: 'none',
                color: isFavorite ? '#38bdf8' : 'rgba(255, 255, 255, 0.65)',
                cursor: 'pointer',
                padding: '4px 8px',
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                borderRadius: 16,
              }}
              title={isFavorite ? 'Remove from favorites' : 'Add to favorites'}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill={isFavorite ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2">
                <path d="M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.28a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3zM7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3" />
              </svg>
              <span style={{ fontSize: '0.78rem', fontWeight: 600 }}>3.9k</span>
            </button>

            {/* Thumbs Down */}
            <button
              className="sorona-transport-btn"
              style={{
                background: 'transparent',
                border: 'none',
                color: 'rgba(255, 255, 255, 0.65)',
                cursor: 'pointer',
                padding: 4,
                display: 'flex',
                alignItems: 'center',
              }}
              title="Dislike"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M10 15v4a3 3 0 0 0 3 3l4-9V2H5.72a2 2 0 0 0-2 1.7l-1.38 9a2 2 0 0 0 2 2.3zm7-13h3a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-3" />
              </svg>
            </button>

            {/* Volume Control with Popover Slider */}
            <div style={{ position: 'relative' }}>
              <button
                className="sorona-transport-btn"
                onClick={() => setShowVolumePopup((prev) => !prev)}
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: 'rgba(255, 255, 255, 0.75)',
                  cursor: 'pointer',
                  padding: 4,
                  display: 'flex',
                  alignItems: 'center',
                }}
                title={`Volume: ${Math.round(volume * 100)}%`}
              >
                <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                  <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                  <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
                </svg>
              </button>

              {showVolumePopup && (
                <div
                  style={{
                    position: 'absolute',
                    bottom: 40,
                    right: -10,
                    backgroundColor: '#0f172a',
                    border: '1px solid rgba(255, 255, 255, 0.15)',
                    borderRadius: 12,
                    padding: '12px 16px',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    gap: 8,
                    boxShadow: '0 8px 24px rgba(0, 0, 0, 0.6)',
                    zIndex: 60,
                  }}
                >
                  <div style={{ fontSize: '0.75rem', color: '#94a3b8' }}>{Math.round(volume * 100)}%</div>
                  <input
                    type="range"
                    min="0"
                    max="1"
                    step="0.01"
                    value={volume}
                    onChange={(e) => setVolume(parseFloat(e.target.value))}
                    style={{
                      width: 100,
                      accentColor: '#38bdf8',
                      cursor: 'pointer',
                    }}
                  />
                </div>
              )}
            </div>

          </div>
        </div>
      </footer>
    </div>
  )
}

export default SoronaLyricsView
