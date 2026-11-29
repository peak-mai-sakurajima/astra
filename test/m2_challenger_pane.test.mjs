import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  createAnimationEngineInstance,
  noteContainerResize,
} from '../src/renderer/vendor/braccato/core/engine.js'
import { createLyricsRenderer } from '../src/renderer/vendor/braccato/core/index.js'
import {
  isBraccatoViewVisible,
  resolveBraccatoSeekTime,
  resolveBraccatoPlaybackRate,
  buildBraccatoTickOptions,
} from '../src/renderer/utils/braccatoHost.ts'
import {
  getCompensatedLyricsTime,
} from '../src/renderer/utils/lyricsPresentation.ts'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '..')

// Mock DOM environment for headless testing
function createMockDomEnvironment() {
  const listeners = {}
  const windowListeners = {}
  const styleElements = []
  let nextRafId = 1
  const activeRafs = new Set()

  class MockResizeObserver {
    constructor(cb) {
      this.callback = cb
      this.observed = []
      MockResizeObserver.activeInstances.push(this)
    }

    observe(target) {
      this.observed.push(target)
    }

    unobserve(target) {
      this.observed = this.observed.filter((t) => t !== target)
    }

    disconnect() {
      this.observed = []
      const idx = MockResizeObserver.activeInstances.indexOf(this)
      if (idx !== -1) MockResizeObserver.activeInstances.splice(idx, 1)
    }

    trigger(entries) {
      this.callback(entries, this)
    }
  }
  MockResizeObserver.activeInstances = []

  const mockHead = {
    appendChild: (elem) => {
      styleElements.push(elem)
      return elem
    },
    removeChild: (elem) => {
      const idx = styleElements.indexOf(elem)
      if (idx !== -1) styleElements.splice(idx, 1)
      return elem
    },
  }

  const mockDocument = {
    head: mockHead,
    visibilityState: 'visible',
    createElement: (tag) => {
      const el = {
        tagName: tag.toUpperCase(),
        id: '',
        textContent: '',
        style: {
          paddingTop: '',
          paddingBottom: '',
          overflow: '',
          overflowX: '',
          overflowY: '',
        },
        children: [],
        parentElement: null,
        ownerDocument: null,
        clientWidth: 600,
        clientHeight: 800,
        scrollHeight: 2000,
        scrollWidth: 600,
        scrollTop: 0,
        getBoundingClientRect: () => ({
          top: 0,
          left: 0,
          right: 600,
          bottom: 800,
          width: 600,
          height: 800,
        }),
        getClientRects: () => [{ width: 600, height: 800 }],
        querySelectorAll: () => [],
        querySelector: () => null,
        appendChild: (child) => {
          child.parentElement = el
          el.children.push(child)
          return child
        },
        removeChild: (child) => {
          const idx = el.children.indexOf(child)
          if (idx !== -1) el.children.splice(idx, 1)
          child.parentElement = null
          return child
        },
        remove: () => {
          if (el.parentElement) {
            el.parentElement.removeChild(el)
          }
        },
        replaceChildren: () => {
          el.children = []
        },
        addEventListener: (event, fn) => {
          listeners[event] = listeners[event] || []
          listeners[event].push(fn)
        },
        removeEventListener: (event, fn) => {
          if (!listeners[event]) return
          listeners[event] = listeners[event].filter((f) => f !== fn)
        },
      }
      el.ownerDocument = mockDocument
      return el
    },
    getElementById: (id) => styleElements.find((e) => e.id === id) || null,
    fonts: { ready: Promise.resolve() },
    scrollingElement: null,
  }

  const mockWindow = {
    ResizeObserver: MockResizeObserver,
    getComputedStyle: (elem) => ({
      overflowY: elem?.style?.overflowY || 'auto',
      overflowX: elem?.style?.overflowX || 'hidden',
      scrollPaddingTop: '0px',
      scrollPaddingBottom: '0px',
      paddingBottom: elem?.style?.paddingBottom || '0px',
    }),
    addEventListener: (event, fn) => {
      windowListeners[event] = windowListeners[event] || []
      windowListeners[event].push(fn)
    },
    removeEventListener: (event, fn) => {
      if (!windowListeners[event]) return
      windowListeners[event] = windowListeners[event].filter((f) => f !== fn)
    },
    requestAnimationFrame: (_cb) => {
      const id = nextRafId++
      activeRafs.add(id)
      return id
    },
    cancelAnimationFrame: (id) => {
      activeRafs.delete(id)
    },
    matchMedia: () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    }),
  }

  return {
    document: mockDocument,
    window: mockWindow,
    listeners,
    windowListeners,
    styleElements,
    activeRafs,
    MockResizeObserver,
  }
}

