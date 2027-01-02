// Badges, drag trail, scroll bead, falling drops, click effects, and real-position dot
// ported from Glide 1.3.3 (src/fx.rs).

import {
  MATERIAL_CLAY,
  MATERIAL_CONTRAST,
  MATERIAL_CUSTOM,
  MATERIAL_GLASS,
  MATERIAL_INK,
  MATERIAL_METAL,
  Spring,
  substeps
} from './engine.ts'
import { computeShades, cssRgba, mixColor, rgba, type RgbaColor } from './shapes.ts'

const TAU = Math.PI * 2
const RIPPLE_SECS = 0.56
const TRAIL_SECS = 0.3
const FALL_SECS = 0.6
const FAR_PX = 380

interface Skin {
  accent: RgbaColor
  badge: RgbaColor[]
  text: RgbaColor
  orb: [RgbaColor, RgbaColor]
  liquid: [RgbaColor, RgbaColor]
  rim: RgbaColor
  shine: number
}

function hexColor(c: number, a = 1): RgbaColor {
  return rgba((c >> 16) & 255, (c >> 8) & 255, c & 255, a)
}

function getSkin(material: number, tint: number, t: number): Skin {
  const dark = t > 0.5
  const pick = (a: number, b: number): RgbaColor => hexColor(dark ? a : b, 1)
  switch (material) {
    case MATERIAL_METAL:
      return {
        accent: pick(0xdee6eb, 0x4b5661),
        badge: [hexColor(0xffffff), hexColor(0xe6ebef), hexColor(0xc3ccd4), hexColor(0xeef2f5)],
        text: hexColor(0x151b20),
        orb: [hexColor(0xf7f9fa), hexColor(0xd3dade)],
        liquid: [hexColor(0xa9b4bd), hexColor(0x7b8792)],
        rim: hexColor(0x7c8895),
        shine: 0.95
      }
    case MATERIAL_INK:
      return {
        accent: pick(0xffffff, 0x35091f),
        badge: dark ? [hexColor(0xffffff), hexColor(0xffeee9)] : [hexColor(0x46102a), hexColor(0x2a0617)],
        text: pick(0x35091f, 0xfff3ee),
        orb: [hexColor(0xfffaf8), hexColor(0xfff0eb)],
        liquid: [hexColor(0x4f1130), hexColor(0x2a0617)],
        rim: pick(0xffffff, 0x35091f),
        shine: 0
      }
    case MATERIAL_CLAY:
      return {
        accent: pick(0xfab298, 0xbe584c),
        badge: [hexColor(0xffe6d6), hexColor(0xf9bfa6)],
        text: hexColor(0x3d0c07),
        orb: [hexColor(0xffeade), hexColor(0xffd8c4)],
        liquid: [hexColor(0xf5a088), hexColor(0xe07f6e)],
        rim: hexColor(0xe9957f),
        shine: 0.3
      }
    case MATERIAL_CUSTOM: {
      const s = computeShades(tint)
      const black = hexColor(0x000000)
      const white = hexColor(0xffffff)
      const pale = (k: number): RgbaColor => mixColor(s.body, white, k)
      return {
        accent: dark && s.deep ? s.light : dark ? s.body : s.shade,
        badge: [pale(0.8), pale(0.6)],
        text: mixColor(s.body, black, 0.8),
        orb: [pale(0.85), pale(0.72)],
        liquid: [pale(0.2), s.shade],
        rim: s.shade,
        shine: 0.3
      }
    }
    case MATERIAL_CONTRAST:
      return {
        accent: pick(0xffffff, 0x000000),
        badge: [pick(0xffffff, 0x000000)],
        text: pick(0x000000, 0xffffff),
        orb: [hexColor(0xffffff), hexColor(0xffffff)],
        liquid: [hexColor(0xb8b8b8), hexColor(0xb8b8b8)],
        rim: hexColor(0x000000),
        shine: 0
      }
    default:
      return {
        accent: pick(0xffffff, 0x1e1e24),
        badge: [hexColor(0xffffff, 0.86), hexColor(0xf4f8f9, 0.74)],
        text: hexColor(0x1a1418),
        orb: [hexColor(0xffffff, 0.5), hexColor(0xf4f8f9, 0.36)],
        liquid: [hexColor(0x8be6ea, 0.92), hexColor(0x3fb9c6, 0.92)],
        rim: dark ? hexColor(0xffffff, 0.95) : hexColor(0x16161a, 0.45),
        shine: 0.85
      }
  }
}

