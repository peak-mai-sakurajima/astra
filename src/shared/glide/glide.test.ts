import assert from 'node:assert/strict'
import test from 'node:test'
import {
  breath,
  computeFeel,
  dotStrength,
  GlideEngine,
  ShakeDetector,
  SHAPE_ALIAS,
  SHAPE_ARROW,
  SHAPE_COLUMN,
  SHAPE_CROSS,
  SHAPE_DROP,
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
  type FeelParams,
  type GlideInput
} from './engine.ts'
import {
  computeBendSample,
  computeShades,
  GlideArtist,
  mapCssCursorToShape,
  OUTLINE_POINTS,
  sampleChromeColor
} from './shapes.ts'
import {
  DEFAULT_GLIDE_PREFS,
  hexToNumber,
  normalizeGlidePrefs,
  normalizeHexColor
} from './types.ts'
import {
  compareCursorRuleRank,
  computeSelectorSpecificity,
  parseCssColorToRgba,
  resolveAppRegionDrag,
  splitSelectorList
} from './dom.ts'
import { GlideBadgeTag, GlideEffects } from './fx.ts'

function makeInput(x: number, overrides: Partial<GlideInput> = {}): GlideInput {
  return {
    x,
    y: 0,
    clicked: false,
    held: false,
    shape: SHAPE_ARROW,
    scale: 1,
    calm: false,
    exact: false,
    size: 1,
    dark: false,
    ...overrides
  }
}

function runFlick(feel: FeelParams, dt: number): { engine: GlideEngine; overshoot: number } {
  const engine = new GlideEngine(0, 0)
  let t = 0
  let maxX = 0
  while (t < 2.5) {
    const u = Math.min(1, t / 0.18)
    engine.step(makeInput(400 * u * u * (3 - 2 * u)), feel, dt)
    maxX = Math.max(maxX, engine.x.x)
    t += dt
  }
  return { engine, overshoot: maxX - 400 }
}

test('every feel and material lands on the real cursor and sleeps at 30/60/144/360 Hz', () => {
  for (let f = 0; f < 3; f += 1) {
    for (let m = 0; m < 6; m += 1) {
      for (const hz of [30, 60, 144, 360]) {
        const { engine } = runFlick(computeFeel(f, m, true, 1), 1 / hz)
        assert.ok(
          Math.abs(engine.x.x - 400) < 0.05,
          `feel ${f} material ${m} at ${hz} Hz ended at ${engine.x.x}`
        )
        assert.equal(engine.atRest(), true, `feel ${f} material ${m} still moving at ${hz} Hz`)
      }
    }
  }
})

test('feels are clearly distinct in overshoot', () => {
  const overshoots = [0, 1, 2].map((f) => runFlick(computeFeel(f, 0, true, 1), 1 / 144).overshoot)
  assert.ok(overshoots[0] < 1.5, `crisp overshoot too high: ${overshoots[0]}`)
  assert.ok(overshoots[1] < 10.0, `smooth overshoot too high: ${overshoots[1]}`)
  assert.ok(overshoots[2] > 12.0, `liquid overshoot too low: ${overshoots[2]}`)
})

test('strength scales lag from zero to heavy glide', () => {
  const trailAt = (strength: number): number => {
    const g = new GlideEngine(0, 0)
    const feel = computeFeel(1, 0, true, strength)
    for (let n = 0; n < 12; n += 1) {
      g.step(makeInput(n * 40), feel, 1 / 144)
    }
    return 440 - g.x.x
  }
  assert.equal(trailAt(0), 0)
  assert.ok(trailAt(0.25) < trailAt(1) * 0.6)
  assert.ok(trailAt(2) > trailAt(1) * 1.2)
})

test('breathing starts and ends softly', () => {
  assert.equal(breath(1), 0)
  assert.equal(breath(2), 0)
  assert.equal(breath(62), 0)
  assert.equal(breath(1e6), 0)
  assert.ok(Math.abs(breath(4) - 0.04) < 1e-9)
  assert.ok(breath(61.99) < 0.001)
})

