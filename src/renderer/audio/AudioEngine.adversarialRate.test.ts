import assert from 'node:assert/strict'
import test from 'node:test'
import { AudioEngine } from './AudioEngine.ts'
import type { SlowedReverbSettings } from './SlowedReverbProcessor.ts'

class MockAdversarialSource {
  buffer: AudioBuffer | null = null
  onended: (() => void) | null = null
  playbackRate = {
    value: 1.0,
    setValueAtTime(val: number) {
      this.value = val
    }
  }
  starts: Array<{ when: number; offset: number }> = []
  stops: Array<{ when: number }> = []
  isStopped = false

  start(when = 0, offset = 0): void {
    this.starts.push({ when, offset })
  }

  stop(when = 0): void {
    this.stops.push({ when })
    this.isStopped = true
  }

  connect(): void {}
  disconnect(): void {}
}

function createAdversarialHarness(
  initialSpeed = 1.0,
  initialEnabled = false,
  latencySeconds = 0.0
) {
  let simulatedTime = 1000.0
  const sources: MockAdversarialSource[] = []

  const context = {
    get currentTime() {
      return simulatedTime
    },
    set currentTime(v: number) {
      simulatedTime = v
    },
    sampleRate: 48_000,
    state: 'running' as const,
    async resume() {
      this.state = 'running'
    },
    createBufferSource() {
      const s = new MockAdversarialSource()
      sources.push(s)
      return s
    },
    createGain() {
      return {
        gain: {
          value: 1,
          setValueAtTime() {},
          linearRampToValueAtTime() {},
          cancelScheduledValues() {}
        },
        connect() {},
        disconnect() {}
      }
    }
  }

  const slowedSettings: SlowedReverbSettings = {
    enabled: initialEnabled,
    speed: initialSpeed,
    reverb: 0,
    echo: 0,
    pan: 0,
    width: 100,
    keepPitch: false,
    saturation: 0,
    eqLow: 0,
    eqMid: 0,
    eqHigh: 0
  }

  const mockSlowedReverbProcessor = {
    settings: slowedSettings,
    getSettings() {
      return { ...this.settings }
    },
    updateSettings(s: Partial<SlowedReverbSettings>) {
      Object.assign(this.settings, s)
    },
    applyPlaybackRate(source: MockAdversarialSource | null) {
      if (!source) return
      const rate = this.settings.enabled && Number.isFinite(this.settings.speed) && this.settings.speed > 0
        ? this.settings.speed
        : 1.0
      source.playbackRate.value = rate
    }
  }

  const buffer = {
    duration: 300,
    length: 14_400_000,
    sampleRate: 48_000,
    numberOfChannels: 2
  } as AudioBuffer

  const engine = new AudioEngine()

  Object.assign(engine, {
    context,
    audioBuffer: buffer,
    slowedReverbProcessor: mockSlowedReverbProcessor,
    initContext: async () => undefined,
    connectSourceWithRouting() {},
    connectSourceToAnalysisTap() {},
    disconnectSourceRouting() {},
    startTimeUpdate() {},
    stopTimeUpdate() {},
    updateNextNormalizationCache() {},
    cancelScheduledNext() {
      const self = this as unknown as { nextSourceNode: MockAdversarialSource | null; scheduledEndTime: number }
      if (self.nextSourceNode) {
        try {
          self.nextSourceNode.onended = null
          self.nextSourceNode.stop()
        } catch { /* ignore */ }
        self.nextSourceNode = null
      }
      self.scheduledEndTime = 0
    },
    scheduleNormalizationTransition() {},
    getAdaptiveUpmixLatencySeconds: () => latencySeconds,
    getParallaxEndpointLatencySeconds: () => 0,
    assertParallaxScheduledLead() {},
    schedulePlaybackFade: () => undefined
  })

  engine.playbackFadeEnabled = false

  return {
    engine,
    context,
    sources,
    buffer,
    slowedProcessor: mockSlowedReverbProcessor,
    advanceWallClock(seconds: number) {
      simulatedTime += seconds
    },
    getLatestSource(): MockAdversarialSource | undefined {
      return sources[sources.length - 1]
    }
  }
}

