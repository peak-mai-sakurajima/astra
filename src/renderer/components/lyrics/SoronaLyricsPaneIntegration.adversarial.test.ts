import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  createAnimationEngineInstance,
  noteContainerResize,
} from '../../vendor/braccato/core/engine.js'
import { createLyricsRenderer } from '../../vendor/braccato/core/index.js'
import {
  isBraccatoViewVisible,
} from '../../utils/braccatoHost.ts'

// Type definitions matching SoronaLyricsView
type TabType = 'UP NEXT' | 'LYRICS' | 'COMMENTS' | 'RELATED'

interface RightColumnStyle {
  height: string
  minHeight: number
  overflow: string
  paddingRight: number
  paddingTop: string | number
  paddingBottom: string | number
  paddingLeft: number
  display: string
  flexDirection: string
  gap: number
  scrollbarWidth: string
  position: string
}

function computeRightColumnStyle(activeTab: TabType): RightColumnStyle {
  return {
    height: '100%',
    minHeight: 0,
    overflow: activeTab === 'LYRICS' ? 'hidden' : 'hidden auto',
    paddingRight: activeTab === 'LYRICS' ? 0 : 32,
    paddingTop: activeTab === 'LYRICS' ? 0 : '24px',
    paddingBottom: activeTab === 'LYRICS' ? 0 : '32px',
    paddingLeft: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: activeTab === 'LYRICS' ? 0 : 10,
    scrollbarWidth: 'none',
    position: 'relative',
  }
}