export interface FxScene {
  material: number
  tint: number
  tone: number
  u: number
  c: number
}

interface TrailPoint {
  x: number
  y: number
  t: number
}

interface Ripple {
  x: number
  y: number
  t: number
  turn: number
}

interface Drop {
  fromX: number
  fromY: number
  vx: number
  vy: number
  t: number
  r: number
  u: number
}

function drawDisc(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string): void {
  if (r <= 0.05) return
  ctx.beginPath()
  ctx.arc(x, y, r, 0, TAU)
  ctx.fillStyle = color
  ctx.fill()
}

function drawRing(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, width: number, color: string): void {
  if (r <= 0.1 || width <= 0.05) return
  ctx.beginPath()
  ctx.arc(x, y, r, 0, TAU)
  ctx.strokeStyle = color
  ctx.lineWidth = width
  ctx.stroke()
}

export function drawRealPositionDot(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, alpha = 1): void {
  if (r <= 0.1 || alpha <= 0.01) return
  drawDisc(ctx, x, y, r, `rgba(0, 0, 0, ${(0.85 * alpha).toFixed(4)})`)
  drawDisc(ctx, x, y, r * 0.66, `rgba(255, 255, 255, ${alpha.toFixed(4)})`)
}

function drawPourNeck(
  ctx: CanvasRenderingContext2D,
  ax: number,
  ay: number,
  ar: number,
  bx: number,
  by: number,
  br: number,
  neck: number,
  color: string,
  u: number
): void {
  if (neck < 0.3 * u) return
  const dx = bx - ax
  const dy = by - ay
  const m = Math.max(0.01, Math.hypot(dx, dy))
  const nx = -dy / m
  const ny = dx / m
  const mx = (ax + bx) / 2
  const my = (ay + by) / 2
  const ra = Math.max(0, ar)
  const w = Math.max(0, 2 * neck - (ra + br) / 2)

  ctx.beginPath()
  ctx.moveTo(ax + nx * ra, ay + ny * ra)
  ctx.quadraticCurveTo(mx + nx * w, my + ny * w, bx + nx * br, by + ny * br)
  ctx.lineTo(bx - nx * br, by - ny * br)
  ctx.quadraticCurveTo(mx - nx * w, my - ny * w, ax - nx * ra, ay - ny * ra)
  ctx.closePath()
  ctx.fillStyle = color
  ctx.fill()
  drawDisc(ctx, ax, ay, ra, color)
}

function drawPill(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  colors: RgbaColor[],
  rim: RgbaColor,
  rimWidth: number,
  u: number
): void {
  const r = Math.min(h / 2, w / 2)
  ctx.save()
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, r)
  ctx.shadowColor = 'rgba(0, 0, 0, 0.16)'
  ctx.shadowBlur = 10 * u
  ctx.shadowOffsetY = 3 * u
  const grad = ctx.createLinearGradient(x, y, x, y + h)
  const last = Math.max(1, colors.length - 1)
  for (let i = 0; i < colors.length; i += 1) {
    grad.addColorStop(i / last, cssRgba(colors[i]))
  }
  ctx.fillStyle = grad
  ctx.fill()
  ctx.shadowColor = 'transparent'
  if (rimWidth > 0) {
    ctx.strokeStyle = cssRgba(rim)
    ctx.lineWidth = rimWidth * u
    ctx.stroke()
  }
  ctx.restore()
}

export class GlideEffects {
  private trail: TrailPoint[] = []
  private ripples: Ripple[] = []
  private drops: Drop[] = []
  private shedCount = 0
  private lastShedX = 0
  private lastShedY = 0
  private homeX = 0
  private homeY = 0

  private scrollX = 0
  private scrollY = 0
  private scrollShow = new Spring()
  private scrollBead = new Spring()
  private scrollPull = 0
  private scrollHold = 0

  click(x: number, y: number, now: number): void {
    this.ripples.push({ x, y, t: now, turn: (now * 7.3) % 6 })
  }

  drag(x: number, y: number, now: number): void {
    this.trail.push({ x, y, t: now })
  }

