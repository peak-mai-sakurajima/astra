import assert from 'node:assert/strict'
import test from 'node:test'
import {
  clampSustainedGoldenMs,
  clampSustainedThresholdMs,
  sustainedGoldFactor,
  sustainedLengthBias,
  sustainedNeighborPush,
  sustainedScaleEnvelope,
  sustainedTextShadow,
  sustainedVibrato,
  threadPalette,
  threadTrailLifetimeMs
} from './lyricsEmphasis.ts'

test('scale envelope starts and ends at 1 and peaks near the requested scale', () => {
  assert.equal(sustainedScaleEnvelope(0, 1.3), 1)
  assert.ok(Math.abs(sustainedScaleEnvelope(1, 1.3) - 1) < 1e-9)
  const peak = Math.max(...Array.from({ length: 101 }, (_, i) => sustainedScaleEnvelope(i / 100, 1.3)))
  assert.ok(peak > 1.2 && peak <= 1.3 + 1e-9)
})

test('vibrato is silent early and bounded afterwards', () => {
  assert.deepEqual(sustainedVibrato(1, 0.1), { x: 0, y: 0, amplitude: 0 })
  for (let i = 20; i <= 100; i += 5) {
    const v = sustainedVibrato(i / 10, i / 100)
    assert.ok(Math.abs(v.x) <= 1.15 + 1e-9)
  }
})

test('gold factor ramps to 1 at the golden threshold', () => {
  assert.equal(sustainedGoldFactor(0.7, 0.65, 1.5), 0)
  assert.equal(sustainedGoldFactor(1.5, 0.65, 1.5), 1)
  const mid = sustainedGoldFactor(1.4, 0.65, 1.5)
  assert.ok(mid > 0 && mid < 1)
})

test('length bias and text shadow behave', () => {
  assert.equal(sustainedLengthBias(0.5, 0.65), 0)
  assert.ok(sustainedLengthBias(1.3, 0.65) > 0.4)
  assert.equal(sustainedTextShadow(0.5, 1).isGolden, true)
  assert.equal(sustainedTextShadow(0.5, 0).isGolden, false)
})

test('neighbor push respects distance, side and rtl', () => {
  assert.equal(sustainedNeighborPush(4, 'after', 1, 0, false), null)
  assert.equal(sustainedNeighborPush(1, 'after', 0.001, 0, false), null)
  const after = sustainedNeighborPush(1, 'after', 1, 0, false)!
  const before = sustainedNeighborPush(1, 'before', 1, 0, false)!
  const rtl = sustainedNeighborPush(1, 'after', 1, 0, true)!
  assert.ok(after.translateX > 0 && before.translateX < 0 && rtl.translateX < 0)
  assert.ok(after.scale >= 0.85 && after.scale < 1)
})

test('clamps keep thresholds sane', () => {
  assert.equal(clampSustainedThresholdMs(10), 300)
  assert.equal(clampSustainedThresholdMs(99999), 2000)
  assert.equal(clampSustainedThresholdMs('x'), 650)
  assert.equal(clampSustainedGoldenMs(100, 650), 800)
  assert.equal(clampSustainedGoldenMs(undefined, 650), 1500)
})

test('thread palette and lifetimes', () => {
  assert.match(threadPalette(0, true, 1).core, /^rgba\(255, 245, 205/)
  assert.match(threadPalette(1, false, 1).glow, /^rgba\(245, 185, 250/)
  assert.equal(threadTrailLifetimeMs(true, false), 650)
  assert.equal(threadTrailLifetimeMs(false, true), 580)
  assert.equal(threadTrailLifetimeMs(false, false), 500)
})
