// Cursor outlines, materials, and sign rendering ported from Glide 1.3.3 (src/shape.rs).
// Outline parsing and math stay pure (no DOM dependency); canvas drawing lives in drawCursor().

import {
  MATERIAL_CLAY,
  MATERIAL_CONTRAST,
  MATERIAL_CUSTOM,
  MATERIAL_GLASS,
  MATERIAL_INK,
  MATERIAL_METAL,
  SHAPE_ALIAS,
  SHAPE_ARROW,
  SHAPE_CELL,
  SHAPE_COLUMN,
  SHAPE_CROSS,
  SHAPE_GRAB,
  SHAPE_HAND,
  SHAPE_HELP,
  SHAPE_HOLD,
  SHAPE_LOADER,
  SHAPE_MOVE,
  SHAPE_NO,
  SHAPE_OPEN,
  SHAPE_RESIZE_NESW,
  SHAPE_RESIZE_NS,
  SHAPE_RESIZE_NWSE,
  SHAPE_RESIZE_WE,
  SHAPE_ROW,
  SHAPE_TEXT,
  SHAPE_ZOOM_IN,
  SHAPE_ZOOM_OUT,
  SHAPES_COUNT,
  type GlideEngine
} from './engine.ts'

export type Point2D = [number, number]
export type Outline = Point2D[]

export const OUTLINE_POINTS = 90
export const CURSOR_SIZE = 150.0
export const CURSOR_ORIGIN = 65.0
export const CURSOR_BASE = 1.12

const PATHS: readonly string[] = [
  'M 3 0 Q 4.6 0 6 1.3 L 22 16.2 Q 25.6 20.2 20.6 20.7 L 14.2 21.2 Q 11.8 21.4 10.2 23.2 L 6 27.8 Q 2.2 31 1.6 26 L 0 3.4 Q -.2 0 3 0',
  'M 0 -1 Q 3 -1 3 2 L 3 11 Q 5 9.5 7 11 Q 9 10 11 12 Q 14 11.5 14 15 L 14 21 Q 14 30 5 30 Q -2 30 -5 25 L -10 17.5 Q -11 14 -7.5 14 L -3 17 L -3 2 Q -3 -1 0 -1',
  'M 0 -13 Q 1.8 -13 1.8 -11 L 1.8 11 Q 1.8 13 0 13 Q -1.8 13 -1.8 11 L -1.8 -11 Q -1.8 -13 0 -13',
  'M 4 0 Q 8.4 0 10.2 3 Q 12 5.4 12 8 Q 12 11 10 13.5 Q 7.6 16 4 16 Q .4 16 -2 13.5 Q -4 11 -4 8 Q -4 5.4 -2.2 3 Q -.4 0 4 0',
  'M 3 12.5 Q 5 10.3 7 12.3 L 9.6 15 L 17 6.6 Q 19 4.6 21 6.4 Q 22.8 8.2 21 10.2 L 11.6 20.6 Q 9.6 22.6 7.6 20.6 L 3 16 Q 1.2 14.4 3 12.5',
  'M -1 .6 Q 0 -.4 1 .6 L 6.6 6.6 Q 7.8 8.2 5.8 8.4 L 2 8.4 L 2 22 Q 2 24 0 24 Q -2 24 -2 22 L -2 8.4 L -5.8 8.4 Q -7.8 8.2 -6.6 6.6 L -1 .6',
  'M -8.2 1 L -8.2 -8 Q -8.2 -10.2 -6.1 -10.2 Q -4 -10.2 -4 -8 L -4 -3 L -3.8 -11 Q -3.8 -13.2 -1.7 -13.2 Q .4 -13.2 .4 -11 L .4 -3.4 L .6 -10.2 Q .6 -12.4 2.7 -12.4 Q 4.8 -12.4 4.8 -10.2 L 4.8 -2.8 L 5 -7.4 Q 5 -9.6 7 -9.6 Q 9 -9.6 9 -7.4 L 9 4 Q 9 13 .5 13 Q -4.5 13 -7 9 L -12.6 2.2 Q -14.2 -.2 -12.2 -1.4 Q -10.6 -2.2 -9.2 -.6 L -8.2 1',
  'M -8.2 1 L -8.2 -3 Q -8.2 -5.2 -6.1 -5.2 Q -4 -5.2 -4 -2.6 L -3.8 -4.4 Q -3.8 -6.6 -1.7 -6.6 Q .4 -6.6 .4 -3.4 L .6 -4.2 Q .6 -6.4 2.7 -6.4 Q 4.8 -6.4 4.8 -3 Q 5 -5.4 7 -5.4 Q 9 -5.4 9 -3.2 L 9 4 Q 9 12 .5 12 Q -4.5 12 -7 8.6 L -10.6 3.6 Q -11.6 1.4 -10 .8 Q -8.8 .4 -8.2 1',
  'M -.4 5 Q 2 5 2.4 7.6 Q 2.8 5.6 4.8 5.6 Q 6.8 5.6 7 8.2 Q 7.4 6.6 9.2 6.6 Q 11 6.6 11.2 9.4 Q 11.6 8.2 12.8 8.2 Q 14.6 8.2 14.6 11 L 14.4 18 Q 14 27.6 5 27.6 Q -1.6 27.6 -4.8 22.6 L -8.6 17.6 Q -9.8 15.4 -8 14.6 Q -5.8 13.8 -4 16 L -3 17 L -3 8 Q -3 5 -.4 5'
]

const ARM = '-1.9 -1.9 L -1.9 -8.2 L -4.4 -8.2 Q -6 -8.4 -4.9 -9.6 L -1 -13.6 Q 0 -14.6 1 -13.6 L 4.9 -9.6 Q 6 -8.4 4.4 -8.2 L 1.9 -8.2 L 1.9 -1.9'
const HAIR = '-1.3 -1.3 L -1.3 -12 Q -1.3 -13.2 0 -13.2 Q 1.3 -13.2 1.3 -12 L 1.3 -1.3'
const FAT = '-3.6 -3.6 L -3.6 -9.4 Q -3.6 -11.4 -1.6 -11.4 L 1.6 -11.4 Q 3.6 -11.4 3.6 -9.4 L 3.6 -3.6'
const SPLIT = 'M -15 0 L -10 -5 Q -8.2 -6.4 -8.2 -4.2 L -8.2 -1.9 L -3.4 -1.9 L -3.4 -9.6 Q -3.4 -12 -1 -12 L 1 -12 Q 3.4 -12 3.4 -9.6 L 3.4 -1.9 L 8.2 -1.9 L 8.2 -4.2 Q 8.2 -6.4 10 -5 L 15 0 L 10 5 Q 8.2 6.4 8.2 4.2 L 8.2 1.9 L 3.4 1.9 L 3.4 9.6 Q 3.4 12 1 12 L -1 12 Q -3.4 12 -3.4 9.6 L -3.4 1.9 L -8.2 1.9 L -8.2 4.2 Q -8.2 6.4 -10 5 L -15 0'
const RESIZE = 'M -13 0 L -7.4 -5.6 Q -5.5 -7 -5.5 -4.6 L -5.5 -2 L 5.5 -2 L 5.5 -4.6 Q 5.5 -7 7.4 -5.6 L 13 0 L 7.4 5.6 Q 5.5 7 5.5 4.6 L 5.5 2 L -5.5 2 L -5.5 4.6 Q -5.5 7 -7.4 5.6 L -13 0'

