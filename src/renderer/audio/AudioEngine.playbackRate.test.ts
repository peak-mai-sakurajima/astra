import { register } from 'node:module'
import assert from 'node:assert/strict'
import test from 'node:test'
import type { SlowedReverbSettings } from './SlowedReverbProcessor.ts'

try {
  register(new URL('../../../../scripts/node/resolve-ts-loader.mjs', import.meta.url))
} catch {
  // Loader might already be registered
}

const { AudioEngine } = await import('./AudioEngine.ts')

class MockSource {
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

function preparedRateEngine(initialSpeed = 1.0, initialEnabled = false) {
  let simulatedTime = 100.0
  const sources: MockSource[] = []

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
      const s = new MockSource()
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
    applyPlaybackRate(source: MockSource | null) {
      if (!source) return
      const rate = this.settings.enabled ? this.settings.speed : 1.0
      source.playbackRate.value = rate
    }
  }

  const buffer = {
    duration: 180,
    length: 8_640_000,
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
    }
  }
}

test('Case 1: 1.0x playback rate (wall clock == media clock)', async () => {
  const { engine, advanceWallClock } = preparedRateEngine(1.0, false)

  await engine.play()
  assert.equal(engine.currentTime, 0.0)
  assert.equal(engine.getCurrentTime(), 0.0)
  assert.equal(engine.playbackRate, 1.0)

  advanceWallClock(1.0)
  assert.ok(Math.abs(engine.currentTime - 1.0) < 1e-4, `Expected 1.0s, got ${engine.currentTime}`)
  assert.ok(Math.abs(engine.getCurrentTime() - 1.0) < 1e-4)

  advanceWallClock(4.0) // 5.0s elapsed
  assert.ok(Math.abs(engine.currentTime - 5.0) < 1e-4, `Expected 5.0s, got ${engine.currentTime}`)

  advanceWallClock(5.0) // 10.0s elapsed
  assert.ok(Math.abs(engine.currentTime - 10.0) < 1e-4, `Expected 10.0s, got ${engine.currentTime}`)
})

test('Case 2: 0.8x playback rate (media clock advances 0.8s per 1.0s wall clock)', async () => {
  const { engine, advanceWallClock } = preparedRateEngine(0.8, true)

  await engine.play()
  assert.equal(engine.currentTime, 0.0)
  assert.equal(engine.playbackRate, 0.8)

  advanceWallClock(1.0)
  assert.ok(Math.abs(engine.currentTime - 0.8) < 1e-4, `Expected 0.8s, got ${engine.currentTime}`)

  advanceWallClock(9.0) // 10.0s wall elapsed
  assert.ok(Math.abs(engine.currentTime - 8.0) < 1e-4, `Expected 8.0s, got ${engine.currentTime}`)

  advanceWallClock(40.0) // 50.0s wall elapsed
  assert.ok(Math.abs(engine.currentTime - 40.0) < 1e-4, `Expected 40.0s, got ${engine.currentTime}`)
})

test('Case 3: 1.25x playback rate (media clock advances 1.25s per 1.0s wall clock)', async () => {
  const { engine, advanceWallClock } = preparedRateEngine(1.25, true)

  await engine.play()
  assert.equal(engine.currentTime, 0.0)
  assert.equal(engine.playbackRate, 1.25)

  advanceWallClock(1.0)
  assert.ok(Math.abs(engine.currentTime - 1.25) < 1e-4, `Expected 1.25s, got ${engine.currentTime}`)

  advanceWallClock(7.0) // 8.0s wall elapsed
  assert.ok(Math.abs(engine.currentTime - 10.0) < 1e-4, `Expected 10.0s, got ${engine.currentTime}`)

  advanceWallClock(32.0) // 40.0s wall elapsed
  assert.ok(Math.abs(engine.currentTime - 50.0) < 1e-4, `Expected 50.0s, got ${engine.currentTime}`)
})

test('Case 4: Mid-track rate switch (switch 1.0x -> 0.8x at 30s: no jump or backward discontinuity)', async () => {
  const { engine, advanceWallClock } = preparedRateEngine(1.0, false)

  await engine.play()
  advanceWallClock(30.0)
  assert.ok(Math.abs(engine.currentTime - 30.0) < 1e-4, `Expected 30.0s before switch, got ${engine.currentTime}`)

  // Switch to 0.8x at 30s
  engine.updateSlowedReverb({ enabled: true, speed: 0.8 })

  // Verify instantaneous continuity (no jump)
  assert.ok(Math.abs(engine.currentTime - 30.0) < 1e-4, `Expected continuous 30.0s at switch, got ${engine.currentTime}`)
  assert.equal(engine.playbackRate, 0.8)

  // Advance 10s wall clock under 0.8x
  advanceWallClock(10.0)
  const expectedAt40Wall = 30.0 + (10.0 * 0.8) // 38.0s
  assert.ok(Math.abs(engine.currentTime - expectedAt40Wall) < 1e-4, `Expected 38.0s, got ${engine.currentTime}`)

  // Switch back to 1.0x
  engine.updateSlowedReverb({ enabled: false, speed: 1.0 })
  assert.ok(Math.abs(engine.currentTime - 38.0) < 1e-4, `Expected continuous 38.0s at reverse switch, got ${engine.currentTime}`)
  assert.equal(engine.playbackRate, 1.0)

  // Advance 5s wall clock under 1.0x
  advanceWallClock(5.0)
  const expectedAt45Wall = 38.0 + (5.0 * 1.0) // 43.0s
  assert.ok(Math.abs(engine.currentTime - expectedAt45Wall) < 1e-4, `Expected 43.0s, got ${engine.currentTime}`)
})

