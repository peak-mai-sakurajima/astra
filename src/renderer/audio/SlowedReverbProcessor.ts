// Slowed and Reverb audio DSP processor ported from slowed-and-reverb-main
// Implements resampling/speed drop, stereo impulse convolution reverb,
// feedback delay echo, tanh wave shaper saturation, mid/side stereo widener,
// 3-band tone equalizer, and dynamics limiter.

export interface SlowedReverbSettings {
  enabled: boolean
  speed: number // 0.5 to 2.0
  reverb: number // 0 to 100
  echo: number // 0 to 100
  pan: number // -100 to 100
  width: number // 0 to 200
  keepPitch: boolean
  saturation: number // 0 to 100
  eqLow: number // -12 to 12 dB
  eqMid: number // -12 to 12 dB
  eqHigh: number // -12 to 12 dB
}

export const DEFAULT_SLOWED_REVERB_SETTINGS: SlowedReverbSettings = {
  enabled: false,
  speed: 1.0,
  reverb: 0,
  echo: 0,
  pan: 0,
  width: 100,
  keepPitch: false,
  saturation: 0,
  eqLow: 0,
  eqMid: 0,
  eqHigh: 0,
}

export interface SlowedReverbPreset {
  id: string
  name: string
  settings: Partial<SlowedReverbSettings>
}

export const SLOWED_REVERB_PRESETS: SlowedReverbPreset[] = [
  {
    id: 'slowed',
    name: 'Slowed + Reverb',
    settings: {
      speed: 0.8,
      reverb: 40,
      echo: 15,
      width: 120,
      keepPitch: false,
      saturation: 5,
      eqLow: 2,
    },
  },
  {
    id: 'nightcore',
    name: 'Nightcore',
    settings: {
      speed: 1.25,
      reverb: 10,
      echo: 0,
      width: 100,
      keepPitch: false,
      saturation: 0,
      eqLow: 0,
    },
  },
  {
    id: 'spedup',
    name: 'Sped Up',
    settings: {
      speed: 1.35,
      reverb: 15,
      echo: 5,
      width: 110,
      keepPitch: false,
      saturation: 2,
      eqLow: 0,
    },
  },
  {
    id: 'dreamy',
    name: 'Dreamy Reverb',
    settings: {
      speed: 0.88,
      reverb: 65,
      echo: 30,
      width: 140,
      keepPitch: false,
      saturation: 10,
      eqLow: 1,
      eqHigh: 2,
    },
  },
  {
    id: 'deep',
    name: 'Deep & Slowed',
    settings: {
      speed: 0.75,
      reverb: 50,
      echo: 20,
      width: 125,
      keepPitch: false,
      saturation: 20,
      eqLow: 4,
      eqMid: -1,
      eqHigh: -2,
    },
  },
]

const EQ_LOW_FREQ = 200
const EQ_MID_FREQ = 1000
const EQ_HIGH_FREQ = 4000
const REVERB_DURATION = 2.0
const REVERB_DECAY = 2.5
const REVERB_WET_SCALE = 0.7
const REVERB_DRY_DUCK = 0.3
const ECHO_DELAY_SECONDS = 0.35
const ECHO_FEEDBACK = 0.35
const ECHO_WET_SCALE = 0.5
const SATURATION_DRIVE = 4
const SATURATION_WET_SCALE = 0.6

function createImpulseResponse(context: AudioContext, duration: number, decay: number): AudioBuffer {
  const length = Math.floor(context.sampleRate * duration)
  const impulse = context.createBuffer(2, length, context.sampleRate)

  for (let channel = 0; channel < impulse.numberOfChannels; channel++) {
    const samples = impulse.getChannelData(channel)
    for (let i = 0; i < length; i++) {
      samples[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, decay)
    }
  }

  return impulse
}

function createSaturationCurve(drive: number, sampleCount = 1024): Float32Array<ArrayBuffer> {
  const buffer = new ArrayBuffer(sampleCount * 4)
  const curve = new Float32Array(buffer)
  const normalize = Math.tanh(drive)

  for (let i = 0; i < sampleCount; i++) {
    const x = (i * 2) / (sampleCount - 1) - 1
    curve[i] = Math.tanh(drive * x) / normalize
  }

  return curve
}

export class SlowedReverbProcessor {
  readonly inputNode: GainNode
  readonly outputNode: GainNode