const SHORTCUT: readonly Point2D[] = [
  [16.0, 6.5],
  [22.5, 0.0],
  [17.6, 0.0],
  [22.5, 0.0],
  [22.5, 4.9]
]

// length, breath, thickness, speed
const FLOW: readonly [number, number, number, number][] = [
  [1.5, 3.3, 4.3, 1.0],
  [3.0, 0.5, 3.6, 1.25],
  [1.8, 3.4, 4.9, 1.1],
  [1.3, 1.3, 5.6, 0.7],
  [1.3, 1.3, 5.6, 0.7],
  [2.4, 1.2, 4.4, 1.0]
]

const LENS = 10.0
const BUBBLE = 12.6

export interface RgbaColor {
  r: number
  g: number
  b: number
  a: number
}

export function rgba(r: number, g: number, b: number, a = 1): RgbaColor {
  return { r, g, b, a: Math.max(0, Math.min(1, a)) }
}

export function mixColor(a: RgbaColor, b: RgbaColor, tRaw: number): RgbaColor {
  const t = Math.max(0, Math.min(1, tRaw))
  return {
    r: a.r + (b.r - a.r) * t,
    g: a.g + (b.g - a.g) * t,
    b: a.b + (b.b - a.b) * t,
    a: a.a + (b.a - a.a) * t
  }
}

export function cssRgba(c: RgbaColor, alphaScale = 1): string {
  const a = Math.max(0, Math.min(1, c.a * alphaScale))
  return `rgba(${Math.round(c.r)}, ${Math.round(c.g)}, ${Math.round(c.b)}, ${a.toFixed(4)})`
}

export interface ClayShades {
  light: RgbaColor
  body: RgbaColor
  shade: RgbaColor
  line: RgbaColor
  deep: boolean
}

export function computeShades(tint: number): ClayShades {
  const body = rgba((tint >> 16) & 255, (tint >> 8) & 255, tint & 255, 1)
  const black = rgba(0, 0, 0, 1)
  const white = rgba(255, 255, 255, 1)
  const r = (tint >> 16) & 255
  const g = (tint >> 8) & 255
  const b = tint & 255
  const deep = r * 299 + g * 587 + b * 114 < 71400
  const line = deep ? mixColor(body, white, 0.65) : mixColor(body, black, 0.55)
  return {
    light: mixColor(body, white, 0.65),
    body,
    shade: mixColor(body, black, 0.2),
    line,
    deep
  }
}

export function parseOutline(d: string): Outline {
  const tokens = d.trim().split(/\s+/)
  let idx = 0
  const readNum = (): number => Number.parseFloat(tokens[idx++])
  const poly: Point2D[] = []

  while (idx < tokens.length) {
    const cmd = tokens[idx++]
    if (cmd === 'Q') {
      const a = poly[poly.length - 1]
      const bx = readNum()
      const by = readNum()
      const cx = readNum()
      const cy = readNum()
      for (let i = 1; i <= 12; i += 1) {
        const u = i / 12
        const inv = 1 - u
        const px = inv * inv * a[0] + 2 * u * inv * bx + u * u * cx
        const py = inv * inv * a[1] + 2 * u * inv * by + u * u * cy
        poly.push([px, py])
      }
    } else {
      poly.push([readNum(), readNum()])
    }
  }

  const segLen = (i: number): number =>
    Math.hypot(poly[i + 1][0] - poly[i][0], poly[i + 1][1] - poly[i][1])

  let total = 0
  for (let i = 0; i < poly.length - 1; i += 1) {
    total += segLen(i)
  }

  const result: Outline = []
  let seg = 0
  let before = 0
  for (let i = 0; i < OUTLINE_POINTS; i += 1) {
    const at = (total * i) / OUTLINE_POINTS
    while (seg + 2 < poly.length && before + segLen(seg) < at) {
      before += segLen(seg)
      seg += 1
    }
    const a = poly[seg]
    const b = poly[seg + 1]
    const len = Math.max(1e-6, segLen(seg))
    const u = Math.min(1, (at - before) / len)
    result.push([a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u])
  }
  return result
}

function four(quarter: string): Outline {
  const parts: string[] = []
  for (let turn = 0; turn < 4; turn += 1) {
    parts.push(turn === 0 ? 'M' : 'L')
    const words = quarter.trim().split(/\s+/)
    let idx = 0
    while (idx < words.length) {
      const word = words[idx++]
      const maybeX = Number.parseFloat(word)
      if (!Number.isFinite(maybeX)) {
        parts.push(word)
        continue
      }
      let x = maybeX
      let y = Number.parseFloat(words[idx++])
      for (let t = 0; t < turn; t += 1) {
        const nextX = -y
        const nextY = x
        x = nextX
        y = nextY
      }
      parts.push(String(x), String(y))
    }
  }
  const start = quarter.trim().split(/\s+/).slice(0, 2)
  parts.push('L', start[0], start[1])
  return parseOutline(parts.join(' '))
}

function arcSegment(cx: number, cy: number, fromDeg: number, toDeg: number, r: number): string {
  const out: string[] = []
  for (let a = fromDeg; a <= toDeg; a += 6) {
    const rad = (a * Math.PI) / 180
    out.push(`L ${cx + Math.cos(rad) * r} ${cy + Math.sin(rad) * r}`)
  }
  return out.join(' ')
}

function buildRoundOutlines(): [Outline, Outline, Outline, Outline, Outline, Outline] {
  const closed = (path: string): Outline => parseOutline(path.replace('L', 'M'))
  return [
    closed(`${arcSegment(0, 0, -90, 30, LENS)} ${arcSegment(14, 14, -45, 135, 2.7)} ${arcSegment(0, 0, 60, 270, LENS)}`),
    closed(arcSegment(0, 0, -90, 270, LENS)),
    closed(`${arcSegment(0.7, 0.7, -135, -135, 1)} ${arcSegment(BUBBLE, BUBBLE, -78, 168, LENS)} ${arcSegment(0.7, 0.7, -135, -135, 1)}`),
    closed(arcSegment(0, 0, -90, 270, 12.5)),
    closed(`${arcSegment(0, -8.5, -90, 0, 7)} ${arcSegment(0, 8.5, 0, 180, 7)} ${arcSegment(0, -8.5, 180, 270, 7)}`),
    parseOutline(`M 0 -15.2 Q 1.2 -15.2 1.8 -14.2 ${arcSegment(0, 0, -30, 210, 8.6)} L -1.8 -14.2 Q -1.2 -15.2 0 -15.2`)
  ]
}

function turned(outline: Outline, degrees: number): Outline {
  const rad = (degrees * Math.PI) / 180
  const s = Math.sin(rad)
  const c = Math.cos(rad)
  return outline.map(([x, y]) => [x * c - y * s, x * s + y * c])
}

