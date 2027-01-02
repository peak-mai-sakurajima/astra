import { mkdir, readFile, rename, writeFile } from 'fs/promises'
import { dirname } from 'path'
import {
  DEFAULT_SIDRA_PREFS,
  type SidraClassicalStartPageId,
  type SidraMusicStartPageId,
  type SidraPrefs
} from '../../types/sidra.ts'
import { isMusicServiceId } from '../../shared/sidra/musicService.ts'

const VALID_MUSIC_START_PAGES = new Set<SidraMusicStartPageId>([
  'home',
  'new',
  'radio',
  'all-playlists',
  'last'
])

const VALID_CLASSICAL_START_PAGES = new Set<SidraClassicalStartPageId>([
  'home',
  'browse',
  'playlists',
  'search',
  'last'
])

function normalizeNullableString(value: unknown, maxLen: number): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > maxLen) return null
  return trimmed
}

export function normalizeSidraPrefs(value: unknown): SidraPrefs {
  const raw = value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

  const service = isMusicServiceId(raw.service) ? raw.service : DEFAULT_SIDRA_PREFS.service
  const rawStorefront = normalizeNullableString(raw.storefront, 2)
  const storefront = rawStorefront && /^[a-z]{2}$/.test(rawStorefront) ? rawStorefront : null
  const language = normalizeNullableString(raw.language, 32)
  const startPageMusic = typeof raw.startPageMusic === 'string' && VALID_MUSIC_START_PAGES.has(raw.startPageMusic as SidraMusicStartPageId)
    ? (raw.startPageMusic as SidraMusicStartPageId)
    : DEFAULT_SIDRA_PREFS.startPageMusic
  const startPageClassical = typeof raw.startPageClassical === 'string' && VALID_CLASSICAL_START_PAGES.has(raw.startPageClassical as SidraClassicalStartPageId)
    ? (raw.startPageClassical as SidraClassicalStartPageId)
    : DEFAULT_SIDRA_PREFS.startPageClassical
  const lastPageMusic = normalizeNullableString(raw.lastPageMusic, 512)
  const lastPageClassical = normalizeNullableString(raw.lastPageClassical, 512)
  const rawZoom = typeof raw.zoomFactor === 'number' && Number.isFinite(raw.zoomFactor)
    ? raw.zoomFactor
    : DEFAULT_SIDRA_PREFS.zoomFactor
  const zoomFactor = Math.max(0.75, Math.min(1.5, Math.round(rawZoom * 20) / 20))
  const fastPlaylistQueue = typeof raw.fastPlaylistQueue === 'boolean'
    ? raw.fastPlaylistQueue
    : DEFAULT_SIDRA_PREFS.fastPlaylistQueue

  return {
    service,
    storefront,
    language,
    startPageMusic,
    startPageClassical,
    lastPageMusic,
    lastPageClassical,
    zoomFactor,
    fastPlaylistQueue
  }
}

export async function loadSidraPrefs(filePath: string): Promise<SidraPrefs> {
  try {
    return normalizeSidraPrefs(JSON.parse(await readFile(filePath, 'utf8')))
  } catch {
    return normalizeSidraPrefs(null)
  }
}

export async function saveSidraPrefs(filePath: string, prefs: SidraPrefs): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true })
  const normalized = normalizeSidraPrefs(prefs)
  await writeFile(`${filePath}.tmp`, JSON.stringify(normalized, null, 2), 'utf8')
  await rename(`${filePath}.tmp`, filePath)
}