  private readonly context: AudioContext
  private readonly bypassGain: GainNode
  private readonly processedGain: GainNode
  private readonly eqLow: BiquadFilterNode
  private readonly eqMid: BiquadFilterNode
  private readonly eqHigh: BiquadFilterNode
  private readonly dryGain: GainNode
  private readonly wetGain: GainNode
  private readonly echoGain: GainNode
  private readonly saturationGain: GainNode
  private readonly widthGain: GainNode
  private readonly panNode: StereoPannerNode
  private readonly limiterNode: DynamicsCompressorNode
  private readonly convolver: ConvolverNode

  private currentSettings: SlowedReverbSettings = { ...DEFAULT_SLOWED_REVERB_SETTINGS }

  constructor(context: AudioContext) {
    this.context = context

    this.inputNode = context.createGain()
    this.inputNode.channelCount = 2
    this.inputNode.channelCountMode = 'explicit'
    this.inputNode.channelInterpretation = 'speakers'

    this.outputNode = context.createGain()
    this.outputNode.channelCount = 2
    this.outputNode.channelCountMode = 'explicit'
    this.outputNode.channelInterpretation = 'speakers'

    this.bypassGain = context.createGain()
    this.processedGain = context.createGain()
    this.bypassGain.gain.value = 1.0
    this.processedGain.gain.value = 0.0

    // Bypass path
    this.inputNode.connect(this.bypassGain)
    this.bypassGain.connect(this.outputNode)

    // Processed path
    this.eqLow = context.createBiquadFilter()
    this.eqLow.type = 'lowshelf'
    this.eqLow.frequency.value = EQ_LOW_FREQ
    this.eqLow.gain.value = 0

    this.eqMid = context.createBiquadFilter()
    this.eqMid.type = 'peaking'
    this.eqMid.frequency.value = EQ_MID_FREQ
    this.eqMid.Q.value = 1.0
    this.eqMid.gain.value = 0

    this.eqHigh = context.createBiquadFilter()
    this.eqHigh.type = 'highshelf'
    this.eqHigh.frequency.value = EQ_HIGH_FREQ
    this.eqHigh.gain.value = 0

    this.convolver = context.createConvolver()
    this.convolver.buffer = createImpulseResponse(context, REVERB_DURATION, REVERB_DECAY)

    const delay = context.createDelay(1.0)
    delay.delayTime.value = ECHO_DELAY_SECONDS
    const delayFeedback = context.createGain()
    delayFeedback.gain.value = ECHO_FEEDBACK
    delay.connect(delayFeedback).connect(delay)

    const saturator = context.createWaveShaper()
    saturator.curve = createSaturationCurve(SATURATION_DRIVE)
    saturator.oversample = '4x'

    this.limiterNode = context.createDynamicsCompressor()
    this.limiterNode.threshold.value = -3
    this.limiterNode.knee.value = 3
    this.limiterNode.ratio.value = 20
    this.limiterNode.attack.value = 0.003
    this.limiterNode.release.value = 0.25

    this.panNode = context.createStereoPanner()
    this.panNode.pan.value = 0

    this.dryGain = context.createGain()
    this.wetGain = context.createGain()
    this.echoGain = context.createGain()
    this.saturationGain = context.createGain()
    this.widthGain = context.createGain()
    const mixed = context.createGain()

    // Connect filter chain
    this.inputNode.connect(this.eqLow)
    this.eqLow.connect(this.eqMid)
    this.eqMid.connect(this.eqHigh)

    // Dry
    this.eqHigh.connect(this.dryGain).connect(mixed)

    // Reverb wet
    this.eqHigh.connect(this.convolver).connect(this.wetGain).connect(mixed)

    // Echo wet
    this.eqHigh.connect(delay)
    delay.connect(this.echoGain).connect(mixed)

    // Saturation
    this.eqHigh.connect(saturator).connect(this.saturationGain).connect(mixed)

    // Stereo width mid/side matrix
    const splitter = context.createChannelSplitter(2)
    const merger = context.createChannelMerger(2)
    const mid = context.createGain()
    const side = context.createGain()
    const sideInverted = context.createGain()
    sideInverted.gain.value = -1
    const left = context.createGain()
    const right = context.createGain()

    const halfGain1 = context.createGain()
    halfGain1.gain.value = 0.5
    const halfGain2 = context.createGain()
    halfGain2.gain.value = 0.5
    const halfGain3 = context.createGain()
    halfGain3.gain.value = 0.5
    const negHalfGain = context.createGain()
    negHalfGain.gain.value = -0.5

    mixed.connect(splitter)
    splitter.connect(halfGain1, 0).connect(mid)
    splitter.connect(halfGain2, 1).connect(mid)
    splitter.connect(halfGain3, 0).connect(side)
    splitter.connect(negHalfGain, 1).connect(side)

    side.connect(this.widthGain)

    mid.connect(left)
    this.widthGain.connect(left)

    mid.connect(right)
    this.widthGain.connect(sideInverted).connect(right)

    left.connect(merger, 0, 0)
    right.connect(merger, 0, 1)

    // Connect to pan, limiter, and processed gain
    merger.connect(this.panNode)
    this.panNode.connect(this.limiterNode)
    this.limiterNode.connect(this.processedGain)
    this.processedGain.connect(this.outputNode)
  }