test('click snaps cursor onto target', () => {
  for (const hz of [30, 60, 144]) {
    const g = new GlideEngine(0, 0)
    const feel = computeFeel(2, 0, true, 1)
    let clicked = true
    const steps = Math.ceil(0.06 * hz)
    for (let i = 0; i < steps; i += 1) {
      g.step(makeInput(60, { clicked, held: true }), feel, 1 / hz)
      clicked = false
    }
    assert.ok(Math.abs(g.x.x - 60) < 3, `at ${hz} Hz ended at ${g.x.x}`)
  }
})

test('calm mode follows exactly without lag', () => {
  const g = new GlideEngine(0, 0)
  g.step(makeInput(500, { calm: true }), computeFeel(2, 0, true, 1), 0.016)
  assert.equal(g.x.x, 500)
  assert.equal(g.y.x, 0)
})

test('instant mode pins position while keeping shape stretch springy', () => {
  for (const hz of [30, 60, 165, 360]) {
    const g = new GlideEngine(0, 0)
    const feel = computeFeel(0, 0, true, 1)
    let maxStretch = 0
    for (let n = 0; n < Math.floor(2 * hz); n += 1) {
      const t = n / hz
      const targetX = t < 0.5 ? Math.round(t * 3000) : -800
      g.step(makeInput(targetX, { exact: true }), feel, 1 / hz)
      assert.equal(g.x.x, targetX)
      assert.equal(g.y.x, 0)
      maxStretch = Math.max(maxStretch, g.stretch[0].x)
    }
    assert.ok(maxStretch > 0.1, `expected stretch at ${hz} Hz, got ${maxStretch}`)
    assert.equal(g.atRest(), true)
  }
})

test('hand closes into hold without morphing through droplet', () => {
  const g = new GlideEngine(0, 0)
  const feel = computeFeel(1, 0, true, 1)
  for (let i = 0; i < 200; i += 1) {
    g.step(makeInput(0, { shape: SHAPE_HAND }), feel, 0.007)
  }
  for (let i = 0; i < 200; i += 1) {
    g.step(makeInput(0, { shape: SHAPE_HOLD }), feel, 0.007)
    assert.ok(Math.abs(g.blend[SHAPE_DROP].x) < 0.001)
  }
  assert.equal(g.atRest(), true)
  assert.ok(g.blend[SHAPE_HOLD].x > 0.99)
})

test('fast move that stops dead settles quickly', () => {
  for (const [f, maxMs] of [[0, 120], [1, 250]] as const) {
    for (const hz of [60, 79, 144]) {
      const g = new GlideEngine(0, 0)
      const feel = computeFeel(f, 0, true, 1)
      let t = 0
      let settledMs = Number.POSITIVE_INFINITY
      while (t < 2) {
        const x = t < 0.5 ? 3000 * t : 1500
        g.step(makeInput(x), feel, 1 / hz)
        t += 1 / hz
        if (t >= 0.5 && Math.abs(g.x.x - 1500) < 1) {
          settledMs = (t - 0.5) * 1000
          break
        }
      }
      assert.ok(settledMs < maxMs, `feel ${f} at ${hz} Hz took ${settledMs.toFixed(1)} ms`)
    }
  }
})

test('only a genuine shake triggers shake-to-find', () => {
  const run = (path: (t: number) => number, dragUntil: number): boolean => {
    const detector = new ShakeDetector()
    let last = 0
    let grew = false
    for (let n = 0; n < 144; n += 1) {
      const t = n / 144
      const x = path(t)
      grew = detector.step(x, Math.abs(x - last) * 144, t < dragUntil, t) || grew
      last = x
    }
    return grew
  }
  assert.equal(run((t) => 150 * Math.sin(t * 50), 0), true)
  assert.equal(run((t) => 150 * Math.sin(t * 50), 1), false)
  assert.equal(run((t) => (t < 0.5 ? 150 * Math.sin(t * 50) : 0), 0.5), false)
  assert.equal(run((t) => 1500 * t, 0), false)
  assert.equal(run((t) => 60 * Math.sin(t * 12), 0), false)
})