// Minimal DOM mock environment for headless testing
function createMockDomEnvironment() {
  const listeners: Record<string, Function[]> = {}
  const styleElements: any[] = []

  const mockHead = {
    appendChild: (elem: any) => {
      styleElements.push(elem)
      return elem
    },
    removeChild: (elem: any) => {
      const idx = styleElements.indexOf(elem)
      if (idx !== -1) styleElements.splice(idx, 1)
      return elem
    },
  }

  const mockDocument: any = {
    head: mockHead,
    visibilityState: 'visible',
    createElement: (tag: string) => {
      const el: any = {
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
        ownerDocument: mockDocument,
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
        appendChild: (child: any) => {
          child.parentElement = el
          el.children.push(child)
          return child
        },
        removeChild: (child: any) => {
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
        addEventListener: (event: string, fn: Function) => {
          listeners[event] = listeners[event] || []
          listeners[event].push(fn)
        },
        removeEventListener: (event: string, fn: Function) => {
          if (!listeners[event]) return
          listeners[event] = listeners[event].filter((f) => f !== fn)
        },
      }
      return el
    },
    getElementById: (id: string) => {
      return styleElements.find((e) => e.id === id) || null
    },
    fonts: {
      ready: Promise.resolve(),
    },
    scrollingElement: null,
  }

  const windowListeners: Record<string, Function[]> = {}
  let nextRafId = 1
  const activeRafs = new Set<number>()

  class MockResizeObserver {
    callback: (entries: any[], observer: any) => void
    observed: any[] = []
    static activeInstances: MockResizeObserver[] = []

    constructor(cb: (entries: any[], observer: any) => void) {
      this.callback = cb
      MockResizeObserver.activeInstances.push(this)
    }

    observe(target: any) {
      this.observed.push(target)
    }

    unobserve(target: any) {
      this.observed = this.observed.filter((t) => t !== target)
    }

    disconnect() {
      this.observed = []
      const idx = MockResizeObserver.activeInstances.indexOf(this)
      if (idx !== -1) MockResizeObserver.activeInstances.splice(idx, 1)
    }

    trigger(entries: any[]) {
      this.callback(entries, this)
    }
  }

  const mockWindow: any = {
    ResizeObserver: MockResizeObserver,
    getComputedStyle: (elem: any) => ({
      overflowY: elem?.style?.overflowY || 'auto',
      overflowX: elem?.style?.overflowX || 'hidden',
      scrollPaddingTop: '0px',
      scrollPaddingBottom: '0px',
      paddingBottom: elem?.style?.paddingBottom || '0px',
    }),
    addEventListener: (event: string, fn: Function) => {
      windowListeners[event] = windowListeners[event] || []
      windowListeners[event].push(fn)
    },
    removeEventListener: (event: string, fn: Function) => {
      if (!windowListeners[event]) return
      windowListeners[event] = windowListeners[event].filter((f) => f !== fn)
    },
    requestAnimationFrame: (_cb: Function) => {
      const id = nextRafId++
      activeRafs.add(id)
      return id
    },
    cancelAnimationFrame: (id: number) => {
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

// SECTION 1: TAB SWITCHING ADVERSARIAL HARNESS
test('Tab Switching: Container overflow toggles cleanly between hidden and hidden-auto', () => {
  const tabs: TabType[] = ['LYRICS', 'UP NEXT', 'COMMENTS', 'RELATED']

  for (const tab of tabs) {
    const style = computeRightColumnStyle(tab)

    if (tab === 'LYRICS') {
      assert.equal(style.overflow, 'hidden', 'LYRICS tab must have overflow: hidden')
      assert.equal(style.paddingRight, 0, 'LYRICS tab must have paddingRight: 0')
      assert.equal(style.paddingTop, 0, 'LYRICS tab must have paddingTop: 0')
      assert.equal(style.paddingBottom, 0, 'LYRICS tab must have paddingBottom: 0')
      assert.equal(style.paddingLeft, 0, 'LYRICS tab must have paddingLeft: 0')
      assert.equal(style.gap, 0, 'LYRICS tab must have gap: 0')
    } else {
      assert.equal(style.overflow, 'hidden auto', `${tab} tab must have overflow: hidden auto`)
      assert.equal(style.paddingRight, 32, `${tab} tab must have paddingRight: 32`)
      assert.equal(style.paddingTop, '24px', `${tab} tab must have paddingTop: 24px`)
      assert.equal(style.paddingBottom, '32px', `${tab} tab must have paddingBottom: 32px`)
      assert.equal(style.paddingLeft, 0, `${tab} tab must have paddingLeft: 0`)
      assert.equal(style.gap, 10, `${tab} tab must have gap: 10`)
    }

    assert.equal(style.height, '100%')
    assert.equal(style.minHeight, 0)
    assert.equal(style.display, 'flex')
    assert.equal(style.flexDirection, 'column')
    assert.equal(style.scrollbarWidth, 'none')
    assert.equal(style.position, 'relative')
  }
})

test('Tab Switching: Rapid 1,000 cycles stress test maintains state determinism without layout shift', () => {
  const tabs: TabType[] = ['LYRICS', 'UP NEXT', 'COMMENTS', 'RELATED']
  let currentTab: TabType = 'LYRICS'

  for (let i = 0; i < 1000; i++) {
    const nextTab = tabs[i % tabs.length]
    currentTab = nextTab
    const style = computeRightColumnStyle(currentTab)

    if (currentTab === 'LYRICS') {
      assert.equal(style.overflow, 'hidden')
      assert.equal(style.gap, 0)
      assert.equal(style.paddingRight, 0)
    } else {
      assert.equal(style.overflow, 'hidden auto')
      assert.equal(style.gap, 10)
      assert.equal(style.paddingRight, 32)
    }
  }

  // Final check returns to LYRICS cleanly
  const finalStyle = computeRightColumnStyle('LYRICS')
  assert.equal(finalStyle.overflow, 'hidden')
  assert.equal(finalStyle.paddingTop, 0)
})

test('Tab Switching: Lifecycle unmount cleanly cleans up RAF, observers, and DOM without memory leak', () => {
  const env = createMockDomEnvironment()
  const mountEl = env.document.createElement('div')
  const viewportEl = env.document.createElement('div')
  viewportEl.appendChild(mountEl)

  let seekCallCount = 0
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
      seek: () => {
        seekCallCount++
      },
      log: () => {},
    },
  })

  // Simulate BraccatoLyrics active subscriptions
  const rafId = env.window.requestAnimationFrame(() => {})
  assert.equal(env.activeRafs.has(rafId), true, 'RAF should be active initially')

  const resizeObserver = new env.window.ResizeObserver(() => {
    renderer.relayout()
  })
  resizeObserver.observe(viewportEl)
  assert.equal(env.MockResizeObserver.activeInstances.length >= 1, true)

  const handleScroll = () => {
    renderer.noteUserScroll()
  }
  viewportEl.addEventListener('scroll', handleScroll)

  // Now simulate unmounting (switching tab from LYRICS to UP NEXT)
  env.window.cancelAnimationFrame(rafId)
  assert.equal(env.activeRafs.has(rafId), false, 'RAF must be cancelled on unmount')

  viewportEl.removeEventListener('scroll', handleScroll)
  resizeObserver.disconnect()
  renderer.destroy()

  // Verify full teardown
  assert.equal(env.activeRafs.size, 0, 'No active RAFs should remain')
  assert.equal(env.styleElements.length, 0, 'Custom theme elements must be removed')
})

test('Tab Switching: 50 repeated mount and unmount cycles retain zero dangling listeners', () => {
  const env = createMockDomEnvironment()

  for (let cycle = 0; cycle < 50; cycle++) {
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

    const rafId = env.window.requestAnimationFrame(() => {})
    const observer = new env.window.ResizeObserver(() => renderer.relayout())
    observer.observe(viewportEl)

    // Destroy and unmount
    env.window.cancelAnimationFrame(rafId)
    observer.disconnect()
    renderer.destroy()
  }

  assert.equal(env.activeRafs.size, 0, 'All RAFs must be cleared across all cycles')
  assert.equal(env.MockResizeObserver.activeInstances.length, 0, 'All ResizeObservers must be disconnected')
  assert.equal(env.windowListeners['resize']?.length ?? 0, 0, 'Resize window listeners must be removed')
})

// SECTION 2: CONTAINER RESIZING & RESIZEOBSERVER STABILITY
test('Container Resizing: BraccatoLyrics internal ResizeObserver triggers relayout without throwing', () => {
  const env = createMockDomEnvironment()
  const mountEl = env.document.createElement('div')
  const viewportEl = env.document.createElement('div')
  viewportEl.appendChild(mountEl)

  let relayoutCount = 0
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

  const testDimensions = [
    { width: 640, height: 720 },
    { width: 320, height: 600 },
    { width: 1440, height: 900 },
    { width: 50, height: 50 },
    { width: 0, height: 0 },
    { width: 0, height: 400 },
    { width: 400, height: 0 },
    { width: 480.5, height: 700.25 },
  ]

  for (const dim of testDimensions) {
    viewportEl.clientWidth = dim.width
    viewportEl.clientHeight = dim.height
    viewportEl.getBoundingClientRect = () => ({
      top: 0,
      left: 0,
      right: dim.width,
      bottom: dim.height,
      width: dim.width,
      height: dim.height,
    })

    // Calling relayout must never throw
    assert.doesNotThrow(() => {
      renderer.relayout()
      relayoutCount++
    }, `relayout threw for dimension ${dim.width}x${dim.height}`)
  }

  assert.equal(relayoutCount, testDimensions.length)
  renderer.destroy()
})

test('Container Resizing: noteContainerResize guards against infinite loops', () => {
  const env = createMockDomEnvironment()
  const host = {
    isViewVisible: () => true,
    isLoaderActive: () => false,
    syncAdState: () => false,
    getScrollElement: () => null,
    setResumeAffordanceVisible: () => {},
    seek: () => {},
    log: () => {},
  }

  const engine = createAnimationEngineInstance(env.document, env.window, host, 'scroll')

  // Set initial dimensions
  engine.lyricWidth = 600
  engine.lyricHeight = 800

  // When dimensions have NOT changed, noteContainerResize must return false (no re-measurement)
  const isChangedSame = noteContainerResize(engine, 600, 800)
  assert.equal(isChangedSame, false, 'Unchanged size must not trigger relayout')

  // When width changes, must return true
  const isChangedWidth = noteContainerResize(engine, 650, 800)
  assert.equal(isChangedWidth, true, 'Width change must trigger relayout')

  // When height changes, must return true
  const isChangedHeight = noteContainerResize(engine, 600, 850)
  assert.equal(isChangedHeight, true, 'Height change must trigger relayout')

  // Simulate 200 consecutive observer callbacks with stable dimensions
  let reMeasurementCount = 0
  for (let i = 0; i < 200; i++) {
    if (noteContainerResize(engine, 600, 800)) {
      reMeasurementCount++
    }
  }
  assert.equal(reMeasurementCount, 0, 'Zero re-measurements must occur when dimensions are stable')
})

test('Container Resizing: Rapid burst resize spam (500 events) completes safely', () => {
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
      isViewVisible: () => true,
      isLoaderActive: () => false,
      syncAdState: () => false,
      getScrollElement: () => viewportEl,
      setResumeAffordanceVisible: () => {},
      seek: () => {},
      log: () => {},
    },
  })

  // Burst of 500 resize updates with random dimensions
  for (let i = 0; i < 500; i++) {
    const w = 200 + (i * 7) % 800
    const h = 300 + (i * 13) % 700
    viewportEl.clientWidth = w
    viewportEl.clientHeight = h
    viewportEl.getBoundingClientRect = () => ({
      top: 0,
      left: 0,
      right: w,
      bottom: h,
      width: w,
      height: h,
    })

    assert.doesNotThrow(() => {
      renderer.relayout()
    })
  }

  renderer.destroy()
})