// Deterministic Mulberry32 PRNG
function createSeededRng(seed: number) {
  let s = seed >>> 0
  return function next(): number {
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

test('Adversarial Test 1: Rapid seek-pause-play-ratechange permutations (200 randomized actions across 3 seeds)', async () => {
  const seeds = [123456789, 987654321, 555666777]

  for (const seed of seeds) {
    const { engine, advanceWallClock } = createAdversarialHarness(1.0, false)
    const rng = createSeededRng(seed)

    let oracleState: 'stopped' | 'playing' | 'paused' = 'stopped'
    let oraclePos = 0.0
    let oracleRate = 1.0
    const duration = 300.0

    await engine.play()
    oracleState = 'playing'
    assert.equal(engine.currentTime, 0.0)

    const availableRates = [0.5, 0.65, 0.8, 1.0, 1.25, 1.5, 1.75, 2.0]
    const actionTypes = ['advance', 'seek', 'rateChange', 'pause', 'play']

    for (let step = 1; step <= 200; step++) {
      const actionIndex = Math.floor(rng() * actionTypes.length)
      const action = actionTypes[actionIndex]

      if (action === 'advance') {
        const dt = 0.05 + rng() * 4.95
        advanceWallClock(dt)
        if (oracleState === 'playing') {
          oraclePos = Math.min(duration, oraclePos + dt * oracleRate)
        }
      } else if (action === 'seek') {
        const target = Math.floor(rng() * (duration - 10)) + rng()
        await engine.seek(target)
        oraclePos = Math.max(0, Math.min(target, duration))
      } else if (action === 'rateChange') {
        const rateIndex = Math.floor(rng() * availableRates.length)
        const selectedRate = availableRates[rateIndex]
        const enabled = selectedRate !== 1.0
        engine.updateSlowedReverb({ enabled, speed: selectedRate })
        oracleRate = selectedRate
      } else if (action === 'pause') {
        if (oracleState === 'playing') {
          engine.pause()
          oracleState = 'paused'
        }
      } else if (action === 'play') {
        if (oracleState !== 'playing') {
          await engine.play()
          oracleState = 'playing'
        }
      }

      const actualCurrent: number = engine.currentTime
      const actualGet = engine.getCurrentTime()
      assert.equal(actualCurrent, actualGet, `Seed ${seed} step ${step}: currentTime and getCurrentTime must match`)

      const diff = Math.abs(actualCurrent - oraclePos)
      assert.ok(
        diff < 1e-3,
        `Seed ${seed} step ${step} (${action}) failed: expected ${oraclePos.toFixed(4)}, got ${actualCurrent.toFixed(4)} (diff=${diff.toFixed(6)}), state=${oracleState}, rate=${oracleRate}`
      )

      if (oracleState === 'playing') {
        assert.ok(
          Math.abs(engine.playbackRate - oracleRate) < 1e-4,
          `Seed ${seed} step ${step}: expected playbackRate ${oracleRate}, got ${engine.playbackRate}`
        )
      }
    }
  }
})

test('Adversarial Test 2: Multiple sequential seeks under 0.8x and 1.25x speed', async () => {
  // Test under 0.8x
  {
    const { engine, sources, advanceWallClock } = createAdversarialHarness(0.8, true)
    await engine.play()

    const seekSequence08 = [10.0, 45.5, 120.0, 5.0, 250.0, 0.0, 180.0, 290.0, 15.0]

    for (let i = 0; i < seekSequence08.length; i++) {
      const seekTarget = seekSequence08[i]
      await engine.seek(seekTarget)

      assert.ok(
        Math.abs(engine.currentTime - seekTarget) < 1e-4,
        `0.8x seek #${i}: immediate position expected ${seekTarget}, got ${engine.currentTime}`
      )

      const latestSource = sources[sources.length - 1]
      assert.equal(latestSource.playbackRate.value, 0.8, `0.8x seek #${i}: source playbackRate must be 0.8`)

      // Advance wall clock by 2.5s -> media advances by 2.5 * 0.8 = 2.0s
      advanceWallClock(2.5)
      const expectedPostAdvance = Math.min(300.0, seekTarget + 2.0)
      assert.ok(
        Math.abs(engine.currentTime - expectedPostAdvance) < 1e-4,
        `0.8x seek #${i} post-advance: expected ${expectedPostAdvance}, got ${engine.currentTime}`
      )
    }
  }

  // Test under 1.25x
  {
    const { engine, sources, advanceWallClock } = createAdversarialHarness(1.25, true)
    await engine.play()

    const seekSequence125 = [25.0, 80.0, 15.0, 190.0, 2.0, 290.0, 50.0, 110.0]

    for (let i = 0; i < seekSequence125.length; i++) {
      const seekTarget = seekSequence125[i]
      await engine.seek(seekTarget)

      assert.ok(
        Math.abs(engine.currentTime - seekTarget) < 1e-4,
        `1.25x seek #${i}: immediate position expected ${seekTarget}, got ${engine.currentTime}`
      )

      const latestSource = sources[sources.length - 1]
      assert.equal(latestSource.playbackRate.value, 1.25, `1.25x seek #${i}: source playbackRate must be 1.25`)

      // Advance wall clock by 4.0s -> media advances by 4.0 * 1.25 = 5.0s
      advanceWallClock(4.0)
      const expectedPostAdvance = Math.min(300.0, seekTarget + 5.0)
      assert.ok(
        Math.abs(engine.currentTime - expectedPostAdvance) < 1e-4,
        `1.25x seek #${i} post-advance: expected ${expectedPostAdvance}, got ${engine.currentTime}`
      )
    }
  }
})

test('Adversarial Test 3: Rate changes while paused (10 successive rate alterations, resume verification)', async () => {
  const { engine, advanceWallClock } = createAdversarialHarness(1.0, false)

  await engine.play()
  // Play for 12.0s wall clock at 1.0x -> media position = 12.0s
  advanceWallClock(12.0)
  assert.ok(Math.abs(engine.currentTime - 12.0) < 1e-4)

  // Pause at 12.0s
  engine.pause()
  assert.ok(Math.abs(engine.currentTime - 12.0) < 1e-4)

  // Change rate 10 successive times while paused, advancing wall clock during paused intervals
  const testRates = [0.5, 0.65, 0.8, 1.15, 1.5, 0.9, 1.25, 1.75, 0.7, 0.85]

  for (let i = 0; i < testRates.length; i++) {
    const rate = testRates[i]
    engine.updateSlowedReverb({ enabled: true, speed: rate })

    // Verify position remains strictly 12.0s at each rate change
    assert.ok(
      Math.abs(engine.currentTime - 12.0) < 1e-4,
      `Rate change #${i + 1} (${rate}x) while paused must not move currentTime; got ${engine.currentTime}`
    )
    assert.equal(engine.playbackRate, rate, `Rate change #${i + 1}: engine.playbackRate must reflect ${rate}`)

    // Advance wall clock 3.0 seconds while paused
    advanceWallClock(3.0)

    // Position must STILL be 12.0s
    assert.ok(
      Math.abs(engine.currentTime - 12.0) < 1e-4,
      `Wall clock advance while paused at ${rate}x must not move currentTime; got ${engine.currentTime}`
    )
  }

  // Resume playback (final rate is 0.85x)
  await engine.play()
  assert.ok(
    Math.abs(engine.currentTime - 12.0) < 1e-4,
    `Resuming after 10 paused rate changes must resume exactly at 12.0s; got ${engine.currentTime}`
  )

  // Advance wall clock 20.0s playing at 0.85x
  advanceWallClock(20.0)
  const expectedEnd = 12.0 + (20.0 * 0.85) // 29.0s
  assert.ok(
    Math.abs(engine.currentTime - expectedEnd) < 1e-4,
    `Post-resume 0.85x advance: expected ${expectedEnd}s, got ${engine.currentTime}`
  )
})

test('Adversarial Test 4: Gapless transition under varying rates across 3 sequential tracks', async () => {
  const { engine, advanceWallClock } = createAdversarialHarness(0.8, true)

  const track1 = { duration: 100.0, length: 100 * 48000, sampleRate: 48000, numberOfChannels: 2 } as AudioBuffer
  const track2 = { duration: 120.0, length: 120 * 48000, sampleRate: 48000, numberOfChannels: 2 } as AudioBuffer
  const track3 = { duration: 80.0, length: 80 * 48000, sampleRate: 48000, numberOfChannels: 2 } as AudioBuffer

  const internals = engine as unknown as {
    audioBuffer: AudioBuffer | null
    nextBuffer: AudioBuffer | null
    scheduledEndTime: number
    nextSourceNode: MockAdversarialSource | null
    scheduleGaplessTransition: () => void
    performGaplessTransition: () => void
  }
  internals.audioBuffer = track1

  internals.nextBuffer = track2

  // Start track 1 at t=1000.0 context time
  await engine.play()
  assert.equal(engine.currentTime, 0.0)

  // Advance 75s wall clock at 0.8x -> media = 60s
  advanceWallClock(75.0)
  assert.ok(Math.abs(engine.currentTime - 60.0) < 1e-4)

  // Schedule gapless transition to track 2
  internals.scheduleGaplessTransition()

  // Track 1 remaining media = 40s. At 0.8x wall clock = 50s.
  // Scheduled transition time = 1075 + 50 = 1125.
  assert.ok(Math.abs(internals.scheduledEndTime - 1125.0) < 1e-4)
  assert.equal(internals.nextSourceNode?.playbackRate.value, 0.8)

  // Advance 50s to transition boundary
  advanceWallClock(50.0)
  internals.performGaplessTransition()

  // Verify track 2 active and starts at 0.0s
  assert.equal(internals.audioBuffer?.duration, 120.0)
  assert.ok(Math.abs(engine.currentTime - 0.0) < 1e-4)

  // Change rate on track 2 to 1.25x
  engine.updateSlowedReverb({ enabled: true, speed: 1.25 })
  assert.equal(engine.playbackRate, 1.25)

  // Advance 40s wall clock on track 2 at 1.25x -> media = 50s
  advanceWallClock(40.0)
  assert.ok(Math.abs(engine.currentTime - 50.0) < 1e-4)

  // Now buffer track 3 and schedule transition
  internals.nextBuffer = track3
  internals.scheduleGaplessTransition()

  // Track 2 remaining media = 120 - 50 = 70s.
  // At 1.25x wall clock = 70 / 1.25 = 56s.
  // Current context time = 1125 + 40 = 1165.
  // Scheduled transition time = 1165 + 56 = 1221.
  assert.ok(Math.abs(internals.scheduledEndTime - 1221.0) < 1e-4)
  assert.equal(internals.nextSourceNode?.playbackRate.value, 1.25)

  // Advance 56s to second transition boundary
  advanceWallClock(56.0)
  internals.performGaplessTransition()

  // Verify track 3 active and starts at 0.0s
  assert.equal(internals.audioBuffer?.duration, 80.0)
  assert.ok(Math.abs(engine.currentTime - 0.0) < 1e-4)

  // Switch rate on track 3 to 0.75x
  engine.updateSlowedReverb({ enabled: true, speed: 0.75 })
  advanceWallClock(20.0)
  assert.ok(Math.abs(engine.currentTime - 15.0) < 1e-4)
})

test('Adversarial Test 5: Boundary conditions (clamping negative seek, overflow seek, and invalid rates)', async () => {
  const { engine, advanceWallClock } = createAdversarialHarness(1.0, false)
  await engine.play()

  // Negative seek clamp
  await engine.seek(-25.0)
  assert.equal(engine.currentTime, 0.0, 'Negative seek must clamp to 0.0')

  // Past duration seek clamp (duration is 300)
  await engine.seek(9999.0)
  assert.equal(engine.currentTime, 300.0, 'Overflow seek must clamp to duration (300.0)')

  // Resuming after overflow seek
  advanceWallClock(10.0)
  assert.equal(engine.currentTime, 300.0, 'Time past duration must remain clamped to duration')

  // Invalid rates: 0, negative, NaN, Infinity should fall back to 1.0 safe rate
  engine.updateSlowedReverb({ enabled: true, speed: 0 })
  assert.equal(engine.playbackRate, 1.0, '0 rate must safely fall back to 1.0')

  engine.updateSlowedReverb({ enabled: true, speed: -2.5 })
  assert.equal(engine.playbackRate, 1.0, 'Negative rate must safely fall back to 1.0')

  engine.updateSlowedReverb({ enabled: true, speed: Number.NaN })
  assert.equal(engine.playbackRate, 1.0, 'NaN rate must safely fall back to 1.0')

  engine.updateSlowedReverb({ enabled: true, speed: Number.POSITIVE_INFINITY })
  assert.equal(engine.playbackRate, 1.0, 'Infinity rate must safely fall back to 1.0')
})

test('Adversarial Test 6: Latency compensation continuity across rate switches and seeks', async () => {
  const latency = 0.045 // 45ms DSP latency
  const { engine, advanceWallClock } = createAdversarialHarness(1.0, false, latency)

  await engine.play()
  // At t=0, rawMedia=0, compensated = Math.max(0, 0 - 0.045) = 0
  assert.equal(engine.currentTime, 0.0)

  // Advance 10s wall clock at 1.0x -> rawMedia = 10.0, compensated = 10.0 - 0.045 = 9.955
  advanceWallClock(10.0)
  assert.ok(Math.abs(engine.currentTime - 9.955) < 1e-4)

  // Switch rate to 0.8x -> must remain continuous (no jump)
  engine.updateSlowedReverb({ enabled: true, speed: 0.8 })
  assert.ok(
    Math.abs(engine.currentTime - 9.955) < 1e-4,
    `Latency compensated position must remain continuous across rate switch; got ${engine.currentTime}`
  )

  // Advance 10s wall clock at 0.8x -> media advances by 8.0s -> rawMedia = 18.0, compensated = 17.955
  advanceWallClock(10.0)
  assert.ok(Math.abs(engine.currentTime - 17.955) < 1e-4)

  // Seek to 50.0s
  await engine.seek(50.0)
  // Immediately after seek: rawMedia = 50.0, compensated = 50.0 - 0.045 = 49.955
  assert.ok(
    Math.abs(engine.currentTime - 49.955) < 1e-4,
    `Immediately after seek with latency, expected 49.955, got ${engine.currentTime}`
  )

  // Advance 5s wall clock at 0.8x -> rawMedia = 50.0 + 4.0 = 54.0, compensated = 53.955
  advanceWallClock(5.0)
  assert.ok(Math.abs(engine.currentTime - 53.955) < 1e-4)
})

test('Adversarial Test 7: Rapid pause-play toggling without drift (25 rapid toggles)', async () => {
  const { engine, advanceWallClock } = createAdversarialHarness(0.85, true)
  await engine.play()

  advanceWallClock(5.0) // 5 * 0.85 = 4.25s
  assert.ok(Math.abs(engine.currentTime - 4.25) < 1e-4)

  // Rapidly toggle pause and play 25 times with zero wall-clock advance during transitions
  for (let i = 0; i < 25; i++) {
    engine.pause()
    assert.ok(Math.abs(engine.currentTime - 4.25) < 1e-4)
    await engine.play()
    assert.ok(Math.abs(engine.currentTime - 4.25) < 1e-4)
  }

  // Advance 10s wall clock playing at 0.85x
  advanceWallClock(10.0)
  const expected = 4.25 + (10.0 * 0.85) // 12.75s
  assert.ok(
    Math.abs(engine.currentTime - expected) < 1e-4,
    `Expected ${expected} after 25 rapid pause-play toggles, got ${engine.currentTime}`
  )
})