  shed(atX: number, atY: number, vx: number, vy: number, c: number, u: number, now: number): void {
    this.homeX = atX
    this.homeY = atY
    const speed = Math.hypot(vx, vy) / Math.max(0.01, u)
    const gap = Math.max(20, speed * 0.016) * u
    if (speed < 220 || Math.hypot(atX - this.lastShedX, atY - this.lastShedY) < gap) {
      return
    }
    const side = (this.shedCount * 0.618) % 1
    const big = (this.shedCount * 0.382) % 1
    const away = (side - 0.5) * 190 * u
    const keep = Math.min(0.14, 120 / speed)
    const along = 1 / speed / Math.max(0.01, u)
    this.drops.push({
      fromX: atX,
      fromY: atY,
      vx: vx * keep - vy * along * away,
      vy: vy * keep + vx * along * away - 40 * u,
      t: now,
      r: (3 + 4.6 * big * big) * c,
      u
    })
    this.shedCount = (this.shedCount + 1) >>> 0
    this.lastShedX = atX
    this.lastShedY = atY
  }

  scroll(wheelDelta: number): void {
    this.scrollPull = Math.max(-1, Math.min(1, this.scrollPull - (wheelDelta / 120) * 0.7))
    this.scrollHold = 0.5
  }

  private dropAt(drop: Drop, now: number): [number, number, number, number, number] {
    const t = Math.max(0, Math.min(FALL_SECS, now - drop.t))
    const pull = 420 * drop.u
    const x = drop.fromX + drop.vx * t
    const y = drop.fromY + drop.vy * t + (pull * t * t) / 2
    const near = 1 - Math.hypot(x - this.homeX, y - this.homeY) / (FAR_PX * drop.u)
    const left = (1 - Math.pow(t / FALL_SECS, 3)) * Math.max(0, Math.min(1, near * 3))
    return [x, y, drop.vx, drop.vy + pull * t, drop.r * left]
  }

  step(now: number, dt: number, besideX: number, besideY: number): void {
    this.trail = this.trail.filter((p) => now - p.t < TRAIL_SECS)
    this.ripples = this.ripples.filter((r) => now - r.t < RIPPLE_SECS)
    this.drops = this.drops.filter((d) => now - d.t < FALL_SECS && this.dropAt(d, now)[4] > 0)

    this.scrollX = besideX
    this.scrollY = besideY
    this.scrollHold -= dt
    this.scrollPull *= Math.exp(-dt * 5)
    const [n, h] = substeps(dt)
    for (let i = 0; i < n; i += 1) {
      this.scrollShow.to(this.scrollHold > 0 ? 1 : 0, 17, 0.7, h)
      this.scrollBead.to(this.scrollPull, 24, 0.5, h)
    }
  }

  clear(): void {
    this.trail = []
    this.ripples = []
    this.drops = []
    this.scrollHold = 0
    this.scrollPull = 0
    this.scrollShow = new Spring()
    this.scrollBead = new Spring()
  }

  active(): boolean {
    return (
      this.trail.length > 2 ||
      this.ripples.length > 0 ||
      this.drops.length > 0 ||
      this.scrollHold > 0 ||
      this.scrollShow.x > 0.02
    )
  }

  getDirtyBounds(now: number, u = 1): [number, number, number, number] | null {
    let minX = Number.POSITIVE_INFINITY
    let minY = Number.POSITIVE_INFINITY
    let maxX = Number.NEGATIVE_INFINITY
    let maxY = Number.NEGATIVE_INFINITY

    const include = (x0: number, y0: number, x1: number, y1: number): void => {
      if (x0 < minX) minX = x0
      if (y0 < minY) minY = y0
      if (x1 > maxX) maxX = x1
      if (y1 > maxY) maxY = y1
    }

    if (this.trail.length > 0) {
      for (const p of this.trail) {
        include(p.x - 8 * u, p.y - 8 * u, p.x + 8 * u, p.y + 8 * u)
      }
    }
    for (const r of this.ripples) {
      const pad = 48 * u
      include(r.x - pad, r.y - pad, r.x + pad, r.y + pad)
    }
    for (const d of this.drops) {
      const [x, y, , , rad] = this.dropAt(d, now)
      if (rad <= 0.2) continue
      const pad = rad * 2.8 + 10 * u
      include(x - pad, y - pad, x + pad, y + pad)
    }
    const show = Math.max(0, Math.min(1.15, this.scrollShow.x))
    if (show >= 0.05) {
      // Include fixed shadow blur (10u) + offsetY (3u) margin even when show is small.
      const rx = (12 * show + 16) * u
      const ry = (22 * show + 18) * u
      include(this.scrollX - rx, this.scrollY - ry, this.scrollX + rx, this.scrollY + ry)
    }

    return minX <= maxX ? [minX, minY, maxX, maxY] : null
  }

