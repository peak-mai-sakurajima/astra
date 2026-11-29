import assert from 'node:assert/strict'
import test from 'node:test'
import { AudioEngine } from './AudioEngine.ts'
import type { SlowedReverbSettings } from './SlowedReverbProcessor.ts'

class MockStressSource {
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

  start(when: number, offset = 0): void {
    this.starts.push({ when, offset })
  }

  stop(when = 0): void {
    this.stops.push({ when })
  }

  connect(): void {}
  disconnect(): void {}
}

function preparedStressEngine(initialSpeed = 1.0, initialEnabled = false, startContextTime = 100.0, bufferDuration = 5000) {
  let simulatedTime = startContextTime
  const sources: MockStressSource[] = []

  const context = {
    get currentTime() {
      return simulatedTime
    },
    set currentTime(v: number) {
      simulatedTime = v
    },
    sampleRate: 48_000,
    state: 'running',
    createBufferSource() {
      const s = new MockStressSource()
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
    applyPlaybackRate(source: MockStressSource | null) {
      if (!source) return
      const rate = this.settings.enabled && Number.isFinite(this.settings.speed) && this.settings.speed > 0
        ? this.settings.speed
        : 1.0
      source.playbackRate.value = rate
    }
  }

  const buffer = {
    duration: bufferDuration,
    length: bufferDuration * 48_000,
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
    cancelScheduledNext() {},
    scheduleNormalizationTransition() {},
    getAdaptiveUpmixLatencySeconds: () => 0,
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
    setWallClock(seconds: number) {
      simulatedTime = seconds
    }
  }
}

test('Stress 1: Extreme playback rates (0.2x, 0.5x, 1.5x, 2.0x, 0.05x, 5.0x) maintain strict monotonicity', async () => {
  const rates = [0.05, 0.2, 0.5, 1.5, 2.0, 5.0]

  for (const rate of rates) {
    const { engine, advanceWallClock } = preparedStressEngine(rate, true, 50.0, 10000)
    await engine.play()

    assert.equal(engine.playbackRate, rate)

    let previousTime = engine.currentTime
    const frameIntervalSec = 1 / 60 // 60fps simulation
    const totalFrames = 300 // 5 seconds of playback

    for (let frame = 0; frame < totalFrames; frame++) {
      advanceWallClock(frameIntervalSec)
      const current = engine.currentTime

      assert.ok(
        current >= previousTime,
        `Monotonicity violation at rate ${rate}x, frame ${frame}: prev=${previousTime}, current=${current}`
      )

      const expectedMediaTime = (frame + 1) * frameIntervalSec * rate
      const drift = Math.abs(current - expectedMediaTime)
      assert.ok(
        drift < 1e-4,
        `Precision drift too large at rate ${rate}x, frame ${frame}: expected=${expectedMediaTime}, actual=${current}, drift=${drift}`
      )

      previousTime = current
    }
  }
})

test('Stress 2: Extended 3000 seconds duration drift remains < 1 millisecond', async () => {
  // Test both slowed (0.8x) and nightcore (1.25x) over 3000 simulated seconds
  const testConfigs = [
    { rate: 0.8, duration: 3000 },
    { rate: 1.25, duration: 3000 },
    { rate: 1.0, duration: 3000 }
  ]

  for (const config of testConfigs) {
    const { engine, advanceWallClock } = preparedStressEngine(config.rate, true, 200.0, 10000)
    await engine.play()

    const stepSeconds = 3.0 // 1000 sample steps over 3000 seconds
    const totalSteps = config.duration / stepSeconds

    for (let step = 1; step <= totalSteps; step++) {
      advanceWallClock(stepSeconds)
      const wallElapsed = step * stepSeconds
      const expectedMedia = wallElapsed * config.rate
      const actualMedia = engine.currentTime
      const drift = Math.abs(actualMedia - expectedMedia)

      // Must remain strictly under 1 millisecond (0.001s)
      assert.ok(
        drift < 0.001,
        `Drift exceeded 1ms threshold at rate ${config.rate}x, step ${step} (${wallElapsed}s): drift=${drift}s, actual=${actualMedia}, expected=${expectedMedia}`
      )
    }

    // Check final position at 3000s
    const finalDrift = Math.abs(engine.currentTime - (config.duration * config.rate))
    assert.ok(
      finalDrift < 0.0001,
      `Final 3000s drift exceeded 0.1ms at rate ${config.rate}x: drift=${finalDrift}s`
    )
  }
})

test('Stress 3: Rapid toggle between Slowed (0.8x) and Normal (1.0x) 100 times in quick succession', async () => {
  const { engine, advanceWallClock } = preparedStressEngine(1.0, false, 50.0, 5000)
  await engine.play()

  // First 10s at 1.0x
  advanceWallClock(10.0)
  assert.ok(Math.abs(engine.currentTime - 10.0) < 1e-4)

  // Subtest 3A: Instantaneous rapid toggling (wall-clock delta = 0)
  // Verify that flipping the setting 100 times consecutively does not jump currentTime
  for (let i = 0; i < 100; i++) {
    const isSlowed = i % 2 === 0
    engine.updateSlowedReverb({
      enabled: isSlowed,
      speed: isSlowed ? 0.8 : 1.0
    })

    assert.ok(
      Math.abs(engine.currentTime - 10.0) < 1e-9,
      `Instantaneous toggle ${i} caused currentTime jump: ${engine.currentTime} vs 10.0`
    )
    assert.equal(engine.playbackRate, isSlowed ? 0.8 : 1.0)
  }

  // Subtest 3B: Dynamic rapid toggling with micro time progression (0.05s per toggle for 100 toggles)
  let expectedMedia = engine.currentTime
  let prevTime = engine.currentTime

  for (let i = 0; i < 100; i++) {
    const toggleToSlowed = i % 2 === 0
    const activeRate = toggleToSlowed ? 0.8 : 1.0

    engine.updateSlowedReverb({
      enabled: toggleToSlowed,
      speed: activeRate
    })

    // Advance 50ms wall clock
    const deltaWall = 0.05
    advanceWallClock(deltaWall)
    expectedMedia += deltaWall * activeRate

    const current = engine.currentTime

    // Strict monotonicity: currentTime must strictly increase
    assert.ok(
      current >= prevTime,
      `Monotonicity violation during rapid toggle ${i}: prev=${prevTime}, curr=${current}`
    )

    // Cumulative drift check: must remain under 1 millisecond
    const drift = Math.abs(current - expectedMedia)
    assert.ok(
      drift < 0.001,
      `Cumulative drift exceeded 1ms during rapid toggle ${i}: drift=${drift}s, actual=${current}, expected=${expectedMedia}`
    )

    prevTime = current
  }
})

test('Stress 4: Edge case rates (zero, negative, NaN, Infinity) are safely guarded against division by zero and NaN', async () => {
  const { engine, advanceWallClock } = preparedStressEngine(1.0, false, 100.0, 5000)
  await engine.play()
  advanceWallClock(10.0)
  assert.ok(Math.abs(engine.currentTime - 10.0) < 1e-4)

  // Test zero speed: should fallback to 1.0x safe rate without throwing or division by zero
  engine.updateSlowedReverb({ enabled: true, speed: 0 })
  assert.equal(engine.playbackRate, 1.0, 'Zero rate must fallback to safe rate 1.0')
  assert.ok(Number.isFinite(engine.currentTime), 'currentTime must remain finite on zero rate')
  advanceWallClock(5.0)
  assert.ok(Math.abs(engine.currentTime - 15.0) < 1e-4, 'Media must advance at safe rate 1.0x when speed is zero')

  // Test negative speed: -1.0x
  engine.updateSlowedReverb({ enabled: true, speed: -1.0 })
  assert.equal(engine.playbackRate, 1.0, 'Negative rate must fallback to safe rate 1.0')
  assert.ok(Number.isFinite(engine.currentTime), 'currentTime must remain finite on negative rate')
  advanceWallClock(5.0)
  assert.ok(Math.abs(engine.currentTime - 20.0) < 1e-4, 'Media must advance forward at safe rate 1.0x when speed is negative')

  // Test NaN speed
  engine.updateSlowedReverb({ enabled: true, speed: Number.NaN })
  assert.equal(engine.playbackRate, 1.0, 'NaN rate must fallback to safe rate 1.0')
  assert.ok(!Number.isNaN(engine.currentTime), 'currentTime must not be NaN')
  advanceWallClock(5.0)
  assert.ok(Math.abs(engine.currentTime - 25.0) < 1e-4, 'Media must advance forward at safe rate 1.0x when speed is NaN')

  // Test Infinity speed
  engine.updateSlowedReverb({ enabled: true, speed: Number.POSITIVE_INFINITY })
  assert.equal(engine.playbackRate, 1.0, 'Infinity rate must fallback to safe rate 1.0')
  assert.ok(Number.isFinite(engine.currentTime), 'currentTime must remain finite on Infinity rate')
  advanceWallClock(5.0)
  assert.ok(Math.abs(engine.currentTime - 30.0) < 1e-4, 'Media must advance forward at safe rate 1.0x when speed is Infinity')
})

test('Stress 5: AudioEngine direct anchor with invalid rates guards against corruption', async () => {
  const { engine } = preparedStressEngine(1.0, false, 100.0, 5000)

  // Use internals to test setPlaybackAnchor resilience directly with hostile inputs
  const internals = engine as unknown as {
    setPlaybackAnchor: (mediaTime: number, contextTime: number, rate: number) => void
    playbackAnchorRate: number
    playbackAnchorMediaTime: number
    playbackAnchorContextTime: number
    startTime: number
  }

  // Hostile input 1: rate = 0
  internals.setPlaybackAnchor(10, 100, 0)
  assert.equal(internals.playbackAnchorRate, 1.0)
  assert.ok(Number.isFinite(internals.startTime))
  assert.equal(internals.startTime, 100 - 10)

  // Hostile input 2: rate = -5
  internals.setPlaybackAnchor(20, 150, -5)
  assert.equal(internals.playbackAnchorRate, 1.0)
  assert.ok(Number.isFinite(internals.startTime))

  // Hostile input 3: rate = NaN
  internals.setPlaybackAnchor(30, 200, Number.NaN)
  assert.equal(internals.playbackAnchorRate, 1.0)
  assert.ok(Number.isFinite(internals.startTime))

  // Hostile input 4: rate = Infinity
  internals.setPlaybackAnchor(40, 250, Number.POSITIVE_INFINITY)
  assert.equal(internals.playbackAnchorRate, 1.0)
  assert.ok(Number.isFinite(internals.startTime))

  // Hostile input 5: negative mediaTime or contextTime
  internals.setPlaybackAnchor(-10, -50, 0.8)
  assert.equal(internals.playbackAnchorMediaTime, 0, 'Negative mediaTime must clamp to 0')
  assert.equal(internals.playbackAnchorContextTime, 0, 'Negative contextTime must clamp to 0')
  assert.equal(internals.playbackAnchorRate, 0.8)
})

test('Stress 6: Rapid pause, resume, and seek spam during Slowed playback (0.8x)', async () => {
  const { engine, advanceWallClock } = preparedStressEngine(0.8, true, 100.0, 5000)
  await engine.play()

  for (let cycle = 0; cycle < 30; cycle++) {
    advanceWallClock(1.0) // 0.8s media
    engine.pause()
    const pauseMedia = engine.currentTime

    // Advance 2s wall clock while paused
    advanceWallClock(2.0)
    assert.equal(engine.currentTime, pauseMedia, 'currentTime must remain unchanged while paused')

    // Seek while paused
    const targetSeek = Math.min(4000, pauseMedia + 10.0)
    await engine.seek(targetSeek)
    assert.ok(Math.abs(engine.currentTime - targetSeek) < 1e-4)

    // Resume
    await engine.play()
    assert.ok(Math.abs(engine.currentTime - targetSeek) < 1e-4)

    advanceWallClock(0.5) // 0.4s media
    assert.ok(Math.abs(engine.currentTime - (targetSeek + 0.4)) < 1e-4)
  }
})

test('Stress 7: Initial context.currentTime is zero edge case on seek', async () => {
  const { engine, advanceWallClock } = preparedStressEngine(0.8, true, 0.0, 5000)
  await engine.play()
  assert.equal(engine.currentTime, 0)

  // Seek to 30s while context.currentTime is still 0
  await engine.seek(30)
  assert.ok(
    Math.abs(engine.currentTime - 30.0) < 1e-4,
    `currentTime should be 30.0 at seek(30) when context.currentTime is 0, got ${engine.currentTime}`
  )

  advanceWallClock(10.0)
  assert.ok(
    Math.abs(engine.currentTime - 38.0) < 1e-4,
    `currentTime should be 38.0 after 10s at 0.8x, got ${engine.currentTime}`
  )
})

test('Stress 8: Playback with non-zero start offset when context.currentTime is zero', async () => {
  const { engine, advanceWallClock } = preparedStressEngine(0.8, true, 0.0, 5000)
  // Restoring saved playback position at 20s while context.currentTime is 0
  ;(engine as unknown as { pauseTime: number }).pauseTime = 20.0
  await engine.play()

  assert.ok(
    Math.abs(engine.currentTime - 20.0) < 1e-4,
    `currentTime should be 20.0 when starting from offset 20s at context.currentTime=0, got ${engine.currentTime}`
  )

  advanceWallClock(10.0)
  assert.ok(
    Math.abs(engine.currentTime - 28.0) < 1e-4,
    `currentTime should be 28.0 after 10s at 0.8x, got ${engine.currentTime}`
  )
})

test('Stress 9: Gapless transition scheduling when context.currentTime is zero', async () => {
  const { engine } = preparedStressEngine(0.8, true, 0.0, 180)
  const nextBuffer = {
    duration: 200,
    length: 9_600_000,
    sampleRate: 48_000,
    numberOfChannels: 2
  } as AudioBuffer
  ;(engine as unknown as { nextBuffer: AudioBuffer | null }).nextBuffer = nextBuffer

  await engine.play()
  await engine.seek(100) // 100s into 180s track at rate 0.8x, context.currentTime = 0

  ;(engine as unknown as { scheduleGaplessTransition: () => void }).scheduleGaplessTransition()

  // Remaining media should be 180 - 100 = 80s.
  // At 0.8x rate, remaining wall-clock time should be 80 / 0.8 = 100s.
  // Scheduled end time should be context.currentTime (0) + 100s = 100s.
  const internals = engine as unknown as { scheduledEndTime: number }
  assert.ok(
    Math.abs(internals.scheduledEndTime - 100.0) < 1e-4,
    `scheduledEndTime should be 100.0s, got ${internals.scheduledEndTime}`
  )
})