  updateSettings(settings: Partial<SlowedReverbSettings>): void {
    const prevEnabled = this.currentSettings.enabled
    this.currentSettings = { ...this.currentSettings, ...settings }
    const s = this.currentSettings
    const t = this.context.currentTime

    // Only ramp bypass / processed gain if enabled status changed
    if (prevEnabled !== s.enabled) {
      const rampTime = t + 0.03
      const targetBypass = s.enabled ? 0.0 : 1.0
      const targetProcessed = s.enabled ? 1.0 : 0.0

      try {
        this.bypassGain.gain.cancelScheduledValues(t)
        this.processedGain.gain.cancelScheduledValues(t)
        this.bypassGain.gain.setValueAtTime(this.bypassGain.gain.value, t)
        this.processedGain.gain.setValueAtTime(this.processedGain.gain.value, t)
        this.bypassGain.gain.linearRampToValueAtTime(targetBypass, rampTime)
        this.processedGain.gain.linearRampToValueAtTime(targetProcessed, rampTime)
      } catch {
        this.bypassGain.gain.value = targetBypass
        this.processedGain.gain.value = targetProcessed
      }
    }

    try {
      this.eqLow.gain.setValueAtTime(s.eqLow, t)
      this.eqMid.gain.setValueAtTime(s.eqMid, t)
      this.eqHigh.gain.setValueAtTime(s.eqHigh, t)
    } catch {
      this.eqLow.gain.value = s.eqLow
      this.eqMid.gain.value = s.eqMid
      this.eqHigh.gain.value = s.eqHigh
    }

    const revMix = Math.max(0, Math.min(100, s.reverb)) / 100
    const wetVal = revMix * REVERB_WET_SCALE
    const dryVal = 1.0 - revMix * REVERB_DRY_DUCK
    try {
      this.wetGain.gain.setValueAtTime(wetVal, t)
      this.dryGain.gain.setValueAtTime(dryVal, t)
    } catch {
      this.wetGain.gain.value = wetVal
      this.dryGain.gain.value = dryVal
    }

    const echoMix = Math.max(0, Math.min(100, s.echo)) / 100
    const echoVal = echoMix * ECHO_WET_SCALE
    try {
      this.echoGain.gain.setValueAtTime(echoVal, t)
    } catch {
      this.echoGain.gain.value = echoVal
    }

    const satMix = Math.max(0, Math.min(100, s.saturation)) / 100
    const satVal = satMix * SATURATION_WET_SCALE
    try {
      this.saturationGain.gain.setValueAtTime(satVal, t)
    } catch {
      this.saturationGain.gain.value = satVal
    }

    const widthVal = Math.max(0, Math.min(200, s.width)) / 100
    try {
      this.widthGain.gain.setValueAtTime(widthVal, t)
    } catch {
      this.widthGain.gain.value = widthVal
    }

    const panVal = Math.max(-100, Math.min(100, s.pan)) / 100
    try {
      this.panNode.pan.setValueAtTime(panVal, t)
    } catch {
      this.panNode.pan.value = panVal
    }
  }

  applyPlaybackRate(source: AudioBufferSourceNode | null): void {
    if (!source || !this.context) return
    const rate = this.currentSettings.enabled && Number.isFinite(this.currentSettings.speed) && this.currentSettings.speed > 0
      ? this.currentSettings.speed
      : 1.0
    try {
      source.playbackRate.cancelScheduledValues(this.context.currentTime)
      source.playbackRate.setValueAtTime(rate, this.context.currentTime)
    } catch {
      try {
        source.playbackRate.value = rate
      } catch {
        // Ignore audio parameter errors
      }
    }
  }

  getSettings(): SlowedReverbSettings {
    return { ...this.currentSettings }
  }

  destroy(): void {
    try { this.inputNode.disconnect() } catch { /* ignore */ }
    try { this.outputNode.disconnect() } catch { /* ignore */ }
    try { this.bypassGain.disconnect() } catch { /* ignore */ }
    try { this.processedGain.disconnect() } catch { /* ignore */ }
  }
}