  draw(ctx: CanvasRenderingContext2D, s: FxScene, now: number): void {
    const k = getSkin(s.material, s.tint, s.tone)
    const u = s.u

    // Drag trail ribbon
    const n = this.trail.length
    if (n > 2) {
      const left: Array<[number, number]> = []
      const right: Array<[number, number]> = []
      for (let i = 0; i < n; i += 1) {
        const p = this.trail[i]
        const a = this.trail[Math.max(0, i - 1)]
        const b = this.trail[Math.min(n - 1, i + 1)]
        const dx = b.x - a.x
        const dy = b.y - a.y
        const m = Math.max(0.01, Math.hypot(dx, dy))
        const h = 3.2 * u * (1 - (now - p.t) / TRAIL_SECS) * (i / n)
        left.push([p.x - (dy / m) * h, p.y + (dx / m) * h])
        right.push([p.x + (dy / m) * h, p.y - (dx / m) * h])
      }
      ctx.beginPath()
      ctx.moveTo(left[0][0], left[0][1])
      for (let i = 1; i < left.length; i += 1) ctx.lineTo(left[i][0], left[i][1])
      for (let i = right.length - 1; i >= 0; i -= 1) ctx.lineTo(right[i][0], right[i][1])
      ctx.closePath()
      ctx.fillStyle = cssRgba(k.accent, s.material === MATERIAL_INK ? 0.95 : 0.7)
      ctx.fill()
    }

    // Falling drops
    for (const d of this.drops) {
      const [x, y, vx, vy, r] = this.dropAt(d, now)
      if (r <= 0.3) continue
      const speed = Math.max(0.01, Math.hypot(vx / d.u, vy / d.u))
      const cos = vx / d.u / speed
      const sin = vy / d.u / speed
      const long = 1 + Math.min(0.7, speed / 420)
      const sharp = Math.min(0.9, speed / 240)
      ctx.beginPath()
      for (let i = 0; i < 28; i += 1) {
        const a = (TAU * i) / 28
        const px = -Math.cos(a) * r * (Math.cos(a) > 0 ? long : 1)
        const py = Math.sin(a) * Math.pow(Math.max(0, Math.sin(a / 2)), sharp) * r
        const ex = x + px * cos - py * sin
        const ey = y + px * sin + py * cos
        if (i === 0) ctx.moveTo(ex, ey)
        else ctx.lineTo(ex, ey)
      }
      ctx.closePath()
      const grad = ctx.createLinearGradient(x, y - r, x, y + r)
      if (s.material === MATERIAL_GLASS) {
        grad.addColorStop(0, 'rgba(255, 255, 255, 0.56)')
        grad.addColorStop(1, 'rgba(255, 255, 255, 0.24)')
        ctx.fillStyle = grad
        ctx.fill()
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)'
        ctx.lineWidth = 0.85 * u
        ctx.stroke()
      } else {
        const top = s.material === MATERIAL_METAL ? k.badge[0] : s.material === MATERIAL_CUSTOM ? k.liquid[0] : s.material === MATERIAL_CONTRAST ? k.badge[0] : s.material === MATERIAL_INK ? k.accent : k.liquid[0]
        const bot = s.material === MATERIAL_METAL ? k.badge[2] : s.material === MATERIAL_CUSTOM ? computeShades(s.tint).body : s.material === MATERIAL_CONTRAST ? k.badge[0] : s.material === MATERIAL_INK ? k.accent : k.liquid[1]
        const rim = s.material === MATERIAL_METAL ? k.rim : s.material === MATERIAL_CUSTOM ? computeShades(s.tint).line : s.material === MATERIAL_CONTRAST ? k.text : s.material === MATERIAL_INK ? k.badge[1] : hexColor(0xa8453f)
        grad.addColorStop(0, cssRgba(top))
        grad.addColorStop(1, cssRgba(bot))
        ctx.fillStyle = grad
        ctx.fill()
        ctx.strokeStyle = cssRgba(rim)
        ctx.lineWidth = (s.material === MATERIAL_CONTRAST ? 1.6 : 0.9) * u
        ctx.stroke()
      }
      if (k.shine > 0) {
        drawDisc(ctx, x - 0.28 * r, y - 0.3 * r, 0.24 * r, `rgba(255, 255, 255, ${0.4 + 0.5 * k.shine})`)
      }
    }