test('all 35 outlines contain exactly 90 finite points', () => {
  const artist = new GlideArtist()
  assert.equal(artist.shapes.length, SHAPES_COUNT)
  for (let s = 0; s < SHAPES_COUNT; s += 1) {
    assert.equal(artist.shapes[s].length, OUTLINE_POINTS, `shape ${s} point count`)
    for (const [x, y] of artist.shapes[s]) {
      assert.ok(Number.isFinite(x) && Number.isFinite(y), `shape ${s} has non-finite point`)
    }
  }
})

test('custom clay shades maintain legible contrast across dark and light tints', () => {
  const lum = (c: { r: number; g: number; b: number }): number => c.r * 0.299 + c.g * 0.587 + c.b * 0.114
  for (const tint of [0x44ff44, 0x000000, 0xffffff, 0xff0000, 0x0000ff, 0x800080, 0x808080, 0x3a3a3a]) {
    const s = computeShades(tint)
    assert.ok(Math.abs(lum(s.line) - lum(s.body)) > 38, `contrast too low for #${tint.toString(16)}`)
  }
})

test('dotStrength fades to zero when caught up', () => {
  assert.equal(dotStrength(0), 0)
  assert.equal(dotStrength(3), 0)
  assert.equal(dotStrength(40), 1)
})

test('mapCssCursorToShape maps standard CSS cursor keywords and hold states', () => {
  assert.equal(mapCssCursorToShape('pointer', false), SHAPE_HAND)
  assert.equal(mapCssCursorToShape('pointer', true), SHAPE_HOLD)
  assert.equal(mapCssCursorToShape('text', false), SHAPE_TEXT)
  assert.equal(mapCssCursorToShape('wait', false), SHAPE_LOADER)
  assert.equal(mapCssCursorToShape('ew-resize', false), SHAPE_RESIZE_WE)
  assert.equal(mapCssCursorToShape('ns-resize', false), SHAPE_RESIZE_NS)
  assert.equal(mapCssCursorToShape('nwse-resize', false), SHAPE_RESIZE_NWSE)
  assert.equal(mapCssCursorToShape('nesw-resize', false), SHAPE_RESIZE_NESW)
  assert.equal(mapCssCursorToShape('col-resize', false), SHAPE_COLUMN)
  assert.equal(mapCssCursorToShape('row-resize', false), SHAPE_ROW)
  assert.equal(mapCssCursorToShape('move', false), SHAPE_MOVE)
  assert.equal(mapCssCursorToShape('not-allowed', false), SHAPE_NO)
  assert.equal(mapCssCursorToShape('crosshair', false), SHAPE_CROSS)
  assert.equal(mapCssCursorToShape('help', false), SHAPE_HELP)
  assert.equal(mapCssCursorToShape('zoom-in', false), SHAPE_ZOOM_IN)
  assert.equal(mapCssCursorToShape('zoom-out', false), SHAPE_ZOOM_OUT)
  assert.equal(mapCssCursorToShape('grab', false), SHAPE_OPEN)
  assert.equal(mapCssCursorToShape('grab', true), SHAPE_GRAB)
  assert.equal(mapCssCursorToShape('grabbing', false), SHAPE_GRAB)
  assert.equal(mapCssCursorToShape('alias', false), SHAPE_ALIAS)
  assert.equal(mapCssCursorToShape('auto', false, 'INPUT'), SHAPE_TEXT)
  assert.equal(mapCssCursorToShape('auto', false, 'BUTTON'), SHAPE_HAND)
  assert.equal(mapCssCursorToShape('auto', false, 'DIV'), SHAPE_ARROW)
})