test('Case 5: Seek during non-1.0x rate (accurate seek position and resumed rate scaling)', async () => {
  const { engine, sources, advanceWallClock } = preparedRateEngine(0.8, true)

  await engine.play()
  advanceWallClock(15.0) // 12.0s media elapsed

  // Seek to 60s
  await engine.seek(60)

  // Verify immediate seek position
  assert.ok(Math.abs(engine.currentTime - 60.0) < 1e-4, `Expected 60.0s right after seek, got ${engine.currentTime}`)

  // Verify newly created source has playbackRate 0.8
  const latestSource = sources[sources.length - 1]
  assert.equal(latestSource.playbackRate.value, 0.8, 'New source node must receive active playback rate on seek')

  // Advance 5s wall clock
  advanceWallClock(5.0)
  assert.ok(Math.abs(engine.currentTime - 64.0) < 1e-4, `Expected 64.0s after 5s wall clock, got ${engine.currentTime}`)

  // Advance another 15s wall clock (total 20s post-seek)
  advanceWallClock(15.0)
  assert.ok(Math.abs(engine.currentTime - 76.0) < 1e-4, `Expected 76.0s after 20s wall clock, got ${engine.currentTime}`)
})

test('Case 6: Pause and resume under non-1.0x rate (paused duration does not advance media clock)', async () => {
  const { engine, advanceWallClock } = preparedRateEngine(0.8, true)

  await engine.play()
  advanceWallClock(10.0) // 8.0s media elapsed

  // Pause
  engine.pause()
  assert.ok(Math.abs(engine.currentTime - 8.0) < 1e-4, `Expected 8.0s at pause, got ${engine.currentTime}`)

  // Simulate staying paused for 25s wall clock
  advanceWallClock(25.0)
  assert.ok(Math.abs(engine.currentTime - 8.0) < 1e-4, `Paused duration must not advance media clock; got ${engine.currentTime}`)

  // Resume
  await engine.play()
  assert.ok(Math.abs(engine.currentTime - 8.0) < 1e-4, `Expected 8.0s immediately after resume, got ${engine.currentTime}`)

  // Advance 10s wall clock playing
  advanceWallClock(10.0)
  assert.ok(Math.abs(engine.currentTime - 16.0) < 1e-4, `Expected 16.0s after resume advance, got ${engine.currentTime}`)
})

test('Case 7: Gapless transition remaining duration scaling', async () => {
  const { engine, advanceWallClock } = preparedRateEngine(0.8, true)

  const nextBuffer = {
    duration: 200,
    length: 9_600_000,
    sampleRate: 48_000,
    numberOfChannels: 2
  } as AudioBuffer

  // Set nextBuffer for gapless transition
  ;(engine as unknown as { nextBuffer: AudioBuffer | null }).nextBuffer = nextBuffer

  await engine.play()
  // Buffer duration is 180s. Advance 125s wall clock at 0.8x -> media position = 100s.
  advanceWallClock(125.0)
  assert.ok(Math.abs(engine.currentTime - 100.0) < 1e-4, `Expected 100.0s media elapsed, got ${engine.currentTime}`)

  // Call scheduleGaplessTransition to schedule transition
  ;(engine as unknown as { scheduleGaplessTransition: () => void }).scheduleGaplessTransition()

  // Remaining media = 180 - 100 = 80s.
  // At 0.8x rate, remaining wall-clock time = 80 / 0.8 = 100s.
  // Context time at this moment is 100.0 (start) + 125.0 = 225.0.
  // Scheduled end time should be 225.0 + 100.0 = 325.0.
  const internals = engine as unknown as { scheduledEndTime: number; nextSourceNode: MockSource | null }
  assert.ok(
    Math.abs(internals.scheduledEndTime - 325.0) < 1e-4,
    `Expected scheduledEndTime 325.0, got ${internals.scheduledEndTime}`
  )

  // Verify next source node received active playback rate
  assert.ok(internals.nextSourceNode != null, 'nextSourceNode should be created and scheduled')
  assert.equal(internals.nextSourceNode.playbackRate.value, 0.8, 'nextSourceNode must receive active playback rate')

  // Now switch rate to 1.25x mid-track and verify gapless rescheduled end time
  engine.updateSlowedReverb({ enabled: true, speed: 1.25 })
  // Remaining media is still 80s at this instant.
  // At 1.25x rate, remaining wall-clock time = 80 / 1.25 = 64s.
  // Scheduled end time should now be 225.0 + 64.0 = 289.0.
  assert.ok(
    Math.abs(internals.scheduledEndTime - 289.0) < 1e-4,
    `Expected rescheduled scheduledEndTime 289.0 at 1.25x, got ${internals.scheduledEndTime}`
  )
})

test('Case 8: Rate switch while paused preserves media position', async () => {
  const { engine, advanceWallClock } = preparedRateEngine(1.0, false)

  await engine.play()
  advanceWallClock(20.0) // 20.0s media elapsed

  engine.pause()
  assert.ok(Math.abs(engine.currentTime - 20.0) < 1e-4)

  // Switch rate while paused
  engine.updateSlowedReverb({ enabled: true, speed: 0.75 })
  assert.ok(Math.abs(engine.currentTime - 20.0) < 1e-4, 'Media position must not move when rate changes while paused')

  // Resume and play for 8s wall clock
  await engine.play()
  advanceWallClock(8.0)
  assert.ok(Math.abs(engine.currentTime - 26.0) < 1e-4, `Expected 20.0 + (8 * 0.75) = 26.0s, got ${engine.currentTime}`)
})