function swung(outline: Outline, degrees: number): Outline {
  const rotated = turned(outline, degrees)
  const shift = Math.round((degrees / 360) * OUTLINE_POINTS) % OUTLINE_POINTS
  const out: Outline = new Array(OUTLINE_POINTS)
  for (let i = 0; i < OUTLINE_POINTS; i += 1) {
    out[(i + shift) % OUTLINE_POINTS] = rotated[i]
  }
  return out
}

export function buildStreamOutline(time: number, material: number): Outline {
  const [shortLen, breathAmp, thick, speed] = FLOW[Math.max(0, Math.min(FLOW.length - 1, material))]
  const t = time * speed
  const e = (1 - Math.cos(t * 2.6)) / 2
  const len = shortLen + breathAmp * e
  const head = t * 5.2 + e * 1.5
  const half = OUTLINE_POINTS / 2
  const out: Outline = new Array(OUTLINE_POINTS)

  for (let i = 0; i < OUTLINE_POINTS; i += 1) {
    const k = i < half ? half - 1 - i : i - half
    const side = i < half ? 1 : -1
    const u = Math.pow(k / (half - 1), 1.7)
    const cap = Math.min(0.45, 0.4 / len)
    const round = u < cap ? Math.sqrt(Math.max(0, 1 - Math.pow(1 - u / cap, 2))) : 1
    const h = (thick * Math.sqrt(1 - u) * (1 - 0.35 * u) + 0.5) * round
    const a = head - len * u
    const r = 11 + side * h
    out[i] = [10 + Math.cos(a) * r, 13 + Math.sin(a) * r]
  }
  return out
}

export function mapCssCursorToShape(
  cssCursor: string,
  isHeld: boolean,
  elementTag?: string | null,
  isContentEditable = false
): number {
  const normalized = cssCursor.trim().toLowerCase()
  const base = (() => {
    switch (normalized) {
      case 'pointer': return SHAPE_HAND
      case 'text':
      case 'vertical-text': return SHAPE_TEXT
      case 'wait':
      case 'progress': return SHAPE_LOADER
      case 'ew-resize':
      case 'e-resize':
      case 'w-resize': return SHAPE_RESIZE_WE
      case 'col-resize': return SHAPE_COLUMN
      case 'ns-resize':
      case 'n-resize':
      case 's-resize': return SHAPE_RESIZE_NS
      case 'row-resize': return SHAPE_ROW
      case 'nwse-resize':
      case 'nw-resize':
      case 'se-resize': return SHAPE_RESIZE_NWSE
      case 'nesw-resize':
      case 'ne-resize':
      case 'sw-resize': return SHAPE_RESIZE_NESW
      case 'move':
      case 'all-scroll': return SHAPE_MOVE
      case 'not-allowed':
      case 'no-drop': return SHAPE_NO
      case 'crosshair': return SHAPE_CROSS
      case 'help': return SHAPE_HELP
      case 'zoom-in': return SHAPE_ZOOM_IN
      case 'zoom-out': return SHAPE_ZOOM_OUT
      case 'grab': return SHAPE_OPEN
      case 'grabbing': return SHAPE_GRAB
      case 'alias':
      case 'copy': return SHAPE_ALIAS
      case 'cell': return SHAPE_CELL
      case 'auto': {
        const tag = (elementTag || '').toUpperCase()
        if (isContentEditable || tag === 'TEXTAREA') return SHAPE_TEXT
        if (tag === 'INPUT') return SHAPE_TEXT
        if (tag === 'A' || tag === 'BUTTON' || tag === 'SELECT') return SHAPE_HAND
        return SHAPE_ARROW
      }
      default:
        return SHAPE_ARROW
    }
  })()

  if (isHeld && base === SHAPE_HAND) return SHAPE_HOLD
  if (isHeld && base === SHAPE_OPEN) return SHAPE_GRAB
  return base
}

export interface CursorLook {
  material: number
  tint: number
  scale: number
  time: number
  shadow?: boolean
  opacity?: number
}

/**
 * Exact distance-field bevel vector from Glide 1.3.3 (src/shape.rs::bend).
 * Inside the outline, returns the vector pointing toward the nearest edge scaled by bevel falloff.
 */
export function computeBendSample(
  px: number,
  py: number,
  edge: readonly Point2D[],
  bevel: number
): Point2D {
  let best = Number.POSITIVE_INFINITY
  let toX = 0
  let toY = 0
  let inside = false
  let ax = edge[edge.length - 1][0]
  let ay = edge[edge.length - 1][1]

  for (let i = 0; i < edge.length; i += 1) {
    const bx = edge[i][0]
    const by = edge[i][1]
    const ex = bx - ax
    const ey = by - ay
    const lenSq = Math.max(1e-6, ex * ex + ey * ey)
    const u = Math.max(0, Math.min(1, ((px - ax) * ex + (py - ay) * ey) / lenSq))
    const dx = ax + ex * u - px
    const dy = ay + ey * u - py
    const q = dx * dx + dy * dy
    if (q < best) {
      best = q
      toX = dx
      toY = dy
    }
    if ((ay > py) !== (by > py) && ey !== 0 && px < ax + ((py - ay) / ey) * ex) {
      inside = !inside
    }
    ax = bx
    ay = by
  }

  const d = Math.sqrt(best)
  const falloff = 1 - Math.min(1, d / Math.max(1e-4, bevel))
  const k = (falloff * falloff) / Math.max(0.35, d) * (inside ? 1 : -1)
  return [toX * k, toY * k]
}

const CHROME_MIRROR: readonly [number, [number, number, number]][] = [
  [-1.0, [150, 160, 172]],
  [-0.72, [70, 78, 90]],
  [-0.36, [128, 138, 150]],
  [-0.12, [190, 198, 207]],
  [0.06, [226, 231, 236]],
  [0.26, [246, 249, 251]],
  [0.5, [205, 213, 221]],
  [0.8, [255, 255, 255]]
]

export function sampleChromeColor(vRaw: number): [number, number, number] {
  const v = Math.max(-1, Math.min(0.799, vRaw))
  let idx = 1
  for (let i = 0; i < CHROME_MIRROR.length; i += 1) {
    if (CHROME_MIRROR[i][0] > v) {
      idx = Math.max(1, i)
      break
    }
  }
  const [a, from] = CHROME_MIRROR[idx - 1]
  const [b, to] = CHROME_MIRROR[idx]
  const uRaw = (v - a) / (b - a)
  const u = uRaw * uRaw * (3 - 2 * uRaw)
  return [
    from[0] + (to[0] - from[0]) * u,
    from[1] + (to[1] - from[1]) * u,
    from[2] + (to[2] - from[2]) * u
  ]
}

interface CachedSurfaceBitmap {
  canvas: HTMLCanvasElement
  ox: number
  oy: number
  wCss: number
  hCss: number
  cacheScale: number
}

const SURFACE_CACHE_LIMIT = 12

