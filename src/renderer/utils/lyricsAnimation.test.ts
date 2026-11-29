import assert from 'node:assert/strict'
import test from 'node:test'
import {
  DEFAULT_LYRICS_ANIMATION_INTENSITY,
  DEFAULT_LYRICS_ANIMATION_SPEED,
  DEFAULT_LYRICS_ANIMATION_STYLE,
  DEFAULT_LYRICS_MOTION_MODE,
  LYRICS_ANIMATION_STYLES,
  buildLyricsAnimationAppearance,
  clampLyricsAnimationIntensity,
  clampLyricsAnimationSpeed,
  normalizeLyricsAnimationStyle,
  normalizeLyricsMotionMode,
  resolveLyricsMotion,
  shouldRunLyricsMotionLoops
} from './lyricsAnimation.ts'

test('exposes all 6 lyrics animation styles and normalizes unknown styles to classic', () => {
  assert.deepEqual(
    LYRICS_ANIMATION_STYLES.map((style) => style.id),
    ['classic', 'fluid', 'focus', 'karaoke', 'cinema', 'minimal']
  )
  assert.equal(normalizeLyricsAnimationStyle('cinema'), 'cinema')
  assert.equal(normalizeLyricsAnimationStyle('unknown-style'), DEFAULT_LYRICS_ANIMATION_STYLE)
  assert.equal(normalizeLyricsAnimationStyle(null), DEFAULT_LYRICS_ANIMATION_STYLE)
})

test('clamps and snaps speed and intensity steps cleanly', () => {
  assert.equal(clampLyricsAnimationSpeed('fast'), DEFAULT_LYRICS_ANIMATION_SPEED)
  assert.equal(clampLyricsAnimationSpeed(0.1), 0.5)
  assert.equal(clampLyricsAnimationSpeed(4), 2)
  assert.equal(clampLyricsAnimationSpeed(1.23), 1.25)

  assert.equal(clampLyricsAnimationIntensity(undefined), DEFAULT_LYRICS_ANIMATION_INTENSITY)
  assert.equal(clampLyricsAnimationIntensity(0), 0.25)
  assert.equal(clampLyricsAnimationIntensity(3), 1.5)
  assert.equal(clampLyricsAnimationIntensity(0.73), 0.75)
})

test('resolves motion mode and loop eligibility', () => {
  assert.equal(normalizeLyricsMotionMode('invalid'), DEFAULT_LYRICS_MOTION_MODE)
  assert.equal(resolveLyricsMotion('auto', false), 'full')
  assert.equal(resolveLyricsMotion('auto', true), 'reduced')
  assert.equal(resolveLyricsMotion('reduced', false), 'reduced')
  assert.equal(resolveLyricsMotion('static', false), 'static')

  assert.equal(shouldRunLyricsMotionLoops('full'), true)
  assert.equal(shouldRunLyricsMotionLoops('reduced'), false)
  assert.equal(shouldRunLyricsMotionLoops('static'), false)
})

test('buildLyricsAnimationAppearance outputs style variables, attributes and scroll theme config', () => {
  const fullCinema = buildLyricsAnimationAppearance({
    style: 'cinema',
    speed: 1.5,
    intensity: 1.4,
    motion: 'full'
  })
  assert.deepEqual(fullCinema.attributes, {
    'data-lyrics-animation': 'cinema',
    'data-lyrics-motion': 'full'
  })
  assert.deepEqual(fullCinema.style, {
    '--lyrics-anim-speed': '1.5',
    '--lyrics-anim-intensity': '1.4'
  })
  assert.match(fullCinema.themeConfig, /blyrics-target-scroll-pos-ratio = 0\.42;/)
  assert.match(fullCinema.themeConfig, /1000ms/)

  const minimal = buildLyricsAnimationAppearance({
    style: 'minimal',
    speed: 1.5,
    intensity: 1.5,
    motion: 'full'
  })
  assert.deepEqual(minimal.style, {
    '--lyrics-anim-speed': '1.5',
    '--lyrics-anim-intensity': String(DEFAULT_LYRICS_ANIMATION_INTENSITY)
  })

  const staticMode = buildLyricsAnimationAppearance({
    style: 'focus',
    speed: 1.8,
    intensity: 1.3,
    motion: 'static'
  })
  assert.deepEqual(staticMode.style, {
    '--lyrics-anim-speed': '1',
    '--lyrics-anim-intensity': '0.6'
  })
  assert.match(staticMode.themeConfig, /blyrics-line-scroll-duration = 1ms;/)
})