test('normalizeGlidePrefs clamps out-of-range and damaged values safely', () => {
  assert.deepEqual(normalizeGlidePrefs(null), DEFAULT_GLIDE_PREFS)
  const clamped = normalizeGlidePrefs({
    enabled: 'yes',
    material: 'lava',
    feel: 'bouncing',
    customColor: 'not-hex',
    sizePercent: 9999,
    strengthPercent: -50,
    drops: true
  })
  assert.equal(clamped.enabled, true)
  assert.equal(clamped.material, 'glass')
  assert.equal(clamped.feel, 'smooth')
  assert.equal(clamped.customColor, DEFAULT_GLIDE_PREFS.customColor)
  assert.equal(clamped.sizePercent, 300)
  assert.equal(clamped.strengthPercent, 0)
  assert.equal(clamped.drops, true)
  assert.equal(normalizeHexColor('44FF44'), '#44ff44')
  assert.equal(hexToNumber('#c1dcc1'), 0xc1dcc1)
})

test('parseCssColorToRgba supports rgb, rgba, and Chromium color(srgb) from color-mix()', () => {
  assert.deepEqual(parseCssColorToRgba('rgb(16, 32, 64)'), [16, 32, 64, 1])
  assert.deepEqual(parseCssColorToRgba('rgba(255, 128, 0, 0.5)'), [255, 128, 0, 0.5])
  assert.deepEqual(parseCssColorToRgba('rgb(100% 50% 0% / 50%)'), [255, 127.5, 0, 0.5])
  const srgb = parseCssColorToRgba('color(srgb 0.083573 0.083573 0.0989107 / 0.9)')
  assert.ok(srgb)
  assert.ok(Math.abs(srgb[0] - 0.083573 * 255) < 0.01)
  assert.ok(Math.abs(srgb[2] - 0.0989107 * 255) < 0.01)
  assert.equal(srgb[3], 0.9)
  assert.equal(parseCssColorToRgba('transparent'), null)
  assert.equal(parseCssColorToRgba('not-a-color'), null)
})

test('resolveAppRegionDrag respects nearest explicit no-drag over ancestor drag', () => {
  assert.equal(resolveAppRegionDrag(['drag']), true)
  assert.equal(resolveAppRegionDrag(['none', 'drag']), true)
  assert.equal(resolveAppRegionDrag(['no-drag', 'drag']), false)
  assert.equal(resolveAppRegionDrag(['none', 'no-drag', 'drag']), false)
  assert.equal(resolveAppRegionDrag(['none', 'none']), false)
  assert.equal(resolveAppRegionDrag([]), false)
})

test('GlideEngine resetPosition clears velocity, stretch, lean, and history on re-entry', () => {
  const g = new GlideEngine(0, 0)
  const feel = computeFeel(1, 0, true, 1)
  for (let i = 1; i <= 20; i += 1) {
    g.step(makeInput(i * 40), feel, 1 / 60)
  }
  assert.ok(g.speed > 100)
  g.resetPosition(750, 420)
  assert.equal(g.x.x, 750)
  assert.equal(g.y.x, 420)
  assert.equal(g.x.v, 0)
  assert.equal(g.y.v, 0)
  assert.equal(g.stretch[0].x, 0)
  assert.equal(g.lean.x, 0)
  assert.equal(g.speed, 0)
  g.step(makeInput(750, { y: 420 }), feel, 1 / 60)
  assert.equal(g.speed, 0)
  assert.equal(Math.abs(g.x.x - 750) < 0.001, true)
})

test('normalizeGlidePrefs validates toneMode, shadow, and opacityPercent', () => {
  const out = normalizeGlidePrefs({
    toneMode: 'neon',
    shadow: 'yes',
    opacityPercent: 10
  })
  assert.equal(out.toneMode, 'auto')
  assert.equal(out.shadow, true)
  assert.equal(out.opacityPercent, 40)

  const valid = normalizeGlidePrefs({
    toneMode: 'dark',
    shadow: false,
    opacityPercent: 85
  })
  assert.equal(valid.toneMode, 'dark')
  assert.equal(valid.shadow, false)
  assert.equal(valid.opacityPercent, 85)
})