    // Scroll bead tube
    const show = Math.max(0, Math.min(1.15, this.scrollShow.x))
    if (show >= 0.05) {
      const r = 5.5 * u * show
      const tall = 30 * u * show
      const rimWidth = [0.9, 0.9, 0, 1.2, 1.2, 0][s.material] ?? 0.9
      drawPill(ctx, this.scrollX - r, this.scrollY - tall / 2, r * 2, tall, k.badge, k.rim, rimWidth, u)
      const long = 3.2 * u * show * (1 + Math.min(0.9, Math.abs(this.scrollBead.v) * 0.07))
      const atY = this.scrollY + Math.max(-1.1, Math.min(1.1, this.scrollBead.x)) * (tall / 2 - 5.5 * u * show)
      const wide = 3.2 * u * show
      const beadColor = s.material === MATERIAL_GLASS || s.material === MATERIAL_CLAY || s.material === MATERIAL_CUSTOM
        ? k.liquid[1]
        : k.text
      ctx.beginPath()
      ctx.ellipse(this.scrollX, atY, wide, long, 0, 0, TAU)
      ctx.fillStyle = cssRgba(beadColor)
      ctx.fill()
    }

    // Click ripples
    for (const r of this.ripples) {
      const q = Math.max(0, Math.min(1, (now - r.t) / RIPPLE_SECS))
      const e = 1 - Math.pow(1 - q, 3)
      const f = 1 - q
      const spray = (count: number, gap: number, near: number, spread: number, size: number, color: RgbaColor): void => {
        for (let i = 0; i < count; i += 1) {
          const a = r.turn + i * gap
          const d = (near + ((i * 7) % spread)) * e * u
          drawDisc(ctx, r.x + Math.cos(a) * d, r.y + Math.sin(a) * d + 11 * q * q * u, (size + (i % 3)) * f * u, cssRgba(color))
        }
      }

      if (s.material === MATERIAL_CONTRAST) {
        const rad = (5 + 26 * e) * u
        drawRing(ctx, r.x, r.y, rad, 5 * f * u, cssRgba(k.badge[0]))
        drawRing(ctx, r.x, r.y, rad, 2 * f * u, cssRgba(k.text))
      } else if (s.material === MATERIAL_METAL) {
        drawRing(ctx, r.x, r.y, (5 + 30 * e) * u, u, cssRgba(k.accent, f))
        drawRing(ctx, r.x, r.y, (3 + 17 * e) * u, u, cssRgba(k.accent, f * 0.7))
      } else if (s.material === MATERIAL_INK) {
        spray(7, 0.9, 14, 17, 2.0, k.accent)
      } else if (s.material === MATERIAL_CLAY || s.material === MATERIAL_CUSTOM) {
        const puff = s.material === MATERIAL_CLAY ? hexColor(0xf7a68c) : k.accent
        for (let i = 0; i < 6; i += 1) {
          const a = r.turn + i * 1.05
          const d = (8 + 18 * e) * u
          drawDisc(ctx, r.x + Math.cos(a) * d, r.y + Math.sin(a) * d, (3 + 6 * e) * u, cssRgba(puff, 0.55 * f))
        }
      } else {
        drawRing(ctx, r.x, r.y, (6 + 26 * e) * u, (2.4 * f + 0.4) * u, cssRgba(mixColor(k.accent, rgba(255, 255, 255, 1), 0.35), 0.8 * f))
        drawRing(ctx, r.x, r.y, (3 + 15 * e) * u, (1.2 * f + 0.2) * u, cssRgba(k.accent, 0.4 * f))
      }
    }
  }
}

export class GlideBadgeTag {
  private x: Spring
  private y: Spring
  private pop = new Spring()
  private width = Spring.at(60)
  private side = new Spring()
  private up = new Spring()
  private labels: string[] = []
  private targetPop = 0
  private targetWidth = 60
  private targetSide = 0
  private targetUp = 0

  constructor(x: number, y: number) {
    this.x = Spring.at(x)
    this.y = Spring.at(y)
  }

  jump(x: number, y: number): void {
    this.x = Spring.at(x)
    this.y = Spring.at(y)
  }

  reach(): number {
    return 74 + this.targetWidth
  }

