// Pure motion engine ported from Glide 1.3.3 (src/glide.rs). No DOM or Electron dependencies.

export const SHAPE_ARROW = 0
export const SHAPE_HAND = 1
export const SHAPE_TEXT = 2
export const SHAPE_DROP = 3
export const SHAPE_LOADER = 4
export const SHAPE_RESIZE_WE = 5
export const SHAPE_RESIZE_NS = 6
export const SHAPE_RESIZE_NWSE = 7
export const SHAPE_RESIZE_NESW = 8
export const SHAPE_TICK = 9
export const SHAPE_ZOOM_IN = 10
export const SHAPE_ZOOM_OUT = 11
export const SHAPE_MOVE = 12
export const SHAPE_NO = 13
export const SHAPE_CROSS = 14
export const SHAPE_HELP = 15
export const SHAPE_UP = 16
export const SHAPE_OPEN = 17
export const SHAPE_GRAB = 18
export const SHAPE_HOLD = 19
export const SHAPE_ALIAS = 20
export const SHAPE_CELL = 21
export const SHAPE_COLUMN = 22
export const SHAPE_ROW = 23
export const SHAPE_PAN = 24
export const SHAPE_PAN_NS = 25
export const SHAPE_PAN_WE = 26
export const SHAPE_PAN_TO = 27
export const SHAPES_COUNT = 35

export const MATERIAL_GLASS = 0
export const MATERIAL_METAL = 1
export const MATERIAL_INK = 2
export const MATERIAL_CLAY = 3
export const MATERIAL_CUSTOM = 4
export const MATERIAL_CONTRAST = 5

const TAU = Math.PI * 2

export class Spring {
  public x: number
  public v: number

  constructor(x = 0, v = 0) {
    this.x = x
    this.v = v
  }

  static at(x: number): Spring {
    return new Spring(x, 0)
  }

  step(to: number, toV: number, w: number, z: number, lead: number, h: number): void {
    this.v += (w * w * (to - this.x) + lead * z * w * toV - 2 * z * w * this.v) * h
    this.x += this.v * h
  }

  to(to: number, w: number, z: number, h: number): void {
    this.step(to, 0, w, z, 0, h)
  }

  still(to: number, close: number): boolean {
    return Math.abs(this.x - to) < close && Math.abs(this.v) < close * 20
  }
}

export function substeps(dt: number): [number, number] {
  const clamped = Math.max(0.001, Math.min(0.04, dt))
  const n = Math.ceil(clamped / 0.002)
  return [n, clamped / n]
}

export interface FeelParams {
  hz: number
  damping: number
  lead: number
  wobble: number
  stretch: number
  press: number
}

// Crisp, Smooth, Liquid: speed, damping, eagerness, wobble.
const FEELS: readonly [number, number, number, number][] = [
  [9.0, 1.0, 0.4, 0.8],
  [4.6, 0.78, 0.55, 0.42],
  [2.9, 0.52, 0.4, 0.13]
]

// Glass, Metal, Ink, Clay, Custom, High Contrast: speed, damping, stretch, click squash.
const WEIGHT: readonly [number, number, number, number][] = [
  [1.0, 1.0, 1.0, 0.84],
  [0.85, 1.2, 0.4, 0.93],
  [1.1, 0.92, 1.5, 0.78],
  [0.88, 1.15, 0.8, 0.62],
  [0.88, 1.15, 0.8, 0.62],
  [1.0, 1.0, 0.8, 0.86]
]

const STIFFEST = 300.0
const SHORTER = 0.35
const SNAP_SECS = 0.14
const DROPLET_SECS = 0.085

export function computeFeel(
  feelIdx: number,
  materialIdx: number,
  stretchEnabled: boolean,
  strength: number
): FeelParams {
  const [hz, damping, lead, wobble] = FEELS[Math.max(0, Math.min(FEELS.length - 1, feelIdx))]
  const [faster, damper, st, press] = WEIGHT[Math.max(0, Math.min(WEIGHT.length - 1, materialIdx))]
  const safeStrength = Math.max(0, strength)
  const more = Math.pow(safeStrength, 0.7)
  const effectiveHz = more === 0 ? Number.POSITIVE_INFINITY : (hz * faster) / more
  const stretch = stretchEnabled ? st * more : 0
  return {
    hz: effectiveHz,
    damping: damping * damper,
    lead,
    wobble: wobble * damper,
    stretch,
    press
  }
}

