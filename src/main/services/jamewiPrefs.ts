import { mkdir, readFile, writeFile, rename } from 'fs/promises'
import { dirname } from 'path'
import { DEFAULT_JAMEWI_PREFS, type JamewiPrefs } from '../../types/jamewi.ts'

export function normalizeJamewiPrefs(value: unknown): JamewiPrefs {
  const raw = value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  const bool = (key: 'enabled' | 'showLyrics' | 'alwaysOnTop' | 'demoMode'): boolean =>
    typeof raw[key] === 'boolean' ? (raw[key] as boolean) : DEFAULT_JAMEWI_PREFS[key]
  const rawOpacity = typeof raw.opacity === 'number' && Number.isFinite(raw.opacity)
    ? raw.opacity
    : DEFAULT_JAMEWI_PREFS.opacity
  return {
    enabled: bool('enabled'),
    showLyrics: bool('showLyrics'),
    alwaysOnTop: bool('alwaysOnTop'),
    demoMode: bool('demoMode'),
    opacity: Math.max(0.45, Math.min(1, rawOpacity))
  }
}

export async function loadJamewiPrefs(path: string): Promise<JamewiPrefs> {
  try {
    return normalizeJamewiPrefs(JSON.parse(await readFile(path, 'utf8')))
  } catch {
    return normalizeJamewiPrefs(null)
  }
}

export async function saveJamewiPrefs(path: string, prefs: JamewiPrefs): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(`${path}.tmp`, JSON.stringify(normalizeJamewiPrefs(prefs), null, 2), 'utf8')
  await rename(`${path}.tmp`, path)
}
