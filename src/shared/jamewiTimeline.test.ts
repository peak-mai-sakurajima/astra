import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildJamewiTimeline,
  createJamewiDemoTracks,
  getJamewiFocusCueIndex,
  getJamewiPauseDotStates,
  getJamewiRowAt,
  getJamewiSpanVisual,
  jamewiRiseResponse
} from './jamewiTimeline.ts'

test('jamewiRiseResponse follows underdamped spring bounds', () => {
  assert.equal(jamewiRiseResponse(-0.1), 0)
  assert.equal(jamewiRiseResponse(0), 0)
  assert.equal(jamewiRiseResponse(0.65), 1)
  assert.equal(jamewiRiseResponse(2), 1)
  const mid = jamewiRiseResponse(0.25)
  assert.ok(mid > 0.85 && mid < 1.2, `Expected damped rise near overshoot, got ${mid}`)
})

test('buildJamewiTimeline inserts pause rows for gaps >= 2s and enforces LINE_LEAD_US', () => {
  const timeline = buildJamewiTimeline([
    {
      timestampMs: 0,
      endTimestampMs: 2000,
      text: 'First line',
      words: [
        { timestampMs: 0, durationMs: 800, text: 'First' },
        { timestampMs: 850, durationMs: 1150, text: 'line' }
      ]
    },
    {
      timestampMs: 5000,
      endTimestampMs: 7000,
      text: 'Second line'
    }
  ])

  assert.ok(timeline)
  assert.equal(timeline.cues.length, 2)
  assert.equal(timeline.rows.length, 3)
  assert.equal(timeline.rows[0].kind, 'cue')
  assert.equal(timeline.rows[1].kind, 'pause')
  assert.equal(timeline.rows[2].kind, 'cue')

  // Before pause delay (2.0s + 0.3s = 2.3s), still on first row
  assert.equal(getJamewiRowAt(timeline, 2_100_000), 0)
  // After pause delay, switches to pause row
  assert.equal(getJamewiRowAt(timeline, 2_400_000), 1)
  // 220ms lead-in moves to second cue row at 4.78s
  assert.equal(getJamewiFocusCueIndex(timeline, 4_780_000), 1)
  assert.equal(getJamewiRowAt(timeline, 4_780_000), 2)
})

test('buildJamewiTimeline clears invalid overlapping word spans so line lights whole', () => {
  const timeline = buildJamewiTimeline([
    {
      timestampMs: 1000,
      endTimestampMs: 4000,
      text: 'Hello world',
      words: [
        { timestampMs: 1000, durationMs: 2000, text: 'Hello' },
        { timestampMs: 1500, durationMs: 1000, text: 'world' }
      ]
    }
  ])

  assert.ok(timeline)
  assert.equal(timeline.cues[0].spans.length, 0)
})

test('getJamewiSpanVisual animates held swell and disables motion in static mode', () => {
  const span = {
    startUs: 1_000_000,
    endUs: 2_000_000,
    text: 'glow',
    startChar: 0,
    endChar: 4,
    isHeld: true
  }
  const before = getJamewiSpanVisual(span, 500_000, true)
  assert.equal(before.progress, 0)
  assert.equal(before.glow, 0)

  const during = getJamewiSpanVisual(span, 1_400_000, true)
  assert.ok(during.progress > 0 && during.progress < 1)
  assert.ok(during.liftPx > 0)
  assert.ok(during.scale > 1)
  assert.ok(during.glow > 0)

  const staticMode = getJamewiSpanVisual(span, 1_400_000, false)
  assert.equal(staticMode.liftPx, 0)
  assert.equal(staticMode.scale, 1)
  assert.equal(staticMode.glow, 0)
})

test('getJamewiPauseDotStates counts down across 3 dots and demo tracks build cleanly', () => {
  assert.deepEqual(getJamewiPauseDotStates(0, 3_000_000, 0), [0, 0, 0])
  assert.deepEqual(getJamewiPauseDotStates(0, 3_000_000, 1_000_000), [1, 0, 0])
  assert.deepEqual(getJamewiPauseDotStates(0, 3_000_000, 3_000_000), [1, 1, 1])

  const demos = createJamewiDemoTracks()
  assert.equal(demos.length, 2)
  assert.ok(demos[0].durationSeconds <= 30, 'Demo karaoke track should not idle for a long silent tail')
  const karaokeTimeline = buildJamewiTimeline(demos[0].syncedLines, { durationSeconds: demos[0].durationSeconds })
  assert.ok(karaokeTimeline)
  assert.ok(karaokeTimeline.rows.some((r) => r.kind === 'pause'))
  const plainTimeline = buildJamewiTimeline(demos[1].syncedLines, { plainLyrics: demos[1].plainLyrics })
  assert.ok(plainTimeline)
  assert.equal(plainTimeline.cues.length, 0)
  assert.ok(plainTimeline.plainText && plainTimeline.plainText.includes('Fold the letter'))
})

test('getJamewiFocusCueIndex does not leave an active cue early during leadUs', () => {
  const timeline = buildJamewiTimeline([
    { timestampMs: 0, endTimestampMs: 5000, text: 'First active line' },
    { timestampMs: 5000, endTimestampMs: 9000, text: 'Second back-to-back line' }
  ])
  assert.ok(timeline)
  assert.equal(getJamewiFocusCueIndex(timeline, 4_850_000), 0)
  assert.equal(getJamewiFocusCueIndex(timeline, 5_000_000), 1)
})

test('buildJamewiTimeline clears spans when a word token does not match line text', () => {
  const timeline = buildJamewiTimeline([
    {
      timestampMs: 0,
      endTimestampMs: 3000,
      text: 'Hello world',
      words: [
        { timestampMs: 0, durationMs: 800, text: 'Missing' },
        { timestampMs: 900, durationMs: 800, text: 'world' }
      ]
    }
  ])
  assert.ok(timeline)
  assert.equal(timeline.cues[0].spans.length, 0)
})