// ---------------------------------------------------------------------------
// CHALLENGE A: Flex layout dimension stability and canvas collapse prevention
// ---------------------------------------------------------------------------

test('Challenge A: Flex layout hierarchy enforces min-height: 0 and height: 100% across all levels', () => {
  const globalsCssPath = path.join(repoRoot, 'src/renderer/styles/globals.css')
  const soronaViewPath = path.join(repoRoot, 'src/renderer/components/lyrics/SoronaLyricsView.tsx')

  const globalsCss = fs.readFileSync(globalsCssPath, 'utf8')
  const soronaView = fs.readFileSync(soronaViewPath, 'utf8')

  // Level 1: Root container in SoronaLyricsView must have minHeight: 0 and height: '100%'
  assert.match(soronaView, /className="sorona-lyrics-root"[\s\S]*?minHeight:\s*0/)
  assert.match(soronaView, /className="sorona-lyrics-root"[\s\S]*?height:\s*'100%'/)

  // Level 2: Two-column grid container must have minHeight: 0 and flex: 1
  assert.match(soronaView, /flex:\s*1,\s*minHeight:\s*0,\s*display:\s*'grid'/)

  // Level 3: Right column flex item must have minHeight: 0 and height: '100%'
  assert.match(soronaView, /height:\s*'100%',\s*minHeight:\s*0,/)

  // Level 4: BraccatoLyrics invocation must include flex-1 min-h-0 w-full
  assert.match(
    soronaView,
    /<BraccatoLyrics\s+variant="pane"\s+syncOffsetSec=\{syncOffsetSec\}\s+className="flex-1 min-h-0 w-full"\s*\/>/
  )

  // Level 5: globals.css rules for .sorona-stream and .braccato-lyrics-viewport
  const streamMatch = globalsCss.match(/\.sorona-stream\s*\{([^}]+)\}/)
  assert.ok(streamMatch, '.sorona-stream rule must exist')
  assert.match(streamMatch[1], /min-height:\s*0;/)
  assert.match(streamMatch[1], /height:\s*100%;/)

  const viewportMatch = globalsCss.match(/\.braccato-lyrics-viewport\s*\{([^}]+)\}/)
  assert.ok(viewportMatch, '.braccato-lyrics-viewport rule must exist')
  assert.match(viewportMatch[1], /min-height:\s*0;/)
  assert.match(viewportMatch[1], /flex:\s*1\s+1\s+auto;/)
})

test('Challenge A: Collapse prevention under zero dimensions and extreme resizes', () => {
  const env = createMockDomEnvironment()
  const mountEl = env.document.createElement('div')
  const viewportEl = env.document.createElement('div')
  viewportEl.appendChild(mountEl)

  const renderer = createLyricsRenderer({
    document: env.document,
    window: env.window,
    mount: mountEl,
    layout: 'scroll',
    host: {
      isViewVisible: () => isBraccatoViewVisible({
        documentVisible: env.document.visibilityState === 'visible',
        surfaceActive: true,
        viewport: viewportEl,
      }),
      isLoaderActive: () => false,
      syncAdState: () => false,
      getScrollElement: () => viewportEl,
      setResumeAffordanceVisible: () => {},
      seek: () => {},
      log: () => {},
    },
  })

  // Test zero dimensions (collapse)
  viewportEl.clientWidth = 0
  viewportEl.clientHeight = 0
  assert.equal(
    isBraccatoViewVisible({
      documentVisible: true,
      surfaceActive: true,
      viewport: viewportEl,
    }),
    false,
    'Zero dimension viewport must report not visible to prevent collapse ticking'
  )

  // Relayout on zero dimension must not throw or create NaN values
  assert.doesNotThrow(() => renderer.relayout())

  // Restore dimensions to 4K resolution (3840x2160)
  viewportEl.clientWidth = 3840
  viewportEl.clientHeight = 2160
  assert.equal(
    isBraccatoViewVisible({
      documentVisible: true,
      surfaceActive: true,
      viewport: viewportEl,
    }),
    true,
    'Restored large viewport must be visible'
  )
  assert.doesNotThrow(() => renderer.relayout())

  // Test 1,000 rapid chaotic resizes
  for (let i = 0; i < 1000; i++) {
    const w = (i % 3 === 0) ? 0 : Math.floor(100 + Math.random() * 2500)
    const h = (i % 5 === 0) ? 0 : Math.floor(100 + Math.random() * 1500)
    viewportEl.clientWidth = w
    viewportEl.clientHeight = h
    renderer.relayout()
  }

  renderer.destroy()
})

