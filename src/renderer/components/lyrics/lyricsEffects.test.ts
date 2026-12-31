import assert from 'node:assert/strict'
import test from 'node:test'
import { LyricsEffects, threadCurveValue, type LyricsEffectsSettings } from './lyricsEffects.ts'
import type { LineData } from '../../vendor/braccato/core/index.js'

interface MockStyleMap {
  values: Map<string, string>
  setProperty: (name: string, value: string, priority?: string) => void
  removeProperty: (name: string) => void
  getPropertyValue: (name: string) => string
}

function createMockElement(tagName = 'div', classes: string[] = []): any {
  const attrs = new Map<string, string>()
  const styleValues = new Map<string, string>()
  const style: MockStyleMap = {
    values: styleValues,
    setProperty(name: string, value: string) {
      styleValues.set(name, value)
    },
    removeProperty(name: string) {
      styleValues.delete(name)
    },
    getPropertyValue(name: string) {
      return styleValues.get(name) ?? ''
    }
  }
  const classSet = new Set(classes)
  const el: any = {
    tagName: tagName.toUpperCase(),
    isConnected: true,
    parentElement: null,
    children: [],
    dataset: {},
    style,
    animateCalls: 0,
    width: 0,
    height: 0,
    get className() {
      return Array.from(classSet).join(' ')
    },
    set className(val: string) {
      classSet.clear()
      for (const token of val.split(/\s+/).filter(Boolean)) classSet.add(token)
    },
    classList: {
      contains: (cls: string) => classSet.has(cls),
      add: (...cls: string[]) => cls.forEach((c) => classSet.add(c)),
      remove: (...cls: string[]) => cls.forEach((c) => classSet.delete(c))
    },
    setAttribute(name: string, value: string) {
      attrs.set(name, value)
    },
    getAttribute(name: string) {
      return attrs.get(name) ?? null
    },
    hasAttribute(name: string) {
      return attrs.has(name)
    },
    removeAttribute(name: string) {
      attrs.delete(name)
    },
    appendChild(child: any) {
      child.parentElement = el
      el.children.push(child)
      return child
    },
    remove() {
      el.isConnected = false
      el.parentElement = null
    },
    closest() {
      return null
    },
    querySelectorAll() {
      return []
    },
    getBoundingClientRect() {
      return { left: 10, top: 10, right: 90, bottom: 34, width: 80, height: 24 }
    },
    getContext() {
      return {
        globalAlpha: 1,
        lineWidth: 1,
        lineCap: 'round',
        lineJoin: 'round',
        strokeStyle: '',
        fillStyle: '',
        setTransform() {},
        clearRect() {},
        save() {},
        restore() {},
        beginPath() {},
        moveTo() {},
        lineTo() {},
        bezierCurveTo() {},
        stroke() {},
        arc() {},
        fill() {}
      }
    },
    animate() {
      el.animateCalls += 1
      return {}
    }
  }
  return el
}

const DEFAULT_SETTINGS: LyricsEffectsSettings = {
  sustainedVocalEnabled: true,
  sustainedVocalThresholdMs: 650,
  sustainedVocalGoldenThresholdMs: 1500,
  lyricThreadEnabled: true,
  lyricThreadParticlesEnabled: true,
  threadWordHitEnabled: true
}

function withMockDom(fn: () => void): void {
  const prevWindow = (globalThis as any).window
  const prevDocument = (globalThis as any).document
  const prevHTMLElement = (globalThis as any).HTMLElement
  ;(globalThis as any).HTMLElement = class {}
  ;(globalThis as any).window = {
    devicePixelRatio: 1,
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis)
  }
  ;(globalThis as any).document = {
    createElement: (tag: string) => createMockElement(tag)
  }
  try {
    fn()
  } finally {
    ;(globalThis as any).window = prevWindow
    ;(globalThis as any).document = prevDocument
    ;(globalThis as any).HTMLElement = prevHTMLElement
  }
}

