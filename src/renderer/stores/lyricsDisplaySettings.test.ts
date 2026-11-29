import assert from 'node:assert/strict'
import test from 'node:test'
import {
  LYRICS_SYNC_OFFSET_LIMIT_SEC,
  clampLyricsSyncOffsetSec,
  useLyricsDisplaySettingsStore
} from './lyricsDisplaySettingsStore.ts'

test('clampLyricsSyncOffsetSec allows unbounded finite offsets rounded to 2 decimals', () => {
  assert.equal(LYRICS_SYNC_OFFSET_LIMIT_SEC, Number.POSITIVE_INFINITY)
  assert.equal(clampLyricsSyncOffsetSec(1.25), 1.25)
  assert.equal(clampLyricsSyncOffsetSec(-2), -2)
  assert.equal(clampLyricsSyncOffsetSec(9), 9)
  assert.equal(clampLyricsSyncOffsetSec(-9), -9)
  assert.equal(clampLyricsSyncOffsetSec(120.456), 120.46)
  assert.equal(clampLyricsSyncOffsetSec(-3600), -3600)
  assert.equal(clampLyricsSyncOffsetSec(Number.NaN), 0)
  assert.equal(clampLyricsSyncOffsetSec(Number.POSITIVE_INFINITY), 0)
  assert.equal(clampLyricsSyncOffsetSec('0.5'), 0)
  assert.equal(clampLyricsSyncOffsetSec(0.333), 0.33)
  assert.equal(clampLyricsSyncOffsetSec(-0), 0)
})

test('setSyncOffsetSec accumulates updater calls across arbitrary positive and negative ranges', () => {
  const store = useLyricsDisplaySettingsStore
  store.getState().setSyncOffsetSec(0)
  store.getState().setSyncOffsetSec((previous) => previous + 0.25)
  store.getState().setSyncOffsetSec((previous) => previous + 0.25)
  assert.equal(store.getState().settings.syncOffsetSec, 0.5)
  store.getState().setSyncOffsetSec(42.5)
  assert.equal(store.getState().settings.syncOffsetSec, 42.5)
  store.getState().setSyncOffsetSec(-180)
  assert.equal(store.getState().settings.syncOffsetSec, -180)
  store.getState().resetToDefaults()
  assert.equal(store.getState().settings.syncOffsetSec, 0)
})

test('animation settings default on, persist toggles and clamp thresholds', () => {
  const store = useLyricsDisplaySettingsStore
  store.getState().resetToDefaults()
  assert.equal(store.getState().settings.sustainedVocalEnabled, true)
  assert.equal(store.getState().settings.hdrHighlightEnabled, false)
  store.getState().setAnimationSetting('lyricThreadEnabled', false)
  assert.equal(store.getState().settings.lyricThreadEnabled, false)
  store.getState().setSustainedVocalThresholdMs(5000)
  assert.equal(store.getState().settings.sustainedVocalThresholdMs, 2000)
  store.getState().setSustainedVocalGoldenThresholdMs(100)
  assert.equal(store.getState().settings.sustainedVocalGoldenThresholdMs, 2150)
  store.getState().resetToDefaults()
  assert.equal(store.getState().settings.lyricThreadEnabled, true)
})