export class GlideArtist {
  public readonly shapes: Outline[]
  private readonly edgeBuf: Outline
  private surfaceCache = new Map<string, CachedSurfaceBitmap>()
  private gridX = new Float32Array(0)
  private gridY = new Float32Array(0)
  private tmpX = new Float32Array(0)
  private tmpY = new Float32Array(0)
  private segAx = new Float32Array(OUTLINE_POINTS)
  private segAy = new Float32Array(OUTLINE_POINTS)
  private segEx = new Float32Array(OUTLINE_POINTS)
  private segEy = new Float32Array(OUTLINE_POINTS)
  private segInvLenSq = new Float32Array(OUTLINE_POINTS)

  constructor() {
    const r = parseOutline(RESIZE)
    const split = parseOutline(SPLIT)
    const p = PATHS.map(parseOutline)
    const [lens, disc, bubble, pan, pill, drop] = buildRoundOutlines()

    this.edgeBuf = Array.from({ length: OUTLINE_POINTS }, (): Point2D => [0, 0])

    this.shapes = [
      p[0], // ARROW
      p[1], // HAND
      p[2], // TEXT
      p[3], // DROP
      buildStreamOutline(0, 0), // LOADER
      r, // RESIZE_WE
      turned(r, 90), // RESIZE_NS
      turned(r, 45), // RESIZE_NWSE
      turned(r, -45), // RESIZE_NESW
      p[4], // TICK
      lens, // ZOOM_IN
      lens, // ZOOM_OUT
      four(ARM), // MOVE
      disc, // NO
      four(HAIR), // CROSS
      bubble, // HELP
      p[5], // UP
      p[6], // OPEN
      p[7], // GRAB
      p[8], // HOLD
      p[0], // ALIAS
      four(FAT), // CELL
      split, // COLUMN
      turned(split, 90), // ROW
      pan, // PAN
      pill, // PAN_NS
      swung(pill, 90), // PAN_WE
      drop, // PAN_TO + 0
      swung(drop, 45),
      swung(drop, 90),
      swung(drop, 135),
      swung(drop, 180),
      swung(drop, 225),
      swung(drop, 270),
      swung(drop, 315)
    ]
  }

  private makePlacer(g: GlideEngine, at: Point2D, scale: number): (p: Point2D) => Point2D {
    const k = CURSOR_BASE * scale * g.press.x
    const rad = (g.lean.x * Math.PI) / 180
    const sin = Math.sin(rad)
    const cos = Math.cos(rad)
    const e0 = Math.max(-0.42, Math.min(0.42, g.stretch[0].x))
    const e1 = Math.max(-0.42, Math.min(0.42, g.stretch[1].x))
    return ([x, y]: Point2D): Point2D => {
      const u = (x * cos - y * sin) * k
      const v = (x * sin + y * cos) * k
      return [
        (1 + e0) * u + e1 * v + at[0],
        e1 * u + (1 - e0) * v + at[1]
      ]
    }
  }

  public computeEdge(g: GlideEngine, at: Point2D, scale: number, time: number, material: number): Outline {
    if (g.blend[SHAPE_LOADER].x > 0.001) {
      this.shapes[SHAPE_LOADER] = buildStreamOutline(time, material)
    }
    const place = this.makePlacer(g, at, scale)
    const edge = this.edgeBuf
    for (let i = 0; i < OUTLINE_POINTS; i += 1) {
      let x = 0
      let y = 0
      for (let s = 0; s < SHAPES_COUNT; s += 1) {
        const weight = g.blend[s].x
        if (Math.abs(weight) < 1e-6) continue
        const shape = this.shapes[s === SHAPE_ALIAS ? SHAPE_ARROW : s]
        x += shape[i][0] * weight
        y += shape[i][1] * weight
      }
      const pt = place([x, y])
      edge[i][0] = pt[0]
      edge[i][1] = pt[1]
    }
    return edge
  }

  private ensureGridCapacity(size: number): void {
    if (this.gridX.length >= size) return
    this.gridX = new Float32Array(size)
    this.gridY = new Float32Array(size)
    this.tmpX = new Float32Array(size)
    this.tmpY = new Float32Array(size)
  }

  private resolveSettledShape(g: GlideEngine): number | null {
    let activeShape = -1
    for (let s = 0; s < SHAPES_COUNT; s += 1) {
      const w = g.blend[s].x
      if (Math.abs(w) < 0.005) continue
      if (activeShape !== -1 || w < 0.995) return null
      activeShape = s
    }
    if (activeShape === -1 || activeShape === SHAPE_LOADER) return null
    return activeShape === SHAPE_ALIAS ? SHAPE_ARROW : activeShape
  }

  private getTransformDpr(ctx: CanvasRenderingContext2D): number {
    return typeof ctx.getTransform === 'function'
      ? Math.max(1, Math.min(3, Math.hypot(ctx.getTransform().a, ctx.getTransform().b)))
      : 1
  }

  private quantizeCacheScale(scale: number): number {
    return Math.max(0.25, Math.min(4.0, Math.pow(1.25, Math.round(Math.log(Math.max(0.1, scale)) / Math.log(1.25)))))
  }