export interface GlideInput {
  x: number
  y: number
  clicked: boolean
  held: boolean
  shape: number
  scale: number
  calm: boolean
  exact: boolean
  size: number
  dark: boolean
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

export class GlideEngine {
  public x: Spring
  public y: Spring
  public stretch: [Spring, Spring]
  public lean: Spring
  public press: Spring
  public size: Spring
  public tone: Spring
  public blend: Spring[]
  public speed = 0

  private hist: Array<[number, number, number]>
  private histPos = 0
  private histLen = 0
  private clock = 0
  private targetX: number
  private targetY: number
  private targetVx = 0
  private targetVy = 0
  private targets: [number, number, number] = [1, 1, 0]
  private snap = 0
  private droplet = 0
  public shown = SHAPE_ARROW

  constructor(x: number, y: number) {
    this.x = Spring.at(x)
    this.y = Spring.at(y)
    this.stretch = [new Spring(), new Spring()]
    this.lean = new Spring()
    this.press = Spring.at(1)
    this.size = Spring.at(1)
    this.tone = new Spring()
    this.blend = Array.from({ length: SHAPES_COUNT }, (_, idx) => Spring.at(idx === SHAPE_ARROW ? 1 : 0))
    this.hist = Array.from({ length: 64 }, () => [0, x, y] as [number, number, number])
    this.targetX = x
    this.targetY = y
  }

  wear(shape: number): void {
    for (let i = 0; i < SHAPES_COUNT; i += 1) {
      this.blend[i].x = i === shape ? 1 : 0
      this.blend[i].v = 0
    }
    this.shown = shape
    this.droplet = 0
  }

  resetPosition(x: number, y: number): void {
    this.x.x = x
    this.x.v = 0
    this.y.x = y
    this.y.v = 0
    this.stretch[0].x = 0
    this.stretch[0].v = 0
    this.stretch[1].x = 0
    this.stretch[1].v = 0
    this.lean.x = 0
    this.lean.v = 0
    this.targetX = x
    this.targetY = y
    this.targetVx = 0
    this.targetVy = 0
    this.speed = 0
    this.histLen = 0
    this.histPos = 0
    this.clock = 0
  }