test('computeBendSample bends only near the edge and sampleChromeColor returns valid RGB bands', () => {
  const square: Array<[number, number]> = []
  for (let i = 0; i < OUTLINE_POINTS; i += 1) {
    const u = (i / OUTLINE_POINTS) * 4
    const side = Math.floor(u)
    const f = (u - side) * 60
    if (side === 0) square.push([f, 0])
    else if (side === 1) square.push([60, f])
    else if (side === 2) square.push([60 - f, 60])
    else square.push([0, 60 - f])
  }
  const [cx, cy] = computeBendSample(30, 30, square, 7.5)
  assert.equal(cx, 0)
  assert.equal(Math.abs(cy), 0)

  const [ex, ey] = computeBendSample(58, 30, square, 7.5)
  assert.ok(ex > 0.25 && Math.abs(ey) < 0.05, `expected rightward bevel normal, got ${ex}, ${ey}`)

  const darkBand = sampleChromeColor(-0.72)
  const brightBand = sampleChromeColor(0.8)
  assert.ok(brightBand[0] > darkBand[0] && brightBand[1] > darkBand[1] && brightBand[2] > darkBand[2])
})

test('GlideEffects and GlideBadgeTag report dirty bounds covering active effects and shrinking badges', () => {
  const fx = new GlideEffects()
  assert.equal(fx.getDirtyBounds(1), null)
  fx.click(120, 240, 1)
  fx.drag(150, 260, 1)
  const bounds = fx.getDirtyBounds(1.05, 1)
  assert.ok(bounds !== null)
  assert.ok(bounds[0] <= 120 - 40 && bounds[2] >= 150 + 8)
  assert.ok(bounds[1] <= 240 - 40 && bounds[3] >= 260 + 8)
  fx.clear()
  assert.equal(fx.getDirtyBounds(2), null)

  const tag = new GlideBadgeTag(300, 400)
  assert.equal(tag.getDirtyBounds(1, 1), null)
  tag.step(300, 400, ['Copied', 'Typing'], false, false, false, 0.016, (t) => t.length * 10)
  const wideBounds = tag.getDirtyBounds(1, 1)
  assert.ok(wideBounds !== null)
  // Pop past 0.3 so width springs from the wide value when label shrinks.
  for (let i = 0; i < 40; i += 1) {
    tag.step(300, 400, ['Copied', 'Typing'], false, false, false, 0.016, (t) => t.length * 10)
  }
  tag.step(300, 400, ['Caps'], false, false, false, 0.016, (t) => t.length * 10)
  const shrinkingBounds = tag.getDirtyBounds(1, 1)
  assert.ok(shrinkingBounds !== null)
  assert.ok(
    shrinkingBounds[2] - shrinkingBounds[0] >= wideBounds[2] - wideBounds[0] - 8,
    `shrinking dirty rect must cover in-flight width, got ${shrinkingBounds} vs ${wideBounds}`
  )
})