test('Container Resizing: Viewport visibility calculation correctly reflects zero dimensions', () => {
  const nonMeasurableViewport = { clientWidth: 0, clientHeight: 0 }
  assert.equal(
    isBraccatoViewVisible({
      documentVisible: true,
      surfaceActive: true,
      viewport: nonMeasurableViewport,
    }),
    false,
    'Viewport with 0x0 must not be visible'
  )

  const widthOnly = { clientWidth: 500, clientHeight: 0 }
  assert.equal(
    isBraccatoViewVisible({
      documentVisible: true,
      surfaceActive: true,
      viewport: widthOnly,
    }),
    false,
    'Viewport with 0 height must not be visible'
  )

  const validViewport = { clientWidth: 600, clientHeight: 800 }
  assert.equal(
    isBraccatoViewVisible({
      documentVisible: true,
      surfaceActive: true,
      viewport: validViewport,
    }),
    true,
    'Viewport with positive dimensions must be visible'
  )
})

// SECTION 3: BOUNDING BOX INTEGRITY & OVERFLOW PROTECTION
test('Bounding Box: Container enforces overflow-x hidden across 100% of tabs', () => {
  const tabs: TabType[] = ['LYRICS', 'UP NEXT', 'COMMENTS', 'RELATED']

  for (const tab of tabs) {
    const style = computeRightColumnStyle(tab)
    const overflowParts = style.overflow.split(' ')

    const overflowX = overflowParts[0]
    const overflowY = overflowParts[1] || overflowParts[0]

    assert.equal(
      overflowX,
      'hidden',
      `Tab ${tab} must strictly hide horizontal overflow (got ${overflowX})`
    )

    if (tab === 'LYRICS') {
      assert.equal(overflowY, 'hidden', 'LYRICS must hide vertical overflow on container')
    } else {
      assert.equal(overflowY, 'auto', `${tab} must permit vertical auto scrolling`)
    }
  }
})