  private bakeLocalSurfaceBitmap(
    shapeIdx: number,
    cacheScale: number,
    transformDpr: number,
    bevel: number,
    shadePixel: (x: number, y: number, bx: number, by: number, minX: number, minY: number, cx: number, cy: number, size: number, out: [number, number, number, number]) => void
  ): CachedSurfaceBitmap | null {
    if (typeof document === 'undefined') return null
    const baseOutline = this.shapes[shapeIdx]
    const k = CURSOR_BASE * cacheScale
    const localEdge: Outline = new Array(baseOutline.length)
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (let i = 0; i < baseOutline.length; i += 1) {
      const lx = baseOutline[i][0] * k
      const ly = baseOutline[i][1] * k
      localEdge[i] = [lx, ly]
      if (lx < minX) minX = lx
      if (ly < minY) minY = ly
      if (lx > maxX) maxX = lx
      if (ly > maxY) maxY = ly
    }

    const pad = 2
    const ox = Math.floor(minX) - pad
    const oy = Math.floor(minY) - pad
    const wCss = Math.max(4, Math.min(360, Math.ceil(maxX) - ox + pad))
    const hCss = Math.max(4, Math.min(360, Math.ceil(maxY) - oy + pad))
    const w = Math.max(4, Math.round(wCss * transformDpr))
    const h = Math.max(4, Math.round(hCss * transformDpr))
    const resX = w / wCss
    const resY = h / hCss

    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const sCtx = canvas.getContext('2d', { willReadFrequently: true })
    if (!sCtx) return null

    // Rasterize crisp anti-aliased alpha coverage mask at physical canvas resolution
    sCtx.save()
    sCtx.scale(resX, resY)
    sCtx.beginPath()
    sCtx.moveTo(localEdge[0][0] - ox, localEdge[0][1] - oy)
    for (let i = 1; i < localEdge.length; i += 1) {
      sCtx.lineTo(localEdge[i][0] - ox, localEdge[i][1] - oy)
    }
    sCtx.closePath()
    sCtx.fillStyle = '#fff'
    sCtx.fill()
    sCtx.restore()

    const img = sCtx.getImageData(0, 0, w, h)
    const data = img.data

    // Coarser bevel grid step gets 4 smoothing passes and bilinear interpolation,
    // cutting SDF work ~4x with visually identical curved reflections.
    const q = Math.max(2, Math.ceil((cacheScale * transformDpr) / 0.85))
    const left = Math.max(0, (minX - ox) * resX)
    const top = Math.max(0, (minY - oy) * resY)
    const right = Math.min(w - 1, Math.ceil((maxX - ox) * resX))
    const bottom = Math.min(h - 1, Math.ceil((maxY - oy) * resY))
    const gw = Math.floor((right - Math.floor(left)) / q) + 2
    const gh = Math.floor((bottom - Math.floor(top)) / q) + 2
    const gridCount = gw * gh
    this.ensureGridCapacity(gridCount)

    // Precompute edge segments once per bake instead of per grid point.
    const edgeLen = localEdge.length
    if (this.segAx.length < edgeLen) {
      this.segAx = new Float32Array(edgeLen)
      this.segAy = new Float32Array(edgeLen)
      this.segEx = new Float32Array(edgeLen)
      this.segEy = new Float32Array(edgeLen)
      this.segInvLenSq = new Float32Array(edgeLen)
    }
    let prevAx = localEdge[edgeLen - 1][0]
    let prevAy = localEdge[edgeLen - 1][1]
    for (let i = 0; i < edgeLen; i += 1) {
      const bx = localEdge[i][0]
      const by = localEdge[i][1]
      const ex = bx - prevAx
      const ey = by - prevAy
      this.segAx[i] = prevAx
      this.segAy[i] = prevAy
      this.segEx[i] = ex
      this.segEy[i] = ey
      this.segInvLenSq[i] = 1 / Math.max(1e-6, ex * ex + ey * ey)
      prevAx = bx
      prevAy = by
    }

    const gxArr = this.gridX
    const gyArr = this.gridY
    const txArr = this.tmpX
    const tyArr = this.tmpY
    const sAx = this.segAx
    const sAy = this.segAy
    const sEx = this.segEx
    const sEy = this.segEy
    const sInv = this.segInvLenSq
    const invBevel = 1 / Math.max(1e-4, bevel)

    for (let gy = 0; gy < gh; gy += 1) {
      const py = oy + (top + gy * q) / resY
      const row = gy * gw
      for (let gx = 0; gx < gw; gx += 1) {
        const px = ox + (left + gx * q) / resX
        let best = Number.POSITIVE_INFINITY
        let toX = 0
        let toY = 0
        let inside = false
        for (let i = 0; i < edgeLen; i += 1) {
          const ax = sAx[i]
          const ay = sAy[i]
          const ex = sEx[i]
          const ey = sEy[i]
          let u = ((px - ax) * ex + (py - ay) * ey) * sInv[i]
          if (u < 0) u = 0
          else if (u > 1) u = 1
          const dx = ax + ex * u - px
          const dy = ay + ey * u - py
          const qDist = dx * dx + dy * dy
          if (qDist < best) {
            best = qDist
            toX = dx
            toY = dy
          }
          if ((ay > py) !== (ay + ey > py) && ey !== 0 && px < ax + ((py - ay) / ey) * ex) {
            inside = !inside
          }
        }
        const d = Math.sqrt(best)
        const falloff = 1 - Math.min(1, d * invBevel)
        const kFalloff = ((falloff * falloff) / Math.max(0.35, d)) * (inside ? 1 : -1)
        gxArr[row + gx] = toX * kFalloff
        gyArr[row + gx] = toY * kFalloff
      }
    }

    // 4 smoothing passes matching shape.rs so narrow tips never flip normals
    for (let pass = 0; pass < 4; pass += 1) {
      txArr.set(gxArr.subarray(0, gridCount))
      tyArr.set(gyArr.subarray(0, gridCount))
      for (let gy = 1; gy < gh - 1; gy += 1) {
        const row = gy * gw
        for (let gx = 1; gx < gw - 1; gx += 1) {
          const i = row + gx
          gxArr[i] = (txArr[i] * 2 + txArr[i - 1] + txArr[i + 1] + txArr[i - gw] + txArr[i + gw]) / 6
          gyArr[i] = (tyArr[i] * 2 + tyArr[i - 1] + tyArr[i + 1] + tyArr[i - gw] + tyArr[i + gw]) / 6
        }
      }
    }

    const cx = (minX + maxX) / 2
    const cy = (minY + maxY) / 2
    const size = Math.max(1, maxX - minX, maxY - minY)
    const outRgba: [number, number, number, number] = [0, 0, 0, 255]
    const yStart = Math.max(0, Math.floor(top))
    const xStart = Math.max(0, Math.floor(left))
    for (let y = yStart; y <= bottom; y += 1) {
      const fy = Math.max(0, (y + 0.5 - top) / q)
      const gy = Math.min(gh - 2, Math.floor(fy))
      const v = fy - gy
      const invV = 1 - v
      const r0 = gy * gw
      const r1 = r0 + gw
      for (let x = xStart; x <= right; x += 1) {
        const idx = (y * w + x) * 4
        const cover = data[idx + 3]
        if (cover === 0) continue

        const fx = Math.max(0, (x + 0.5 - left) / q)
        const gx = Math.min(gw - 2, Math.floor(fx))
        const u = fx - gx
        const invU = 1 - u

        const bx = (gxArr[r0 + gx] * invU + gxArr[r0 + gx + 1] * u) * invV
          + (gxArr[r1 + gx] * invU + gxArr[r1 + gx + 1] * u) * v
        const by = (gyArr[r0 + gx] * invU + gyArr[r0 + gx + 1] * u) * invV
          + (gyArr[r1 + gx] * invU + gyArr[r1 + gx + 1] * u) * v

        shadePixel(ox + (x + 0.5) / resX, oy + (y + 0.5) / resY, bx, by, minX, minY, cx, cy, size, outRgba)
        data[idx] = Math.max(0, Math.min(255, Math.round(outRgba[0])))
        data[idx + 1] = Math.max(0, Math.min(255, Math.round(outRgba[1])))
        data[idx + 2] = Math.max(0, Math.min(255, Math.round(outRgba[2])))
        data[idx + 3] = Math.max(0, Math.min(255, Math.round((cover * outRgba[3]) / 255)))
      }
    }

    sCtx.putImageData(img, 0, 0)
    return { canvas, ox, oy, wCss, hCss, cacheScale }
  }