test('GlideArtist SDF LRU cache hits during full 60-frame sweeps, breathing, morphs, and shape round-trips', () => {
  const prevDocument = (globalThis as any).document
  let getImageDataCalls = 0
  let putImageDataCalls = 0
  let drawImageCalls = 0
  let transformCalls = 0
  const makeMockCtx = () => ({
    globalAlpha: 1,
    lineJoin: 'round',
    lineCap: 'round',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    shadowColor: '',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    save() {},
    restore() {},
    scale() {},
    transform() {
      transformCalls += 1
    },
    beginPath() {},
    moveTo() {},
    lineTo() {},
    rect() {},
    closePath() {},
    clip() {},
    fill() {},
    stroke() {},
    clearRect() {},
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
    getImageData: (_x: number, _y: number, w: number, h: number) => {
      getImageDataCalls += 1
      const data = new Uint8ClampedArray(w * h * 4)
      for (let i = 3; i < data.length; i += 4) data[i] = 255
      return { data, width: w, height: h }
    },
    putImageData: () => {
      putImageDataCalls += 1
    },
    drawImage: () => {
      drawImageCalls += 1
    }
  })

  ;(globalThis as any).document = {
    createElement: () => ({
      width: 0,
      height: 0,
      getContext: () => makeMockCtx()
    })
  }
  try {
    // Realistic 60-frame moving sweep with stretch=true for both glass (0) and metal (1).
    for (const mat of [0, 1]) {
      getImageDataCalls = 0
      putImageDataCalls = 0
      drawImageCalls = 0
      transformCalls = 0
      const artist = new GlideArtist()
      const targetCtx = makeMockCtx() as unknown as CanvasRenderingContext2D
      const g = new GlideEngine(100, 100)
      g.wear(SHAPE_ARROW)
      g.tone.x = 1
      const feel = computeFeel(1, mat, true, 1)
      for (let i = 1; i <= 60; i += 1) {
        const x = 100 + i * 12
        const y = 100 + Math.sin(i * 0.15) * 80
        g.step(makeInput(x, { y, dark: true }), feel, 1 / 60)
        artist.drawCursor(targetCtx, g, [g.x.x, g.y.x], { material: mat, tint: 0, scale: 0.84, time: i / 60, shadow: true })
      }
      assert.equal(getImageDataCalls, 1, `material ${mat} sweep must bake SDF only once`)
      assert.equal(putImageDataCalls, 1, `material ${mat} sweep must upload bitmap only once`)
      assert.equal(drawImageCalls, 60, `material ${mat} sweep must blit every frame`)
      assert.equal(transformCalls, 60, `material ${mat} sweep must apply affine transform per frame`)

      // Idle breathing (0.84 -> 0.8736) stays inside the same scale bucket.
      artist.drawCursor(targetCtx, g, [g.x.x, g.y.x], { material: mat, tint: 0, scale: 0.8736, time: 3, shadow: true })
      assert.equal(getImageDataCalls, 1, `material ${mat} breathing must reuse cached bitmap`)

      // Switching arrow -> hand -> arrow hits the LRU cache on return to arrow.
      g.wear(SHAPE_HAND)
      artist.drawCursor(targetCtx, g, [g.x.x, g.y.x], { material: mat, tint: 0, scale: 0.84, time: 3.1, shadow: true })
      assert.equal(getImageDataCalls, 2)
      g.wear(SHAPE_ARROW)
      artist.drawCursor(targetCtx, g, [g.x.x, g.y.x], { material: mat, tint: 0, scale: 0.84, time: 3.2, shadow: true })
      assert.equal(getImageDataCalls, 2, `material ${mat} returning to arrow must hit LRU cache`)

      // Mid-morph skips getImageData readback entirely (gradient fallback).
      g.blend[SHAPE_ARROW].x = 0.5
      g.blend[SHAPE_HAND].x = 0.5
      artist.drawCursor(targetCtx, g, [g.x.x, g.y.x], { material: mat, tint: 0, scale: 0.84, time: 3.3, shadow: true })
      assert.equal(getImageDataCalls, 2, `material ${mat} mid-morph must not trigger getImageData stall`)

      // Large scale change bakes a fresh crisp bitmap.
      g.wear(SHAPE_ARROW)
      artist.drawCursor(targetCtx, g, [g.x.x, g.y.x], { material: mat, tint: 0, scale: 1.6, time: 3.4, shadow: true })
      assert.equal(getImageDataCalls, 3, `material ${mat} large scale change must re-bake SDF bitmap`)
    }
  } finally {
    ;(globalThis as any).document = prevDocument
  }
})

test('CSS selector helpers split nested commas and rank specificity/importance correctly', () => {
  assert.deepEqual(
    splitSelectorList('.a, :is(.b, .c), [data-x="1,2"], .d'),
    ['.a', ':is(.b, .c)', '[data-x="1,2"]', '.d']
  )
  assert.ok(computeSelectorSpecificity('#id') > computeSelectorSpecificity('.btn:disabled'))
  assert.ok(computeSelectorSpecificity('.btn:disabled') > computeSelectorSpecificity('button.btn'))
  assert.ok(computeSelectorSpecificity('button.btn') > computeSelectorSpecificity('.btn'))
  assert.equal(computeSelectorSpecificity(':where(.foo, #bar)'), 0)

  const rules = [
    { selector: '.btn', cursor: 'pointer', important: false, specScore: computeSelectorSpecificity('.btn'), order: 1, mediaText: '' },
    { selector: '.btn:disabled', cursor: 'not-allowed', important: false, specScore: computeSelectorSpecificity('.btn:disabled'), order: 2, mediaText: '' },
    { selector: '.btn', cursor: 'grab', important: true, specScore: computeSelectorSpecificity('.btn'), order: 0, mediaText: '' }
  ].sort(compareCursorRuleRank)
  assert.equal(rules[0].cursor, 'grab')
  assert.equal(rules[1].cursor, 'not-allowed')
  assert.equal(rules[2].cursor, 'pointer')
})