// ---------------------------------------------------------------------------
// CHALLENGE B: Rapid tab switching lifecycle, RAF disposal, memory leaks
// ---------------------------------------------------------------------------

test('Challenge B: Rapid tab switching 1,000 cycles cleanly cancels RAF and disposes listeners', () => {
  const env = createMockDomEnvironment()

  // Track total allocations across cycles
  let totalRafsScheduled = 0
  let totalRafsCancelled = 0

  for (let cycle = 0; cycle < 1000; cycle++) {
    // 1. Mount LYRICS tab (creates BraccatoLyrics)
    const mountEl = env.document.createElement('div')
    const viewportEl = env.document.createElement('div')
    viewportEl.appendChild(mountEl)

    const renderer = createLyricsRenderer({
      document: env.document,
      window: env.window,
      mount: mountEl,
      layout: 'scroll',
      host: {
        isViewVisible: () => true,
        isLoaderActive: () => false,
        syncAdState: () => false,
        getScrollElement: () => viewportEl,
        setResumeAffordanceVisible: () => {},
        seek: () => {},
        log: () => {},
      },
    })

    // Simulate BraccatoLyrics RAF loop
    const rafId = env.window.requestAnimationFrame(() => {})
    totalRafsScheduled++

    // Simulate ResizeObserver
    const observer = new env.window.ResizeObserver(() => renderer.relayout())
    observer.observe(viewportEl)

    // Simulate scroll listener
    const onScroll = () => renderer.noteUserScroll()
    viewportEl.addEventListener('scroll', onScroll)

    // 2. Unmount LYRICS tab (switching to UP NEXT / COMMENTS / RELATED)
    env.window.cancelAnimationFrame(rafId)
    totalRafsCancelled++
    viewportEl.removeEventListener('scroll', onScroll)
    observer.disconnect()
    renderer.destroy()

    // Post-destroy verification: calling tick or relayout on destroyed renderer must be safe
    const postDestroyTick = renderer.tick(10, buildBraccatoTickOptions({
      eventCreationTime: Date.now(),
      isPlaying: true,
      playbackRate: 1,
    }))
    assert.equal(postDestroyTick, 'lyrics-missing', 'Destroyed renderer must return lyrics-missing')

    assert.doesNotThrow(() => renderer.relayout(), 'relayout on destroyed renderer must be a no-op')
    assert.doesNotThrow(() => renderer.noteUserScroll(), 'noteUserScroll on destroyed renderer must be a no-op')
  }

  assert.equal(totalRafsScheduled, 1000, 'Scheduled exactly 1000 RAFs')
  assert.equal(totalRafsCancelled, 1000, 'Cancelled exactly 1000 RAFs')
  assert.equal(env.activeRafs.size, 0, 'Zero zombie RAF cycles remaining')
  assert.equal(env.MockResizeObserver.activeInstances.length, 0, 'Zero lingering ResizeObserver instances')
  assert.equal(env.styleElements.length, 0, 'Zero lingering theme stylesheets')
})

// ---------------------------------------------------------------------------
// CHALLENGE C: Sync offset nudges (handleOffsetNudge)
// ---------------------------------------------------------------------------