  /**
   * Draws a cached SDF bevel bitmap baked in un-deformed local cursor space using
   * the exact affine transform matching makePlacer (press, lean, stretch, translation).
   * Eliminates getImageData/putImageData stalls during cursor sweeps, stretch, and morphs.
   */
  private drawCachedSurfaceShader(
    targetCtx: CanvasRenderingContext2D,
    g: GlideEngine,
    at: Point2D,
    scale: number,
    material: number,
    bevelForScale: (s: number) => number,
    shadePixel: (x: number, y: number, bx: number, by: number, minX: number, minY: number, cx: number, cy: number, size: number, out: [number, number, number, number]) => void,
    useTone = true
  ): boolean {
    const shapeIdx = this.resolveSettledShape(g)
    if (shapeIdx === null) return false

    const transformDpr = this.getTransformDpr(targetCtx)
    const dprKey = Math.round(transformDpr * 2) / 2
    const cacheScale = this.quantizeCacheScale(scale)
    const toneStep = useTone ? Math.round(g.tone.x * 4) : 0
    const cacheKey = `${material}|${shapeIdx}|${cacheScale}|${dprKey}|${toneStep}`

    let entry = this.surfaceCache.get(cacheKey)
    if (entry) {
      // Refresh LRU order
      this.surfaceCache.delete(cacheKey)
      this.surfaceCache.set(cacheKey, entry)
    } else {
      const baked = this.bakeLocalSurfaceBitmap(
        shapeIdx,
        cacheScale,
        dprKey,
        bevelForScale(cacheScale),
        shadePixel
      )
      if (!baked) return false
      if (this.surfaceCache.size >= SURFACE_CACHE_LIMIT) {
        const oldestKey = this.surfaceCache.keys().next().value
        if (oldestKey !== undefined) {
          const evicted = this.surfaceCache.get(oldestKey)
          if (evicted) {
            evicted.canvas.width = 0
            evicted.canvas.height = 0
          }
          this.surfaceCache.delete(oldestKey)
        }
      }
      this.surfaceCache.set(cacheKey, baked)
      entry = baked
    }

    const ratio = (scale * g.press.x) / entry.cacheScale
    const rad = (g.lean.x * Math.PI) / 180
    const sin = Math.sin(rad)
    const cos = Math.cos(rad)
    const e0 = Math.max(-0.42, Math.min(0.42, g.stretch[0].x))
    const e1 = Math.max(-0.42, Math.min(0.42, g.stretch[1].x))
    const a = ratio * ((1 + e0) * cos + e1 * sin)
    const b = ratio * (e1 * cos + (1 - e0) * sin)
    const c = ratio * (-(1 + e0) * sin + e1 * cos)
    const d = ratio * (-e1 * sin + (1 - e0) * cos)

    targetCtx.save()
    if (typeof targetCtx.transform === 'function') {
      targetCtx.transform(a, b, c, d, at[0], at[1])
      targetCtx.drawImage(entry.canvas, entry.ox, entry.oy, entry.wCss, entry.hCss)
    } else {
      targetCtx.drawImage(
        entry.canvas,
        at[0] + entry.ox * ratio,
        at[1] + entry.oy * ratio,
        entry.wCss * ratio,
        entry.hCss * ratio
      )
    }
    targetCtx.restore()
    return true
  }

  private tracePath(ctx: CanvasRenderingContext2D, edge: Outline): void {
    ctx.beginPath()
    ctx.moveTo(edge[0][0], edge[0][1])
    for (let i = 1; i < edge.length; i += 1) {
      ctx.lineTo(edge[i][0], edge[i][1])
    }
    ctx.closePath()
  }

  private drawSigns(ctx: CanvasRenderingContext2D, g: GlideEngine, at: Point2D, look: CursorLook): void {
    const clamp01 = (v: number): number => Math.max(0, Math.min(1, v))
    const plus = clamp01(g.blend[SHAPE_ZOOM_IN].x)
    const minus = clamp01(g.blend[SHAPE_ZOOM_OUT].x)
    const no = clamp01(g.blend[SHAPE_NO].x)
    const help = clamp01(g.blend[SHAPE_HELP].x)
    const alias = clamp01(g.blend[SHAPE_ALIAS].x)
    const column = clamp01(g.blend[SHAPE_COLUMN].x)
    const row = clamp01(g.blend[SHAPE_ROW].x)
    const zoom = Math.min(1, plus + minus)

    if (zoom < 0.02 && no < 0.02 && help < 0.02 && alias < 0.02 && column < 0.02 && row < 0.02) {
      return
    }

    const place = this.makePlacer(g, at, look.scale)
    const t = g.tone.x

    let color: RgbaColor
    let halo: RgbaColor
    if (look.material === MATERIAL_METAL) {
      color = rgba(40, 48, 60, 1)
      halo = rgba(244, 247, 250, 1)
    } else if (look.material === MATERIAL_INK) {
      color = mixColor(rgba(255, 240, 236, 1), rgba(53, 9, 31, 1), t)
      halo = mixColor(rgba(74, 20, 46, 1), rgba(255, 255, 255, 1), t)
    } else if (look.material === MATERIAL_CLAY) {
      color = rgba(140, 46, 42, 1)
      halo = rgba(255, 226, 207, 1)
    } else if (look.material === MATERIAL_CUSTOM) {
      const s = computeShades(look.tint)
      color = s.line
      halo = s.deep ? s.shade : s.light
    } else if (look.material === MATERIAL_CONTRAST) {
      color = mixColor(rgba(255, 255, 255, 1), rgba(0, 0, 0, 1), t)
      halo = mixColor(rgba(0, 0, 0, 1), rgba(255, 255, 255, 1), t)
    } else {
      color = mixColor(rgba(22, 22, 26, 1), rgba(255, 255, 255, 1), t)
      halo = mixColor(rgba(255, 255, 255, 0.9), rgba(22, 22, 26, 0.8), t)
    }

    const strokePoly = (pts: readonly Point2D[], width: number, alpha: number, c: RgbaColor): void => {
      if (alpha < 0.02 || pts.length < 2) return
      ctx.beginPath()
      const p0 = place(pts[0])
      ctx.moveTo(p0[0], p0[1])
      for (let i = 1; i < pts.length; i += 1) {
        const pi = place(pts[i])
        ctx.lineTo(pi[0], pi[1])
      }
      ctx.strokeStyle = cssRgba(c, Math.min(1, alpha))
      ctx.lineWidth = width * look.scale
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.stroke()
    }

    strokePoly(SHORTCUT, 5, alias, halo)
    strokePoly(SHORTCUT, 2, alias, color)
    strokePoly([[0, -8], [0, 8]], 1.5, column, color)
    strokePoly([[-8, 0], [8, 0]], 1.5, row, color)

    if (zoom >= 0.02) {
      const ring: Point2D[] = []
      for (let i = 0; i <= 48; i += 1) {
        const a = (i / 48) * Math.PI * 2
        ring.push([Math.cos(a) * 7.6, Math.sin(a) * 7.6])
      }
      strokePoly(ring, 0.8, 0.4 * zoom, color)
      const long = 3.9 * zoom
      strokePoly([[-long, 0], [long, 0]], 2.1, zoom, color)
      const tall = (long * plus) / Math.max(0.01, plus + minus)
      if (tall > 0.1) {
        strokePoly([[0, -tall], [0, tall]], 2.1, zoom, color)
      }
    }

    if (no >= 0.02) {
      const ring: Point2D[] = []
      for (let i = 0; i <= 48; i += 1) {
        const a = (i / 48) * Math.PI * 2
        ring.push([Math.cos(a) * 7.6 * 0.78, Math.sin(a) * 7.6 * 0.78])
      }
      strokePoly(ring, 2.1, no, color)
      strokePoly([[-4 * no, -4 * no], [4 * no, 4 * no]], 2.1, no, color)
    }

    if (help >= 0.02) {
      const hx = BUBBLE
      const hy = BUBBLE - 2.2
      const hook: Point2D[] = []
      for (let i = -5; i <= 8; i += 1) {
        const a = i * 0.33
        hook.push([hx + Math.sin(a) * 3, hy - Math.cos(a) * 3])
      }
      hook.push([hx, hy + 3.4], [hx, hy + 4.0])
      strokePoly(hook, 1.9, help, color)
      strokePoly([[hx, hy + 7.2], [hx, hy + 7.3]], 2.2, help, color)
    }
  }