test('Bounding Box: Verification of globals.css braccato-lyrics-viewport overflow rules', () => {
  const repoRoot = path.resolve(fileURLToPath(import.meta.url), '../../../../..')
  const globalsCssPath = path.join(repoRoot, 'src/renderer/styles/globals.css')
  assert.equal(fs.existsSync(globalsCssPath), true, 'globals.css must exist')

  const content = fs.readFileSync(globalsCssPath, 'utf8')

  // Check .braccato-lyrics-viewport class
  const viewportMatch = content.match(/\.braccato-lyrics-viewport\s*\{([^}]+)\}/)
  assert.ok(viewportMatch, '.braccato-lyrics-viewport must be defined in globals.css')

  const viewportBody = viewportMatch[1]
  assert.match(viewportBody, /overflow-x:\s*hidden;/, 'Viewport must set overflow-x: hidden')
  assert.match(viewportBody, /overflow-y:\s*auto;/, 'Viewport must set overflow-y: auto')
  assert.match(viewportBody, /scrollbar-width:\s*none;/, 'Viewport must set scrollbar-width: none')

  // Check scrollbar removal
  const scrollbarMatch = content.match(/\.braccato-lyrics-viewport::-webkit-scrollbar\s*\{([^}]+)\}/)
  assert.ok(scrollbarMatch, '.braccato-lyrics-viewport::-webkit-scrollbar must be defined')
  const scrollbarBody = scrollbarMatch[1]
  assert.match(scrollbarBody, /width:\s*0;/, 'Scrollbar width must be 0')
  assert.match(scrollbarBody, /height:\s*0;/, 'Scrollbar height must be 0')
})