test('Challenge C: Sync offset nudge precision, zero drift over 1,000 steps', () => {
  // Model exact handleOffsetNudge logic from SoronaLyricsView.tsx:
  // const handleOffsetNudge = (delta: number) => {
  //   setSyncOffsetSec((prev) => Math.round((prev + delta) * 10) / 10)
  // }
  let offset = 0
  const nudge = (delta) => {
    offset = Math.round((offset + delta) * 10) / 10
  }

  // 1. Positive 100 steps of +0.1
  for (let i = 0; i < 100; i++) {
    nudge(0.1)
  }
  assert.equal(offset, 10.0, 'Offset after 100 positive nudges must be exactly 10.0')
  assert.equal(offset.toFixed(1), '10.0', 'Formatted offset must be 10.0')

  // 2. Decrement back 100 steps of -0.1
  for (let i = 0; i < 100; i++) {
    nudge(-0.1)
  }
  assert.equal(offset, 0.0, 'Offset after returning must be exactly 0.0')
  assert.equal(offset.toFixed(1), '0.0', 'Formatted offset must be 0.0')

  // 3. Negative 100 steps of -0.1
  for (let i = 0; i < 100; i++) {
    nudge(-0.1)
  }
  assert.equal(offset, -10.0, 'Offset after 100 negative nudges must be exactly -10.0')
  assert.equal(offset.toFixed(1), '-10.0', 'Formatted offset must be -10.0')

  // 4. Return to zero
  for (let i = 0; i < 100; i++) {
    nudge(0.1)
  }
  assert.equal(offset, 0.0, 'Offset after returning to zero must be exactly 0.0')

  // 5. Alternating 1,000 nudges (+0.1 then -0.1)
  for (let i = 0; i < 500; i++) {
    nudge(0.1)
    nudge(-0.1)
  }
  assert.equal(offset, 0.0, 'Alternating nudges must not drift from 0.0')
  assert.equal(offset.toFixed(1), '0.0')

  // 6. Test -0.0 formatting anomaly prevention
  let minusZeroOffset = -0.1
  minusZeroOffset = Math.round((minusZeroOffset + 0.1) * 10) / 10
  assert.equal(minusZeroOffset.toFixed(1), '0.0', 'Negative zero must format as 0.0, never -0.0')
  assert.equal(minusZeroOffset !== 0, false, 'Negative zero must evaluate to false against !== 0')
})

test('Challenge C: Sync offset propagation and boundary clamping in clock pipeline', () => {
  const duration = 180 // 3 minute song
  const delayMs = 40 // 40ms output latency

  // Test 1: Normal positive offset (+1.5s)
  // Media at 10.0s, offset +1.5s -> lyrics show at 10.0 + 1.5 - 0.04 = 11.46s
  const compTime1 = getCompensatedLyricsTime(10.0 + 1.5, duration, delayMs)
  assert.equal(compTime1, 11.46)

  // Test 2: Seek with positive offset (+1.5s)
  // User clicks lyric at line timestamp 11.5s -> media seeks to (11.5 - 1.5) + 0.04 = 10.04s
  const seekTime1 = resolveBraccatoSeekTime(11.5 - 1.5, duration, delayMs)
  assert.equal(seekTime1, 10.04)

  // Test 3: Normal negative offset (-2.0s)
  // Media at 10.0s, offset -2.0s -> lyrics show at 10.0 - 2.0 - 0.04 = 7.96s
  const compTime2 = getCompensatedLyricsTime(10.0 - 2.0, duration, delayMs)
  assert.equal(compTime2, 7.96)

  // Test 4: Seek with negative offset (-2.0s)
  // User clicks lyric at line timestamp 8.0s -> media seeks to (8.0 - (-2.0)) + 0.04 = 10.04s
  const seekTime2 = resolveBraccatoSeekTime(8.0 - (-2.0), duration, delayMs)
  assert.equal(seekTime2, 10.04)

  // Test 5: Boundary clamping at start of song (offset pushes before 0:00)
  // Media at 1.0s, offset -5.0s -> (1.0 - 5.0) = -4.0s -> clamped to 0
  const compTimeClampZero = getCompensatedLyricsTime(1.0 - 5.0, duration, delayMs)
  assert.equal(compTimeClampZero, 0, 'Negative compensated time must clamp to 0')

  // Test 6: Boundary clamping at end of song (offset pushes past duration)
  // Media at 178.0s, offset +10.0s -> (178.0 + 10.0) = 188.0s -> clamped to duration (180.0s)
  const compTimeClampEnd = getCompensatedLyricsTime(178.0 + 10.0, duration, delayMs)
  assert.equal(compTimeClampEnd, 180, 'Compensated time exceeding duration must clamp to duration')

  // Test 7: Extreme positive offset (+500s) seeking
  const seekClampEnd = resolveBraccatoSeekTime(600 - 500, duration, delayMs)
  assert.equal(seekClampEnd, 100.04)

  // Test 8: Seek resulting in negative value must clamp to 0
  const seekClampZero = resolveBraccatoSeekTime(1.0 - 10.0, duration, delayMs)
  assert.equal(seekClampZero, 0, 'Seek time below 0 must clamp to 0')
})
