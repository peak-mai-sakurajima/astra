import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildBraccatoTickOptions,
  isBraccatoViewVisible,
  resolveBraccatoLyricTime,
  resolveBraccatoPlaybackRate,
  resolveBraccatoSeekTime
} from './braccatoHost.ts'

test('playback rate stays neutral without slowed reverb', () => {
  assert.equal(resolveBraccatoPlaybackRate(null), 1)
  assert.equal(resolveBraccatoPlaybackRate(undefined), 1)
  assert.equal(resolveBraccatoPlaybackRate({ enabled: false, speed: 0.8 }), 1)
})

test('playback rate follows a valid enabled slowed reverb speed', () => {
  assert.equal(resolveBraccatoPlaybackRate({ enabled: true, speed: 0.75 }), 0.75)
  assert.equal(resolveBraccatoPlaybackRate({ enabled: true, speed: 1.5 }), 1.5)
})

test('playback rate rejects non-finite or non-positive speeds', () => {
  assert.equal(resolveBraccatoPlaybackRate({ enabled: true, speed: 0 }), 1)
  assert.equal(resolveBraccatoPlaybackRate({ enabled: true, speed: -1 }), 1)
  assert.equal(resolveBraccatoPlaybackRate({ enabled: true, speed: Number.NaN }), 1)
  assert.equal(
    resolveBraccatoPlaybackRate({ enabled: true, speed: Number.POSITIVE_INFINITY }),
    1
  )
})

test('seek time adds the audio delay and clamps to the track', () => {
  assert.equal(resolveBraccatoSeekTime(10, 200, 250), 10.25)
  assert.equal(resolveBraccatoSeekTime(10, 200, 0), 10)
  assert.equal(resolveBraccatoSeekTime(10, 200, -250), 10)
  assert.equal(resolveBraccatoSeekTime(10, 200, Number.NaN), 10)
})

test('seek time clamps to zero and to the duration', () => {
  assert.equal(resolveBraccatoSeekTime(-4, 200, 0), 0)
  assert.equal(resolveBraccatoSeekTime(199.9, 200, 250), 200)
  assert.equal(resolveBraccatoSeekTime(10, 0, 0), 10)
  assert.equal(resolveBraccatoSeekTime(10, Number.NaN, 0), 10)
})

test('seek time rejects a non-finite lyric time', () => {
  assert.equal(resolveBraccatoSeekTime(Number.NaN, 200, 0), null)
  assert.equal(resolveBraccatoSeekTime(Number.POSITIVE_INFINITY, 200, 0), null)
})

test('lyric time applies the user sync offset before the audio delay', () => {
  assert.equal(resolveBraccatoLyricTime(10, 200, 250, 0), 9.75)
  assert.equal(resolveBraccatoLyricTime(10, 200, 250, 1.5), 11.25)
  assert.equal(resolveBraccatoLyricTime(10, 200, 250, -1.5), 8.25)
  assert.equal(resolveBraccatoLyricTime(10, 200, 0, Number.NaN), 10)
  assert.equal(resolveBraccatoLyricTime(-3, 200, 0, 0), 0)
  assert.equal(resolveBraccatoLyricTime(199.9, 200, 250, 0), 199.65)
})

test('seek time reverses the user sync offset before adding the audio delay', () => {
  assert.equal(resolveBraccatoSeekTime(10, 200, 250, 0), 10.25)
  assert.equal(resolveBraccatoSeekTime(10, 200, 250, 1.5), 8.75)
  assert.equal(resolveBraccatoSeekTime(10, 200, 250, -1.5), 11.75)
  assert.equal(resolveBraccatoSeekTime(10, 200, 250, Number.NaN), 10.25)
  assert.equal(resolveBraccatoSeekTime(0.5, 200, 250, 1.5), 0)
})

test('view visibility needs a visible document, active surface and measurable viewport', () => {
  const viewport = { clientWidth: 640, clientHeight: 480 }
  assert.equal(
    isBraccatoViewVisible({ documentVisible: true, surfaceActive: true, viewport }),
    true
  )
  assert.equal(
    isBraccatoViewVisible({ documentVisible: false, surfaceActive: true, viewport }),
    false
  )
  assert.equal(
    isBraccatoViewVisible({ documentVisible: true, surfaceActive: false, viewport }),
    false
  )
  assert.equal(
    isBraccatoViewVisible({
      documentVisible: true,
      surfaceActive: true,
      viewport: { clientWidth: 640, clientHeight: 0 }
    }),
    false
  )
  assert.equal(
    isBraccatoViewVisible({
      documentVisible: true,
      surfaceActive: true,
      viewport: { clientWidth: 0, clientHeight: 480 }
    }),
    false
  )
  assert.equal(
    isBraccatoViewVisible({ documentVisible: true, surfaceActive: true, viewport: null }),
    false
  )
})

test('tick options carry the exact snapshot and neutral offsets', () => {
  assert.deepEqual(
    buildBraccatoTickOptions({
      eventCreationTime: 1720000000000,
      isPlaying: true,
      playbackRate: 0.82
    }),
    {
      eventCreationTime: 1720000000000,
      isPlaying: true,
      smoothScroll: true,
      globalLyricOffset: 0,
      lyricOffset: 0,
      richsyncOffsetTrim: 0,
      lineOffsetTrim: 0,
      passiveScrollEnabled: false,
      playbackRate: 0.82
    }
  )
})