test('compareCursorRuleRank respects CSS Cascade @layer precedence for normal and !important rules', () => {
  const ranked = [
    { selector: '#a', cursor: 'help', important: false, specScore: computeSelectorSpecificity('#a'), order: 10, mediaText: '', layerOrder: 0 },
    { selector: '.b', cursor: 'pointer', important: false, specScore: computeSelectorSpecificity('.b'), order: 1, mediaText: '', layerOrder: 1 },
    { selector: 'div', cursor: 'text', important: false, specScore: computeSelectorSpecificity('div'), order: 0, mediaText: '' },
    { selector: 'div', cursor: 'wait', important: true, specScore: computeSelectorSpecificity('div'), order: 0, mediaText: '', layerOrder: 0 },
    { selector: '#a', cursor: 'move', important: true, specScore: computeSelectorSpecificity('#a'), order: 5, mediaText: '', layerOrder: 1 },
    { selector: '#a', cursor: 'grab', important: true, specScore: computeSelectorSpecificity('#a'), order: 9, mediaText: '' }
  ].sort(compareCursorRuleRank)
  assert.deepEqual(
    ranked.map((r) => r.cursor),
    ['wait', 'move', 'grab', 'text', 'pointer', 'help']
  )
})

test('GlideEffects scroll bead dirty bounds include shadow margin at small show values', () => {
  const fx = new GlideEffects()
  fx.scroll(120)
  // Step once with small dt so scrollShow.x rises just past 0.05.
  fx.step(1, 0.02, 200, 300)
  const bounds = fx.getDirtyBounds(1, 1)
  assert.ok(bounds !== null, 'expected scroll bead dirty bounds when show >= 0.05')
  assert.ok(bounds[0] <= 200 - 15 && bounds[2] >= 200 + 15, `expected horizontal shadow margin, got ${bounds}`)
  assert.ok(bounds[1] <= 300 - 15 && bounds[3] >= 300 + 18, `expected vertical shadow margin, got ${bounds}`)
})

test('GlideArtist metal bitmap cache does not rebake when surface tone changes', () => {
  const prevDocument = (globalThis as any).document
  let getImageDataCalls = 0
  const makeMockCtx = () => ({
    globalAlpha: 1,
    lineJoin: 'round',
    lineCap: 'round',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    shadowColor: '',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    save() {},
    restore() {},
    scale() {},
    transform() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    rect() {},
    closePath() {},
    clip() {},
    fill() {},
    stroke() {},
    clearRect() {},
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
    getImageData: (_x: number, _y: number, w: number, h: number) => {
      getImageDataCalls += 1
      const data = new Uint8ClampedArray(w * h * 4)
      for (let i = 3; i < data.length; i += 4) data[i] = 255
      return { data, width: w, height: h }
    },
    putImageData() {},
    drawImage() {}
  })
  ;(globalThis as any).document = {
    createElement: () => ({
      width: 0,
      height: 0,
      getContext: () => makeMockCtx()
    })
  }
  try {
    const artist = new GlideArtist()
    const targetCtx = makeMockCtx() as unknown as CanvasRenderingContext2D
    const g = new GlideEngine(100, 100)
    g.wear(SHAPE_ARROW)
    for (const tone of [0, 0.25, 0.5, 0.75, 1]) {
      g.tone.x = tone
      artist.drawCursor(targetCtx, g, [100, 100], { material: 1, tint: 0, scale: 0.84, time: 0, shadow: true })
    }
    assert.equal(getImageDataCalls, 1, 'metal cursor must reuse single cached bevel bitmap across all tones')
  } finally {
    ;(globalThis as any).document = prevDocument
  }
})