  step(input: GlideInput, feel: FeelParams, rawDt: number): void {
    const fresh = rawDt >= 0.0001 && rawDt < 0.25
    const dt = clamp(rawDt, 0.001, 0.04)
    if (!fresh) {
      this.histLen = 0
      this.clock = 0
    }
    this.clock += dt
    this.hist[this.histPos] = [this.clock, input.x, input.y]
    this.histPos = (this.histPos + 1) % 64
    this.histLen = Math.min(64, this.histLen + 1)

    let vx = 0
    let vy = 0
    if (this.histLen > 1) {
      const at = (back: number): [number, number, number] =>
        this.hist[(this.histPos + 63 - back) % 64]

      let run = 1
      while (run < this.histLen) {
        const sample = at(run)
        if (sample[1] !== input.x || sample[2] !== input.y) break
        run += 1
      }
      if (this.clock - at(run - 1)[0] > 0.08) {
        this.histLen = run
      }

      let sel = at(this.histLen - 1)
      let prev = 0
      for (let back = 1; back < this.histLen; back += 1) {
        sel = at(back)
        const disp = Math.hypot(input.x - sel[1], input.y - sel[2])
        if (disp >= 4 * input.scale) {
          if (back > 1 && prev < 4 * input.scale && disp > 256 * input.scale) {
            this.histLen = back
            sel = at(0)
            break
          }
          if (this.clock - sel[0] >= 0.04) {
            break
          }
        }
        prev = disp
      }

      const span = this.clock - sel[0]
      if (span > 0 && Math.hypot(input.x - sel[1], input.y - sel[2]) < 6000) {
        vx = clamp((input.x - sel[1]) / span, -30000, 30000)
        vy = clamp((input.y - sel[2]) / span, -30000, 30000)
      }
    }

    this.targetVx = vx
    this.targetVy = vy
    this.targetX = input.x
    this.targetY = input.y
    this.speed = Math.hypot(vx, vy) / Math.max(0.01, input.scale)
    this.targets = [input.held ? feel.press : 1, input.size, input.dark ? 1 : 0]

    this.snap = input.clicked ? SNAP_SECS : this.snap - dt
    if (input.shape !== this.shown) {
      const grip =
        (this.shown === SHAPE_HAND && input.shape === SHAPE_HOLD) ||
        (this.shown === SHAPE_HOLD && input.shape === SHAPE_HAND)
      const swing = Math.min(this.shown, input.shape) >= SHAPE_PAN
      this.shown = input.shape
      this.droplet = input.calm || grip || swing ? 0 : DROPLET_SECS
    }
    this.droplet -= dt
    const shape = this.droplet > 0 ? SHAPE_DROP : this.shown

    let w: number
    let z: number
    let lead: number
    if (this.snap > 0) {
      w = 165
      z = 1
      lead = 1
    } else {
      const tight = 1 + 0.7 * (1 - Math.min(1, this.speed / 700))
      const quick = 1 - SHORTER * Math.max(0, 1 - dt * 60)
      w = Number.isFinite(feel.hz) ? Math.min(STIFFEST, (TAU * feel.hz * tight) / quick) : Number.POSITIVE_INFINITY
      z = feel.damping
      lead = feel.lead
    }

    const v = Math.hypot(this.x.v, this.y.v) / Math.max(0.01, input.scale)
    const moves = !input.calm && shape !== SHAPE_LOADER && shape !== SHAPE_TICK
    const amount = moves ? Math.min(0.34, v / 5000) * feel.stretch : 0
    const axis = 2 * Math.atan2(this.y.v, this.x.v)
    const rawLean = clamp((this.x.v / Math.max(0.01, input.scale)) / 85, -18, 18) * Math.min(1, feel.stretch)
    const leanTarget = moves && (shape < SHAPE_TEXT || shape === SHAPE_HOLD || shape === SHAPE_ALIAS) ? rawLean : 0

    const [n, h] = substeps(dt)
    for (let i = 0; i < n; i += 1) {
      if (input.calm || !Number.isFinite(feel.hz)) {
        this.x.x = input.x
        this.x.v = 0
        this.y.x = input.y
        this.y.v = 0
      } else if (input.exact) {
        this.x.x = input.x
        this.x.v = this.targetVx
        this.y.x = input.y
        this.y.v = this.targetVy
      } else {
        this.x.step(input.x, this.targetVx, w, z, lead, h)
        this.y.step(input.y, this.targetVy, w, z, lead, h)
      }

      if (input.calm) {
        this.size.x = input.size
        this.size.v = 0
      } else {
        this.size.to(input.size, 17, 0.62, h)
      }

      this.stretch[0].to(amount * Math.cos(axis), 27, feel.wobble, h)
      this.stretch[1].to(amount * Math.sin(axis), 27, feel.wobble, h)
      this.lean.to(leanTarget, 20, 0.6, h)
      this.press.to(this.targets[0], 38, 0.45, h)
      this.tone.to(this.targets[2], 16, 1.0, h)
      for (let s = 0; s < SHAPES_COUNT; s += 1) {
        this.blend[s].to(s === shape ? 1 : 0, 40, 0.86, h)
      }
    }
  }

  scrolled(feel: FeelParams): void {
    this.stretch[0].v = Math.max(-5, this.stretch[0].v - 2.6 * feel.stretch)
  }

  atRest(): boolean {
    if (
      this.shown === SHAPE_LOADER ||
      this.droplet > 0 ||
      this.snap > 0 ||
      !this.x.still(this.targetX, 0.05) ||
      !this.y.still(this.targetY, 0.05) ||
      !this.stretch[0].still(0, 0.002) ||
      !this.stretch[1].still(0, 0.002) ||
      !this.lean.still(0, 0.1) ||
      !this.press.still(this.targets[0], 0.003) ||
      !this.size.still(this.targets[1], 0.002) ||
      !this.tone.still(this.targets[2], 0.01)
    ) {
      return false
    }
    for (let i = 0; i < SHAPES_COUNT; i += 1) {
      if (!this.blend[i].still(i === this.shown ? 1 : 0, 0.004)) {
        return false
      }
    }
    return true
  }
}

export function breath(stillSecs: number): number {
  const each = 4.0
  const t = stillSecs - 2.0
  if (t >= 0 && t < each * 15) {
    return 0.02 * (1 - Math.cos((t / each) * TAU))
  }
  return 0
}

export function dotStrength(behind: number): number {
  return clamp((behind - 3) / 7, 0, 1)
}

export class ShakeDetector {
  private x = 0
  private way = 0
  private turns: number[] = []
  private until = 0

  step(x: number, speed: number, held: boolean, now: number): boolean {
    const d = x - this.x
    if (Math.abs(d) > 6) {
      const sign = Math.sign(d)
      if (speed > 900 && sign !== this.way) {
        this.way = sign
        this.turns.push(now)
      }
      this.x = x
    }
    this.turns = this.turns.filter((t) => now - t < 0.6)
    if (this.turns.length > 5) {
      this.until = now + 0.7
    }
    if (held) {
      this.turns = []
      this.until = now
    }
    return now < this.until
  }
}
