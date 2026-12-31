import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { DEFAULT_JAMEWI_PREFS } from '../../types/jamewi.ts'
import { loadJamewiPrefs, normalizeJamewiPrefs, saveJamewiPrefs } from './jamewiPrefs.ts'

test('normalizeJamewiPrefs clamps opacity and restores defaults on invalid input', () => {
  assert.deepEqual(normalizeJamewiPrefs(null), DEFAULT_JAMEWI_PREFS)
  assert.deepEqual(normalizeJamewiPrefs({ enabled: 'yes', opacity: 9 }), {
    ...DEFAULT_JAMEWI_PREFS,
    opacity: 1
  })
  assert.equal(normalizeJamewiPrefs({ opacity: 0.1 }).opacity, 0.45)
  assert.equal(normalizeJamewiPrefs({ opacity: Number.NaN }).opacity, DEFAULT_JAMEWI_PREFS.opacity)
})

test('loadJamewiPrefs and saveJamewiPrefs round-trip atomically', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jamewi-prefs-'))
  try {
    const filePath = join(dir, 'jamewi-island.json')
    assert.deepEqual(await loadJamewiPrefs(filePath), DEFAULT_JAMEWI_PREFS)

    const saved = {
      enabled: true,
      showLyrics: false,
      alwaysOnTop: false,
      demoMode: true,
      opacity: 0.72
    }
    await saveJamewiPrefs(filePath, saved)
    assert.deepEqual(await loadJamewiPrefs(filePath), saved)

    const nestedPath = join(dir, 'nested', 'prefs', 'jamewi-island.json')
    await saveJamewiPrefs(nestedPath, saved)
    assert.deepEqual(await loadJamewiPrefs(nestedPath), saved)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