test('sustained vocal emphasis sets attributes and clears cleanly when paused or reset', () => {
  withMockDom(() => {
    const container = createMockElement('div', ['braccato-lyrics'])
    const prevLineEl = createMockElement('div', ['blyrics--line'])
    const lineEl = createMockElement('div', ['blyrics--line', 'blyrics--active'])
    const nextLineEl = createMockElement('div', ['blyrics--line'])
    const w0 = createMockElement('span', ['blyrics--word'])
    const h0 = createMockElement('span', ['blyrics--word', 'blyrics-word-highlight'])
    const w1 = createMockElement('span', ['blyrics--word'])
    const h1 = createMockElement('span', ['blyrics--word', 'blyrics-word-highlight'])

    const lines: LineData[] = [
      {
        lyricElement: prevLineEl,
        time: 0,
        duration: 1,
        parts: [],
        isScrolled: false,
        isSelected: false,
        isAnimating: false,
        animations: [],
        decorations: new Map()
      } as unknown as LineData,
      {
        lyricElement: lineEl,
        time: 1,
        duration: 4,
        parts: [
          { lyricElement: w0, highlightElement: h0, time: 1, duration: 0.4, wobbleElements: [] },
          { lyricElement: w1, highlightElement: h1, time: 1.5, duration: 2.0, wobbleElements: [] }
        ],
        isScrolled: false,
        isSelected: true,
        isAnimating: true,
        animations: [],
        decorations: new Map()
      } as unknown as LineData,
      {
        lyricElement: nextLineEl,
        time: 5,
        duration: 2,
        parts: [],
        isScrolled: false,
        isSelected: false,
        isAnimating: false,
        animations: [],
        decorations: new Map()
      } as unknown as LineData
    ]

    const effects = new LyricsEffects({
      getLines: () => lines,
      getContainer: () => container,
      getSettings: () => ({ ...DEFAULT_SETTINGS, lyricThreadEnabled: false }),
      prefersReducedMotion: () => false
    })

    // Mid held note (duration 2.0s >= 0.65s threshold)
    effects.tick(2.4, true)
    assert.equal(w1.getAttribute('data-sustained-vocal'), 'active')
    assert.equal(h1.getAttribute('data-sustained-vocal'), 'active')
    assert.notEqual(w1.style.getPropertyValue('text-shadow'), 'none')
    assert.ok(w1.style.getPropertyValue('text-shadow').includes('rgba('))
    assert.equal(h1.style.getPropertyValue('text-shadow'), 'none')
    assert.equal(w0.getAttribute('data-sustained-neighbor'), 'true')
    assert.equal(prevLineEl.getAttribute('data-sustained-displaced'), 'above')
    assert.equal(nextLineEl.getAttribute('data-sustained-displaced'), 'below')

    // Pausing releases inline sustained styles
    effects.tick(2.4, false)
    assert.equal(w1.getAttribute('data-sustained-vocal'), null)
    assert.equal(w0.getAttribute('data-sustained-neighbor'), null)
    assert.equal(prevLineEl.getAttribute('data-sustained-displaced'), null)
    assert.equal(nextLineEl.getAttribute('data-sustained-displaced'), null)

    effects.destroy()
  })
})