  public drawCursor(ctx: CanvasRenderingContext2D, g: GlideEngine, at: Point2D, look: CursorLook): void {
    const scale = look.scale
    const edge = this.computeEdge(g, at, scale, look.time, look.material)

    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (let i = 0; i < edge.length; i += 1) {
      const [px, py] = edge[i]
      if (px < minX) minX = px
      if (py < minY) minY = py
      if (px > maxX) maxX = px
      if (py > maxY) maxY = py
    }
    const cx = (minX + maxX) / 2
    const cy = (minY + maxY) / 2
    const t = g.tone.x
    const vx = g.x.v / 130 / Math.max(0.01, scale)
    const vy = g.y.v / 130 / Math.max(0.01, scale)
    const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v))

    const drawShadow = (): void => {
      if (look.shadow === false) return
      ctx.save()
      ctx.shadowColor = 'rgba(0, 0, 0, 0.34)'
      ctx.shadowBlur = Math.max(1.5, 4.4 * scale)
      ctx.shadowOffsetX = 0.7 * scale
      ctx.shadowOffsetY = 2.0 * scale
      this.tracePath(ctx, edge)
      ctx.fillStyle = 'rgba(0, 0, 0, 1)'
      ctx.fill()
      ctx.restore()
    }

    const drawShine = (r: number, a: number): void => {
      const sx = at[0] + (6 - clamp(vx, -9, 9)) * scale
      const sy = minY + (7 - clamp(vy, -9, 9)) * scale
      const sr = Math.max(0.1, r * scale)
      const grad = ctx.createRadialGradient(sx, sy, 0, sx, sy, sr)
      grad.addColorStop(0, `rgba(255, 255, 255, ${a})`)
      grad.addColorStop(1, 'rgba(255, 255, 255, 0)')
      this.tracePath(ctx, edge)
      ctx.fillStyle = grad
      ctx.fill()
    }

    const prevAlpha = ctx.globalAlpha
    if (look.opacity !== undefined) {
      ctx.globalAlpha = prevAlpha * Math.max(0.1, Math.min(1, look.opacity))
    }

    // Soft feathered drop shadow stays underneath the cursor body (outside-only for glass)
    if (look.shadow !== false) {
      if (look.material === MATERIAL_GLASS) {
        ctx.save()
        ctx.beginPath()
        ctx.rect(minX - 28 * scale, minY - 28 * scale, (maxX - minX) + 56 * scale, (maxY - minY) + 56 * scale)
        ctx.moveTo(edge[0][0], edge[0][1])
        for (let i = 1; i < edge.length; i += 1) {
          ctx.lineTo(edge[i][0], edge[i][1])
        }
        ctx.closePath()
        ctx.clip('evenodd')
        drawShadow()
        ctx.restore()
      } else {
        drawShadow()
      }
    }

    ctx.save()
    ctx.lineJoin = 'round'
    ctx.lineCap = 'round'

    if (look.material === MATERIAL_METAL) {
      const size = Math.max(1, maxX - minX, maxY - minY)
      const turn = (g.x.x * 0.006 + g.y.x * 0.004) / Math.max(1, scale / CURSOR_BASE) + (vx - vy) * 0.03
      const shaded = this.drawCachedSurfaceShader(
        ctx,
        g,
        at,
        scale,
        look.material,
        (s) => 9.0 * s,
        (x, y, bx, by, _lMinX, _lMinY, lCx, lCy, lSize, out) => {
          const slope = -(bx * 0.55 + by * 0.83)
          const across = ((x - lCx) * 0.6 - (y - lCy) * 0.8) / lSize
          const v = Math.max(-1.0, Math.min(0.799, slope * 1.05 + 0.08 + Math.sin(across * 2.2) * 0.2))
          const [cr, cg, cb] = sampleChromeColor(v)
          out[0] = cr
          out[1] = cg
          out[2] = cb
          out[3] = 255
        },
        false
      )

      if (!shaded) {
        const stops = 10
        const angle = 0.98 + Math.sin(turn) * 0.25
        const dx = Math.cos(angle) * size * 0.72
        const dy = Math.sin(angle) * size * 0.72
        const grad = ctx.createLinearGradient(cx - dx, cy - dy, cx + dx, cy + dy)
        for (let i = 0; i <= stops; i += 1) {
          const u = i / stops
          const v = -0.82 + u * 1.62 + Math.sin(u * 6.5 + turn) * 0.22
          const [cr, cg, cb] = sampleChromeColor(v)
          grad.addColorStop(u, `rgb(${Math.round(cr)}, ${Math.round(cg)}, ${Math.round(cb)})`)
        }
        this.tracePath(ctx, edge)
        ctx.fillStyle = grad
        ctx.fill()
      } else {
        // Lightweight dynamic chrome sheen sweep over the cached bevel bitmap (zero readback).
        const sheenShift = Math.sin(turn) * size * 0.45
        const sheenGrad = ctx.createLinearGradient(cx - size * 0.5 + sheenShift, cy - size * 0.6, cx + size * 0.5 + sheenShift, cy + size * 0.6)
        sheenGrad.addColorStop(0, 'rgba(255, 255, 255, 0)')
        sheenGrad.addColorStop(0.5, 'rgba(255, 255, 255, 0.22)')
        sheenGrad.addColorStop(1, 'rgba(255, 255, 255, 0)')
        this.tracePath(ctx, edge)
        ctx.fillStyle = sheenGrad
        ctx.fill()
      }

      drawShine(7, 0.55)
      this.tracePath(ctx, edge)
      ctx.strokeStyle = 'rgba(48, 56, 68, 0.88)'
      ctx.lineWidth = 0.75 * scale
      ctx.stroke()
    } else if (look.material === MATERIAL_INK) {
      const grad = ctx.createLinearGradient(minX, minY, maxX, maxY)
      grad.addColorStop(0, cssRgba(mixColor(rgba(74, 20, 46, 1), rgba(255, 255, 255, 1), t)))
      grad.addColorStop(1, cssRgba(mixColor(rgba(30, 4, 17, 1), rgba(255, 230, 223, 1), t)))
      this.tracePath(ctx, edge)
      ctx.fillStyle = grad
      ctx.fill()
      drawShine(9, 0.25)
      this.tracePath(ctx, edge)
      ctx.strokeStyle = cssRgba(mixColor(rgba(255, 255, 255, 0.85), rgba(53, 9, 31, 0.88), t))
      ctx.lineWidth = 1.05 * scale
      ctx.stroke()
    } else if (look.material === MATERIAL_CLAY || look.material === MATERIAL_CUSTOM) {
      let light: RgbaColor
      let middle: RgbaColor
      let dark: RgbaColor
      let dent: RgbaColor
      let line: RgbaColor
      if (look.material === MATERIAL_CUSTOM) {
        const s = computeShades(look.tint)
        light = s.light
        middle = s.body
        dark = s.shade
        dent = mixColor(s.body, rgba(0, 0, 0, 1), 0.5)
        line = s.line
      } else {
        light = rgba(255, 226, 207, 1)
        middle = rgba(247, 166, 140, 1)
        dark = rgba(212, 104, 95, 1)
        dent = rgba(150, 50, 45, 1)
        line = rgba(168, 69, 63, 1)
      }
      const grad = ctx.createLinearGradient(minX, minY, maxX, maxY)
      grad.addColorStop(0, cssRgba(light))
      grad.addColorStop(0.5, cssRgba(middle))
      grad.addColorStop(1, cssRgba(dark))
      this.tracePath(ctx, edge)
      ctx.fillStyle = grad
      ctx.fill()

      ctx.save()
      this.tracePath(ctx, edge)
      ctx.clip()
      this.tracePath(ctx, edge)
      ctx.strokeStyle = cssRgba(dent, 0.14)
      ctx.lineWidth = 5.5 * scale
      ctx.stroke()
      ctx.restore()

      drawShine(10, 0.42)
      this.tracePath(ctx, edge)
      ctx.strokeStyle = cssRgba(line)
      ctx.lineWidth = 1.0 * scale
      ctx.stroke()
    } else if (look.material === MATERIAL_CONTRAST) {
      const black = rgba(0, 0, 0, 1)
      const white = rgba(255, 255, 255, 1)
      const body = cssRgba(mixColor(black, white, t))
      const rim = cssRgba(mixColor(white, black, t))
      this.tracePath(ctx, edge)
      ctx.strokeStyle = body
      ctx.lineWidth = 6.4 * scale
      ctx.stroke()
      this.tracePath(ctx, edge)
      ctx.strokeStyle = rim
      ctx.lineWidth = 4.6 * scale
      ctx.stroke()
      this.tracePath(ctx, edge)
      ctx.fillStyle = body
      ctx.fill()
    } else {
      // Crystal liquid glass shading using Glide's smoothed SDF bevel normal field.
      // Gives curved Fresnel edge lift and glossy specular depth without muddy flat fills.
      const size = Math.max(1, maxX - minX, maxY - minY)
      const turn = 0.86 + clamp((g.x.v - g.y.v) / 2600 / Math.max(0.01, scale), -0.9, 0.9)
      const baseLx = -Math.cos(0.86)
      const baseLy = -Math.sin(0.86)
      const quantizedTone = Math.round(t * 4) / 4
      const shaded = this.drawCachedSurfaceShader(
        ctx,
        g,
        at,
        scale,
        look.material,
        (s) => Math.max(3.5, 7.5 * s),
        (x, y, bx, by, lMinX, lMinY, _lCx, _lCy, lSize, out) => {
          const steep = Math.hypot(bx, by)
          const bevelAmt = Math.min(1, steep * 1.45)
          const nx = steep > 1e-4 ? bx / steep : 0
          const ny = steep > 1e-4 ? by / steep : 0
          const towardLight = nx * baseLx + ny * baseLy
          const bodyU = clamp(((x - lMinX) * 0.55 + (y - lMinY) * 0.85) / (lSize * 1.25), 0, 1)
          const baseLift = (1 - bodyU) * 0.34 + 0.14
          const rimLift = Math.pow(bevelAmt, 1.35) * (0.28 + 0.32 * Math.max(0, towardLight))
          const caustic = Math.pow(bevelAmt, 1.6) * 0.24 * Math.max(0, -towardLight)
          const depthShade = Math.max(0, bevelAmt - 0.18) * (1 - Math.abs(towardLight)) * 0.16
          // Cool crystalline tint matching Glide's thick glass look in docs/materials.png
          const toneBase = quantizedTone * 188 + (1 - quantizedTone) * 238
          const r = toneBase + 38 * rimLift + 32 * caustic - 34 * depthShade
          const gr = toneBase + 43 * rimLift + 36 * caustic - 30 * depthShade
          const b = toneBase + 52 * rimLift + 42 * caustic - 20 * depthShade
          const alpha = clamp((quantizedTone * 0.36 + (1 - quantizedTone) * 0.54) + baseLift * 0.28 + rimLift * 0.52 + caustic * 0.32, 0.2, 0.94)
          out[0] = r
          out[1] = gr
          out[2] = b
          out[3] = alpha * 255
        }
      )

      if (!shaded) {
        const bodyGrad = ctx.createLinearGradient(minX, minY, maxX, maxY)
        bodyGrad.addColorStop(0, 'rgba(240, 246, 255, 0.62)')
        bodyGrad.addColorStop(0.5, 'rgba(210, 222, 236, 0.26)')
        bodyGrad.addColorStop(1, 'rgba(232, 240, 250, 0.52)')
        this.tracePath(ctx, edge)
        ctx.fillStyle = bodyGrad
        ctx.fill()
      }

      const r = size / 2 + 1
      const dx = Math.cos(turn) * r
      const dy = Math.sin(turn) * r

      ctx.save()
      this.tracePath(ctx, edge)
      ctx.clip()

      // Light gathers on the far edge opposite the specular highlight
      const farR = Math.max(0.1, 8.5 * scale)
      const farGrad = ctx.createRadialGradient(cx + dx * 0.45, cy + dy * 0.45, 0, cx + dx * 0.45, cy + dy * 0.45, farR)
      farGrad.addColorStop(0, 'rgba(255, 255, 255, 0.38)')
      farGrad.addColorStop(1, 'rgba(255, 255, 255, 0)')
      this.tracePath(ctx, edge)
      ctx.fillStyle = farGrad
      ctx.fill()

      drawShine(6.5, 0.62)

      // Crisp specular liquid-glass inner rim
      const rimGrad = ctx.createLinearGradient(cx - dx, cy - dy, cx + dx, cy + dy)
      rimGrad.addColorStop(0, 'rgba(255, 255, 255, 0.96)')
      rimGrad.addColorStop(0.32, 'rgba(240, 248, 255, 0.42)')
      rimGrad.addColorStop(0.65, 'rgba(220, 232, 245, 0.22)')
      rimGrad.addColorStop(1, 'rgba(255, 255, 255, 0.92)')
      this.tracePath(ctx, edge)
      ctx.strokeStyle = rimGrad
      ctx.lineWidth = 2.1 * scale
      ctx.stroke()

      ctx.restore()

      // Subtle crisp outer rim that remains legible on both dark and light surfaces
      this.tracePath(ctx, edge)
      ctx.strokeStyle = cssRgba(mixColor(rgba(28, 34, 44, 0.64), rgba(20, 24, 34, 0.56), t))
      ctx.lineWidth = 0.85 * scale
      ctx.stroke()
    }

    ctx.restore()
    this.drawSigns(ctx, g, at, look)
    ctx.globalAlpha = prevAlpha
  }
}