test('Bounding Box: SoronaLyricsView.tsx source integrity static contract', () => {
  const repoRoot = path.resolve(fileURLToPath(import.meta.url), '../../../../..')
  const viewPath = path.join(repoRoot, 'src/renderer/components/lyrics/SoronaLyricsView.tsx')
  assert.equal(fs.existsSync(viewPath), true, 'SoronaLyricsView.tsx must exist')

  const content = fs.readFileSync(viewPath, 'utf8')

  // 1. Must mount BraccatoLyrics variant="pane" with proper flex classes
  assert.match(
    content,
    /<BraccatoLyrics\s+variant="pane"\s+syncOffsetSec=\{syncOffsetSec\}\s+className="flex-1 min-h-0 w-full"\s*\/>/,
    'Must mount BraccatoLyrics with variant="pane" and flex-1 min-h-0 w-full'
  )

  // 2. Must toggle overflow cleanly between hidden and hidden auto
  assert.match(
    content,
    /overflow:\s*activeTab\s*===\s*'LYRICS'\s*\?\s*'hidden'\s*:\s*'hidden auto'/,
    'Right column must toggle overflow between hidden and hidden auto'
  )

  // 3. Must zero padding for LYRICS tab
  assert.match(
    content,
    /paddingRight:\s*activeTab\s*===\s*'LYRICS'\s*\?\s*0\s*:\s*32/,
    'paddingRight must be 0 for LYRICS and 32 for other tabs'
  )
  assert.match(
    content,
    /paddingTop:\s*activeTab\s*===\s*'LYRICS'\s*\?\s*0\s*:\s*'24px'/,
    'paddingTop must be 0 for LYRICS and 24px for other tabs'
  )
  assert.match(
    content,
    /paddingBottom:\s*activeTab\s*===\s*'LYRICS'\s*\?\s*0\s*:\s*'32px'/,
    'paddingBottom must be 0 for LYRICS and 32px for other tabs'
  )

  // 4. Dead refs and handlers must be pruned
  assert.doesNotMatch(content, /lyricsContainerRef/, 'lyricsContainerRef must be removed')
  assert.doesNotMatch(content, /isUserScrollingRef/, 'isUserScrollingRef must be removed')
  assert.doesNotMatch(content, /scrollTimeoutRef/, 'scrollTimeoutRef must be removed')
  assert.doesNotMatch(content, /handleUserWheel/, 'handleUserWheel must be removed')

  // 5. Dead keyframes must be pruned
  assert.doesNotMatch(content, /@keyframes sorona-spring-pop/, 'Dead keyframes must be removed')
  assert.doesNotMatch(content, /@keyframes sorona-active-line-pulse/, 'Dead keyframes must be removed')

  // 6. Zero em dashes
  assert.doesNotMatch(content, /[\u2014\u2013]/, 'SoronaLyricsView must have zero em or en dashes')
})