test('lyric thread performs DOM measurements once per active part without thrashing and draws canvas', () => {
  withMockDom(() => {
    const container = createMockElement('div', ['braccato-lyrics'])
    let rectCalls = 0
    const wordEl = createMockElement('span', ['blyrics--word'])
    const highlightEl = createMockElement('span', ['blyrics--word', 'blyrics-word-highlight'])
    wordEl.getBoundingClientRect = () => {
      rectCalls += 1
      return { left: 40, top: 20, right: 120, bottom: 44, width: 80, height: 24 }
    }
    const lineEl = createMockElement('div', ['blyrics--line', 'blyrics--active'])

    const lines: LineData[] = [
      {
        lyricElement: lineEl,
        time: 1,
        duration: 3,
        parts: [
          { lyricElement: wordEl, highlightElement: highlightEl, time: 1, duration: 0.4, wobbleElements: [] }
        ],
        isScrolled: false,
        isSelected: true,
        isAnimating: true,
        animations: [],
        decorations: new Map()
      } as unknown as LineData
    ]

    const effects = new LyricsEffects({
      getLines: () => lines,
      getContainer: () => container,
      getSettings: () => DEFAULT_SETTINGS,
      prefersReducedMotion: () => false
    })

    // Non-sustained word (duration 0.4s < 0.65s threshold) triggers WAAPI hit pulse + thread canvas
    effects.tick(1.2, true)
    assert.equal(rectCalls, 1)
    assert.equal(container.children.length, 1)
    assert.equal(container.children[0].className, 'braccato-thread-canvas')
    assert.equal(wordEl.getAttribute('data-thread-hit'), 'active')
    assert.equal(wordEl.animateCalls, 1)

    // Subsequent frame does not re-trigger wordHit on same word
    effects.tick(1.3, true)
    assert.equal(wordEl.animateCalls, 1)

    // Large seek jump resets word hit state
    effects.tick(4.5, true)
    effects.tick(1.2, true)
    assert.equal(wordEl.animateCalls, 2)

    effects.destroy()
  })
})

test('pronunciation lead scales paired romanized highlight element in lockstep without shadow', () => {
  withMockDom(() => {
    const container = createMockElement('div', ['braccato-lyrics'])
    container.setAttribute('data-pronunciation-lead', 'true')
    const lineEl = createMockElement('div', ['blyrics--line', 'blyrics--active'])
    lineEl.setAttribute('data-pronunciation-lead', 'true')
    const romLine = createMockElement('div', ['blyrics--romanized'])
    Object.setPrototypeOf(romLine, (globalThis as any).HTMLElement.prototype)
    const romBase = createMockElement('span', ['blyrics--word'])
    const romHighlight = createMockElement('span', ['blyrics--word', 'blyrics-word-highlight'])
    romLine.querySelectorAll = (selector: string) => {
      if (selector === '.blyrics--word:not(.blyrics-word-highlight)') return [romBase]
      if (selector === '.blyrics-word-highlight') return [romHighlight]
      return []
    }
    lineEl.appendChild(romLine)

    const w0 = createMockElement('span', ['blyrics--word'])
    const h0 = createMockElement('span', ['blyrics--word', 'blyrics-word-highlight'])
    const lines: LineData[] = [{
      lyricElement: lineEl,
      time: 1,
      duration: 3,
      parts: [{ lyricElement: w0, highlightElement: h0, time: 1, duration: 2.0, wobbleElements: [] }],
      isScrolled: false,
      isSelected: true,
      isAnimating: true,
      animations: [],
      decorations: new Map()
    } as unknown as LineData]

    const effects = new LyricsEffects({
      getLines: () => lines,
      getContainer: () => container,
      getSettings: () => ({ ...DEFAULT_SETTINGS, lyricThreadEnabled: false }),
      prefersReducedMotion: () => false
    })

    effects.tick(2.0, true)
    assert.equal(romBase.getAttribute('data-sustained-vocal'), 'active')
    assert.equal(romHighlight.getAttribute('data-sustained-vocal'), 'active')
    assert.equal(romHighlight.style.getPropertyValue('transform'), romBase.style.getPropertyValue('transform'))
    assert.ok(romBase.style.getPropertyValue('text-shadow').includes('rgba('))
    assert.equal(romHighlight.style.getPropertyValue('text-shadow'), 'none')
    effects.destroy()
  })
})

test('exports catmullRom curve interpolation helper', () => {
  assert.equal(threadCurveValue(0, 10, 20, 30, 0), 10)
  assert.equal(threadCurveValue(0, 10, 20, 30, 1), 20)
  assert.equal(threadCurveValue(0, 10, 20, 30, 0.5), 15)
})