  step(
    targetX: number,
    targetY: number,
    labels: readonly string[],
    side: boolean,
    up: boolean,
    calm: boolean,
    dt: number,
    measureText: (text: string) => number
  ): void {
    if (labels.length > 0 && (labels.length !== this.labels.length || labels.some((l, i) => l !== this.labels[i]))) {
      this.labels = [...labels]
      const wordsWidth = this.labels.reduce((sum, l) => sum + measureText(l), 0)
      this.targetWidth = 28 + wordsWidth + 10 * Math.max(0, this.labels.length - 1)
      if (this.pop.x < 0.3) {
        this.width = Spring.at(this.targetWidth)
      }
    }
    this.targetPop = labels.length > 0 ? 1 : 0
    this.targetSide = side ? 1 : 0
    this.targetUp = up ? 1 : 0

    const [n, h] = substeps(dt)
    const fast = calm ? 40 : 13
    const soft = calm ? 1 : 0.66
    for (let i = 0; i < n; i += 1) {
      this.x.to(targetX, calm ? 90 : 26, 0.85, h)
      this.y.to(targetY, calm ? 90 : 26, 0.85, h)
      this.pop.to(this.targetPop, fast, soft, h)
      this.width.to(this.targetWidth, 18, 0.8, h)
      this.side.to(this.targetSide, 14, 0.85, h)
      this.up.to(this.targetUp, 14, 0.85, h)
    }
  }

  visible(): boolean {
    return this.pop.x > 0.02 || this.targetPop > 0
  }

  getDirtyBounds(c: number, u = 1): [number, number, number, number] | null {
    if (!this.visible()) return null
    const x = this.x.x
    const y = this.y.x
    const currentWidth = Math.max(this.width.x, this.targetWidth)
    const reach = currentWidth * u + 48 * c + 48 * u
    return [x - reach, y - reach, x + reach, y + reach]
  }

  atRest(targetX: number, targetY: number): boolean {
    return (
      !this.visible() ||
      (this.x.still(targetX, 0.1) &&
        this.y.still(targetY, 0.1) &&
        this.width.still(this.targetWidth, 0.1) &&
        this.pop.still(this.targetPop, 0.01) &&
        this.side.still(this.targetSide, 0.01) &&
        this.up.still(this.targetUp, 0.01))
    )
  }

  draw(ctx: CanvasRenderingContext2D, s: FxScene): void {
    const p = Math.max(0, this.pop.x)
    if (p <= 0.02) return
    const k = getSkin(s.material, s.tint, s.tone)
    const u = s.u
    const c = s.c
    const x = this.x.x
    const y = this.y.x
    const fromX = x + 9 * c
    const fromY = y + 13 * c
    const mix = (a: number, b: number, t: number): number => a + (b - a) * t
    const cy = y + mix(20 * c + 22 * u, -(4 * c + 20 * u), this.up.x)
    const near = mix(18 * c + 26 * u, -(6 * c + 24 * u), this.side.x)
    const kDrop = Math.min(1.15, p / 0.72)
    const dx = fromX + (x + near - fromX) * kDrop
    const dy = fromY + (cy - fromY) * kDrop
    const r = (6 + 10 * Math.min(1, p / 0.72)) * u
    const wide = Math.max(0, Math.min(1.04, (p - 0.62) / 0.38))
    const w = 2 * r + Math.max(0, this.width.x * u - 2 * r) * wide
    const pillX = dx - r + (2 * r - w) * Math.max(0, Math.min(1, this.side.x))

    drawPourNeck(ctx, fromX, fromY, 7 * (1 - p) * u, dx, dy, r * 0.9, 8 * (1 - p / 0.66) * u, cssRgba(k.badge[0]), u)
    const rimWidth = [1.0, 1.0, 0, 1.5, 1.5, 0][s.material] ?? 1.0
    drawPill(ctx, pillX, dy - r, w, r * 2, k.badge, k.rim, rimWidth, u)

    const show = (p - 0.86) / 0.12
    if (show <= 0) return

    ctx.save()
    ctx.beginPath()
    ctx.roundRect(pillX, dy - r, w, r * 2, r)
    ctx.clip()
    ctx.font = `600 ${Math.round(13 * u)}px 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif`
    ctx.textBaseline = 'middle'
    ctx.fillStyle = cssRgba(k.text, show)
    let cursorX = pillX + 14 * u
    for (const label of this.labels) {
      ctx.fillText(label, cursorX, dy + 0.5 * u)
      cursorX += ctx.measureText(label).width + 10 * u
    }
    ctx.restore()
  }
}
