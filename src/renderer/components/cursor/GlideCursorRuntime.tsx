import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useGlideCursorStore } from '../../stores/glideCursorStore'
import {
  breath,
  computeFeel,
  dotStrength,
  GlideEngine,
  ShakeDetector,
  SHAPE_ARROW,
  SHAPE_LOADER,
  SHAPE_TICK
} from '../../../shared/glide/engine'
import { CURSOR_BASE, GlideArtist, mapCssCursorToShape } from '../../../shared/glide/shapes'
import { drawRealPositionDot, GlideBadgeTag, GlideEffects } from '../../../shared/glide/fx'
import { feelIndex, hexToNumber, materialIndex } from '../../../shared/glide/types'
import {
  compareCursorRuleRank,
  computeSelectorSpecificity,
  parseCssColorToRgba,
  resolveAppRegionDrag,
  splitSelectorList,
  type IndexedCursorRule
} from '../../../shared/glide/dom'

const ACTIVE_BODY_CLASS = 'astra-glide-cursor-active'
const HIDE_STYLE_ATTR = 'data-glide-cursor-hide'
const CURSOR_PROBE_TTL_MS = 350
const DRAG_REGION_TTL_MS = 500
const TONE_RESAMPLE_SECS = 0.15
const TONE_MOVE_THRESHOLD_PX = 48
const BREATHE_FRAME_MS = 45
const TOP_LAYER_RESCAN_THROTTLE_MS = 150
const BODY_OVERRIDE_CURSOR_RE = /(resize|grabbing|move|all-scroll|wait|progress)/i
const IGNORED_CURSOR_KEYWORDS = new Set(['none', 'inherit'])
const RESET_CURSOR_KEYWORDS = new Set(['initial', 'unset', 'revert', 'revert-layer'])
const INTERACTIVE_POINTER_SELECTOR = 'a[href], area[href]'
const MODIFIER_ONLY_KEYS = new Set([
  'Shift',
  'Control',
  'Alt',
  'Meta',
  'CapsLock',
  'Tab',
  'Escape',
  'NumLock',
  'ScrollLock',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageUp',
  'PageDown'
])

function detectSurfaceDark(x: number, y: number, wasDark: boolean): boolean {
  if (typeof document.elementsFromPoint !== 'function') return wasDark
  const elements = document.elementsFromPoint(x, y)
  let r = 0
  let g = 0
  let b = 0
  let alpha = 0

  for (const el of elements) {
    if (!(el instanceof HTMLElement)) continue
    if (el.classList.contains('glide-cursor-canvas')) continue
    const parsed = parseCssColorToRgba(getComputedStyle(el).backgroundColor)
    if (!parsed || parsed[3] <= 0.01) continue
    const srcA = parsed[3] * (1 - alpha)
    r += parsed[0] * srcA
    g += parsed[1] * srcA
    b += parsed[2] * srcA
    alpha += srcA
    if (alpha >= 0.96) break
  }

  if (alpha < 0.96) {
    const bodyBg = parseCssColorToRgba(getComputedStyle(document.body).backgroundColor)
    const fallback = bodyBg && bodyBg[3] > 0.01 ? bodyBg : [10, 10, 15, 1]
    const rem = 1 - alpha
    r += fallback[0] * rem
    g += fallback[1] * rem
    b += fallback[2] * rem
  }

  const luminance = 0.299 * r + 0.587 * g + 0.114 * b
  return luminance < (wasDark ? 140 : 115)
}

function isInDragRegion(target: Element | null): boolean {
  if (!target) return false
  const regions: string[] = []
  let el: Element | null = target
  while (el && el !== document.documentElement) {
    const style = getComputedStyle(el)
    const region = style.getPropertyValue('app-region') || style.getPropertyValue('-webkit-app-region')
    if (region) regions.push(region)
    el = el.parentElement
  }
  return resolveAppRegionDrag(regions)
}

function getElementStateKey(target: Element, held: boolean): string {
  const cls = typeof target.className === 'string'
    ? target.className
    : (target.getAttribute('class') ?? '')
  const disabled = (
    target instanceof HTMLButtonElement ||
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  ) && target.disabled
    ? '1'
    : '0'
  const ariaDisabled = target.getAttribute('aria-disabled') === 'true' ? '1' : '0'
  const inlineCursor = target instanceof HTMLElement ? target.style.cursor : ''
  const dataState = target.getAttribute('data-state') ?? ''
  const dataDragging = target.getAttribute('data-dragging') ?? ''
  return `${cls}|${disabled}|${ariaDisabled}|${held ? '1' : '0'}|${inlineCursor}|${dataState}|${dataDragging}`
}

function getUaDefaultCursor(target: Element): string | null {
  const tag = target.tagName
  if (tag === 'TEXTAREA') return 'text'
  if (target instanceof HTMLElement && target.isContentEditable) return 'text'
  if (tag === 'INPUT') {
    const input = target as HTMLInputElement
    if (input.disabled) return 'default'
    const inputType = input.type
    if (
      inputType === 'range' ||
      inputType === 'checkbox' ||
      inputType === 'radio' ||
      inputType === 'button' ||
      inputType === 'submit' ||
      inputType === 'reset' ||
      inputType === 'color'
    ) {
      return 'default'
    }
    return 'text'
  }
  if (target.matches(INTERACTIVE_POINTER_SELECTOR)) return 'pointer'
  if (tag === 'BUTTON' || tag === 'SELECT') return 'default'
  return null
}

function resolveLayerOrder(
  layerName: string,
  layerMap: Map<string, number>,
  layerOrderRef: { value: number }
): number {
  if (!layerName) {
    // Anonymous @layer creates a distinct layer at its point of appearance.
    return layerOrderRef.value++
  }
  const existing = layerMap.get(layerName)
  if (existing !== undefined) return existing
  const next = layerOrderRef.value++
  layerMap.set(layerName, next)
  return next
}

function collectCursorRulesFromList(
  rules: CSSRuleList,
  out: IndexedCursorRule[],
  mediaText: string,
  orderRef: { value: number },
  layerOrder: number,
  layerPrefix: string,
  layerMap: Map<string, number>,
  layerOrderRef: { value: number }
): void {
  for (let i = 0; i < rules.length; i += 1) {
    const rule = rules[i]
    if (typeof CSSMediaRule !== 'undefined' && rule instanceof CSSMediaRule) {
      const nextMedia = mediaText ? `${mediaText} and ${rule.conditionText}` : rule.conditionText
      collectCursorRulesFromList(rule.cssRules, out, nextMedia, orderRef, layerOrder, layerPrefix, layerMap, layerOrderRef)
      continue
    }
    if (typeof CSSLayerStatementRule !== 'undefined' && rule instanceof CSSLayerStatementRule) {
      for (const rawName of rule.nameList) {
        const fullName = layerPrefix ? `${layerPrefix}.${rawName}` : rawName
        resolveLayerOrder(fullName, layerMap, layerOrderRef)
      }
      continue
    }
    if (typeof CSSLayerBlockRule !== 'undefined' && rule instanceof CSSLayerBlockRule) {
      const rawName = rule.name?.trim() ?? ''
      const fullName = rawName ? (layerPrefix ? `${layerPrefix}.${rawName}` : rawName) : ''
      const nextLayerOrder = resolveLayerOrder(fullName, layerMap, layerOrderRef)
      collectCursorRulesFromList(rule.cssRules, out, mediaText, orderRef, nextLayerOrder, fullName || layerPrefix, layerMap, layerOrderRef)
      continue
    }
    if ('cssRules' in rule && (rule as CSSGroupingRule).cssRules && !('selectorText' in rule)) {
      collectCursorRulesFromList((rule as CSSGroupingRule).cssRules, out, mediaText, orderRef, layerOrder, layerPrefix, layerMap, layerOrderRef)
      continue
    }
    if (typeof CSSStyleRule === 'undefined' || !(rule instanceof CSSStyleRule)) continue
    const rawCursor = rule.style.getPropertyValue('cursor').trim()
    if (rawCursor) {
      const lowerCursor = rawCursor.toLowerCase()
      const resolvedCursor = RESET_CURSOR_KEYWORDS.has(lowerCursor) ? 'default' : lowerCursor
      if (!IGNORED_CURSOR_KEYWORDS.has(resolvedCursor) && !resolvedCursor.includes('var(') && !rule.selectorText.includes(ACTIVE_BODY_CLASS)) {
        const important = rule.style.getPropertyPriority('cursor') === 'important'
        const selectors = splitSelectorList(rule.selectorText)
        for (let j = 0; j < selectors.length; j += 1) {
          const selector = selectors[j]
          if (!selector || selector.includes('::')) continue
          out.push({
            selector,
            cursor: resolvedCursor,
            important,
            specScore: computeSelectorSpecificity(selector),
            order: orderRef.value++,
            mediaText,
            layerOrder
          })
        }
      }
    }
    // Recurse into nested CSS rules when selectors are already resolved without raw '&'.
    if (rule.cssRules && rule.cssRules.length > 0) {
      const nestedRules: CSSRule[] = []
      for (let k = 0; k < rule.cssRules.length; k += 1) {
        const nested = rule.cssRules[k]
        if ('selectorText' in nested && typeof (nested as CSSStyleRule).selectorText === 'string' && !(nested as CSSStyleRule).selectorText.includes('&')) {
          nestedRules.push(nested)
        }
      }
      if (nestedRules.length > 0) {
        collectCursorRulesFromList(nestedRules as unknown as CSSRuleList, out, mediaText, orderRef, layerOrder, layerPrefix, layerMap, layerOrderRef)
      }
    }
  }
}

function buildCursorRuleIndex(hideStyle: HTMLStyleElement): { rules: IndexedCursorRule[]; readable: boolean } {
  if (typeof document === 'undefined' || !document.styleSheets) {
    return { rules: [], readable: false }
  }
  const rules: IndexedCursorRule[] = []
  const orderRef = { value: 0 }
  const layerMap = new Map<string, number>()
  const layerOrderRef = { value: 0 }
  let readable = false
  for (let i = 0; i < document.styleSheets.length; i += 1) {
    const sheet = document.styleSheets[i]
    if (sheet.ownerNode === hideStyle || sheet.disabled) continue
    try {
      const cssRules = sheet.cssRules
      if (!cssRules) continue
      readable = true
      collectCursorRulesFromList(cssRules, rules, '', orderRef, Number.POSITIVE_INFINITY, '', layerMap, layerOrderRef)
    } catch {
      // Cross-origin stylesheet; skip cleanly.
    }
  }
  rules.sort(compareCursorRuleRank)
  return { rules, readable }
}

function matchHighestCursorRule(
  el: Element,
  rules: readonly IndexedCursorRule[],
  mediaMatchCache: Map<string, boolean>
): IndexedCursorRule | null {
  for (let i = 0; i < rules.length; i += 1) {
    const rule = rules[i]
    if (rule.mediaText) {
      let matchesMedia = mediaMatchCache.get(rule.mediaText)
      if (matchesMedia === undefined) {
        matchesMedia = typeof window.matchMedia === 'function'
          ? window.matchMedia(rule.mediaText).matches
          : true
        mediaMatchCache.set(rule.mediaText, matchesMedia)
      }
      if (!matchesMedia) continue
    }
    try {
      if (el.matches(rule.selector)) {
        return rule
      }
    } catch {
      // Ignore selectors unsupported by Element.matches
    }
  }
  return null
}

function readUnderlyingCssCursor(
  target: Element,
  hideStyle: HTMLStyleElement,
  probeCache: WeakMap<Element, { cursor: string; at: number; stateKey: string }>,
  ruleIndex: { rules: IndexedCursorRule[]; readable: boolean },
  nowMs: number,
  held: boolean
): string {
  // Respect global drag/resize cursors set on document.body (e.g. AnalyzerDeck/VisualizerPanel splitters).
  const bodyCursor = document.body?.style.cursor?.trim().toLowerCase() ?? ''
  if (bodyCursor && BODY_OVERRIDE_CURSOR_RE.test(bodyCursor)) {
    return bodyCursor
  }

  const stateKey = getElementStateKey(target, held)
  const cached = probeCache.get(target)
  if (cached && cached.stateKey === stateKey && nowMs - cached.at < CURSOR_PROBE_TTL_MS) {
    return cached.cursor
  }

  let cursor = 'default'
  if (ruleIndex.readable) {
    const mediaMatchCache = new Map<string, boolean>()
    let el: Element | null = target
    while (el && el !== document.documentElement) {
      const htmlEl = el instanceof HTMLElement ? el : null
      const rawInline = htmlEl?.style.cursor?.trim().toLowerCase() ?? ''
      const inlineCursor = RESET_CURSOR_KEYWORDS.has(rawInline) ? 'default' : rawInline
      const inlineImportant = rawInline ? htmlEl?.style.getPropertyPriority('cursor') === 'important' : false
      if (inlineCursor && inlineImportant && !IGNORED_CURSOR_KEYWORDS.has(inlineCursor)) {
        cursor = inlineCursor
        break
      }

      const rule = matchHighestCursorRule(el, ruleIndex.rules, mediaMatchCache)
      if (rule?.important) {
        cursor = rule.cursor
        break
      }
      if (inlineCursor && !IGNORED_CURSOR_KEYWORDS.has(inlineCursor)) {
        cursor = inlineCursor
        break
      }
      if (rule) {
        cursor = rule.cursor
        break
      }
      const uaDefault = getUaDefaultCursor(el)
      if (uaDefault !== null) {
        cursor = uaDefault
        break
      }
      el = el.parentElement
    }
  } else {
    // Fallback when stylesheets are unreadable (e.g. synthetic test DOM without CSSStyleSheet).
    const sheet = hideStyle.sheet
    const hadClass = document.body.classList.contains(ACTIVE_BODY_CLASS)
    const wasDisabled = sheet ? sheet.disabled : false
    try {
      if (sheet) {
        sheet.disabled = true
      } else if (hadClass) {
        document.body.classList.remove(ACTIVE_BODY_CLASS)
      }
      cursor = getComputedStyle(target).cursor || 'auto'
    } finally {
      if (sheet) {
        sheet.disabled = wasDisabled
      } else if (hadClass) {
        document.body.classList.add(ACTIVE_BODY_CLASS)
      }
    }
  }

  probeCache.set(target, { cursor, at: nowMs, stateKey })
  return cursor
}

function resolveCursorShape(target: Element | null, cssCursor: string, isHeld: boolean): number {
  if (!target || !(target instanceof Element)) return SHAPE_ARROW
  const htmlEl = target instanceof HTMLElement ? target : null
  return mapCssCursorToShape(cssCursor, isHeld, target.tagName, Boolean(htmlEl?.isContentEditable))
}

export default function GlideCursorRuntime() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const prefs = useGlideCursorStore((s) => s.prefs)
  const prefsRef = useRef(prefs)
  prefsRef.current = prefs

  useEffect(() => {
    useGlideCursorStore.getState().initFromSaved()
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let hideStyle = document.querySelector(`style[${HIDE_STYLE_ATTR}]`) as HTMLStyleElement | null
    const ownsHideStyle = !hideStyle
    if (!hideStyle) {
      hideStyle = document.createElement('style')
      hideStyle.setAttribute(HIDE_STYLE_ATTR, 'true')
      hideStyle.textContent = `body.${ACTIVE_BODY_CLASS}, body.${ACTIVE_BODY_CLASS} * { cursor: none !important; }`
      document.head.appendChild(hideStyle)
    }

    const artist = new GlideArtist()
    const engine = new GlideEngine(window.innerWidth / 2, window.innerHeight / 2)
    const effects = new GlideEffects()
    const tag = new GlideBadgeTag(window.innerWidth / 2, window.innerHeight / 2)
    const shake = new ShakeDetector()

    let rafId = 0
    let breathWakeTimer = 0
    let disposed = false
    let dpr = Math.max(1, window.devicePixelRatio || 1)
    let viewportW = window.innerWidth
    let viewportH = window.innerHeight

    let pointerInside = false
    let windowFocused = document.hasFocus()
    let overDragRegion = false
    let hasMovedOnce = false
    let pointerX = viewportW / 2
    let pointerY = viewportH / 2
    let lastDrawnX = pointerX
    let lastDrawnY = pointerY
    let held = false
    let pendingClick = false
    let pendingWheel = 0
    let targetShape = SHAPE_ARROW
    let targetDark = true
    let lastSampledAt = -1
    let lastSampledX = -999
    let lastSampledY = -999
    let lastToneSampleAt = -1
    let lastToneSampleX = -999
    let lastToneSampleY = -999
    let lastToneEl: Element | null = null
    let lastCursorEl: Element | null = null
    let lastCursorStateKey = ''
    let lastCssCursor = 'auto'
    let lastCursorHeld = false
    let lastDragEl: Element | null = null
    let lastDirtyRect: [number, number, number, number] | null = null
    let bodyClassActive = false
    let topLayerBlocked = false
    let cursorRuleIndex = buildCursorRuleIndex(hideStyle)
    let cursorRuleSheetCount = document.styleSheets?.length ?? 0
    let cursorRulesDirty = false
    const cursorProbeCache = new WeakMap<Element, { cursor: string; at: number; stateKey: string }>()
    const dragRegionCache = new WeakMap<Element, { drag: boolean; at: number }>()
    const headObserver = typeof MutationObserver === 'function' && document.head
      ? new MutationObserver((records) => {
          for (let i = 0; i < records.length; i += 1) {
            const record = records[i]
            const target = record.target
            if (target instanceof HTMLElement && target.tagName === 'STYLE' && target !== hideStyle) {
              cursorRulesDirty = true
              return
            }
            for (let j = 0; j < record.addedNodes.length; j += 1) {
              const node = record.addedNodes[j]
              if (node instanceof HTMLElement && node !== hideStyle && (node.tagName === 'STYLE' || node.tagName === 'LINK')) {
                cursorRulesDirty = true
                return
              }
            }
            for (let j = 0; j < record.removedNodes.length; j += 1) {
              const node = record.removedNodes[j]
              if (node instanceof HTMLElement && node !== hideStyle && (node.tagName === 'STYLE' || node.tagName === 'LINK')) {
                cursorRulesDirty = true
                return
              }
            }
          }
        })
      : null
    headObserver?.observe(document.head, { childList: true, subtree: true, characterData: true })
    let lastFrameTime = performance.now() / 1000
    let stirredAt = lastFrameTime
    let stirredX = pointerX
    let stirredY = pointerY
    let swell = 0
    let waitingSince: number | null = null
    let tickUntil = 0
    let capsLockOn = false
    let copiedUntil = 0
    let keyStrokes = 0
    let lastKeyAt = -10
    let lastTarget: Element | null = null

    const motionQuery = typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null

    const syncCanvasSize = (): void => {
      dpr = Math.max(1, window.devicePixelRatio || 1)
      viewportW = window.innerWidth
      viewportH = window.innerHeight
      canvas.width = Math.max(1, Math.round(viewportW * dpr))
      canvas.height = Math.max(1, Math.round(viewportH * dpr))
      canvas.style.width = `${viewportW}px`
      canvas.style.height = `${viewportH}px`
      lastDirtyRect = null
      lastDragEl = null
      lastToneEl = null
    }

    const getTopLayerElements = (): Element[] => {
      try {
        return Array.from(document.querySelectorAll('dialog:modal, :popover-open')).filter((el) => el !== canvas)
      } catch {
        try {
          return Array.from(document.querySelectorAll('dialog[open]')).filter((el) => el !== canvas)
        } catch {
          return []
        }
      }
    }

    const promoteOverlayToTopLayer = (forceReopen = false): void => {
      const popoverCanvas = canvas as HTMLCanvasElement & {
        showPopover?: () => void
        hidePopover?: () => void
      }
      if (typeof popoverCanvas.showPopover !== 'function') return
      try {
        const isOpen = popoverCanvas.matches(':popover-open')
        if (forceReopen && isOpen) {
          popoverCanvas.hidePopover?.()
          popoverCanvas.showPopover()
        } else if (!isOpen) {
          popoverCanvas.showPopover()
        }
      } catch {
        // Fallback handled in syncBodyClass when modal/popover is open
      }
    }

    const knownTopLayer = new Set<Element>()
    let syncingTopLayer = false

    const isOverlayAboveModal = (): boolean => !topLayerBlocked

    const syncTopLayerOrder = (): void => {
      if (syncingTopLayer || disposed) return
      syncingTopLayer = true
      try {
        const current = getTopLayerElements()
        const currentSet = new Set(current)
        for (const el of knownTopLayer) {
          if (!currentSet.has(el)) knownTopLayer.delete(el)
        }
        const hasNewTopLayerElement = current.some((el) => !knownTopLayer.has(el))
        if (hasNewTopLayerElement) {
          promoteOverlayToTopLayer(true)
          try {
            if (canvas.matches(':popover-open')) {
              for (const el of current) knownTopLayer.add(el)
            }
          } catch {
            // Leave unknown so OS cursor stays visible if top-layer promotion failed
          }
        } else if (current.length === 0) {
          promoteOverlayToTopLayer(false)
        }
        if (current.length === 0) {
          topLayerBlocked = false
        } else {
          try {
            topLayerBlocked = !canvas.matches(':popover-open') || current.some((el) => !knownTopLayer.has(el))
          } catch {
            topLayerBlocked = true
          }
        }
      } finally {
        syncingTopLayer = false
      }
    }

    syncTopLayerOrder()

    let topLayerSyncQueued = false
    let topLayerRescanTimer = 0
    const queueTopLayerSync = (): void => {
      if (topLayerSyncQueued || disposed || !prefsRef.current.enabled) return
      topLayerSyncQueued = true
      queueMicrotask(() => {
        topLayerSyncQueued = false
        if (disposed || !prefsRef.current.enabled) return
        syncTopLayerOrder()
        syncBodyClass()
      })
    }

    const queueThrottledTopLayerRescan = (): void => {
      if (topLayerRescanTimer !== 0 || disposed || !prefsRef.current.enabled) return
      topLayerRescanTimer = window.setTimeout(() => {
        topLayerRescanTimer = 0
        if (disposed || !prefsRef.current.enabled) return
        syncTopLayerOrder()
        syncBodyClass()
      }, TOP_LAYER_RESCAN_THROTTLE_MS)
    }

    const isDirectTopLayerNode = (node: Node): boolean => (
      node instanceof HTMLElement &&
      node !== canvas &&
      (node.tagName === 'DIALOG' || node.hasAttribute('popover'))
    )

    const modalObserver = typeof MutationObserver === 'function'
      ? new MutationObserver((records) => {
          if (!prefsRef.current.enabled) return
          let needsThrottledRescan = false
          for (let i = 0; i < records.length; i += 1) {
            const record = records[i]
            if (record.type === 'attributes') {
              if (record.target !== canvas) {
                queueTopLayerSync()
                return
              }
              continue
            }
            for (let j = 0; j < record.addedNodes.length; j += 1) {
              const node = record.addedNodes[j]
              if (isDirectTopLayerNode(node)) {
                queueTopLayerSync()
                return
              }
              if (node instanceof HTMLElement && node !== canvas && node.childElementCount > 0) {
                needsThrottledRescan = true
              }
            }
            if (knownTopLayer.size > 0) {
              for (let j = 0; j < record.removedNodes.length; j += 1) {
                const node = record.removedNodes[j]
                if (knownTopLayer.has(node as Element) || isDirectTopLayerNode(node)) {
                  queueTopLayerSync()
                  return
                }
                if (node instanceof HTMLElement && node.childElementCount > 0) {
                  needsThrottledRescan = true
                }
              }
            }
          }
          if (needsThrottledRescan) {
            queueThrottledTopLayerRescan()
          }
        })
      : null
    modalObserver?.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['open', 'popover']
    })

    const handleTopLayerToggle = (event: Event): void => {
      if (event.target === canvas) return
      queueTopLayerSync()
    }
    document.addEventListener('toggle', handleTopLayerToggle, true)

    const syncBodyClass = (): void => {
      const active =
        prefsRef.current.enabled &&
        pointerInside &&
        windowFocused &&
        !overDragRegion &&
        hasMovedOnce &&
        isOverlayAboveModal()
      if (active === bodyClassActive) return
      bodyClassActive = active
      document.body.classList.toggle(ACTIVE_BODY_CLASS, active)
      if (!active) {
        ctx.setTransform(1, 0, 0, 1, 0, 0)
        ctx.clearRect(0, 0, canvas.width, canvas.height)
        lastDirtyRect = null
      }
    }

    const clearScheduled = (): void => {
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId)
        rafId = 0
      }
      if (breathWakeTimer !== 0) {
        window.clearTimeout(breathWakeTimer)
        breathWakeTimer = 0
      }
    }

    const scheduleFrame = (): void => {
      if (disposed || rafId !== 0) return
      if (!prefsRef.current.enabled || !pointerInside || !windowFocused || overDragRegion || !hasMovedOnce) {
        return
      }
      if (breathWakeTimer !== 0) {
        window.clearTimeout(breathWakeTimer)
        breathWakeTimer = 0
      }
      rafId = window.requestAnimationFrame(renderFrame)
    }

    const measureBadgeLabel = (label: string): number => {
      ctx.font = `600 13px 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif`
      return ctx.measureText(label).width
    }

    const resolveDesiredDark = (x: number, y: number, wasDark: boolean): boolean => {
      const mode = prefsRef.current.toneMode
      if (mode === 'dark') return true
      if (mode === 'light') return false
      return detectSurfaceDark(x, y, wasDark)
    }

    const snapToPointer = (x: number, y: number, now: number): void => {
      engine.resetPosition(x, y)
      targetDark = resolveDesiredDark(x, y, targetDark)
      engine.tone.x = targetDark ? 1 : 0
      engine.tone.v = 0
      tag.jump(x, y)
      lastDrawnX = x
      lastDrawnY = y
      lastToneSampleAt = now
      lastToneSampleX = x
      lastToneSampleY = y
      stirredAt = now
      stirredX = x
      stirredY = y
      lastFrameTime = now
    }

    const samplePointerContext = (now: number, forceCursor = false): void => {
      const movedEnough = Math.hypot(pointerX - lastSampledX, pointerY - lastSampledY) > 3
      if (!forceCursor && !movedEnough && held === lastCursorHeld && lastTarget === lastCursorEl && now - lastSampledAt < 0.08) return
      lastSampledAt = now
      lastSampledX = pointerX
      lastSampledY = pointerY

      const nowMs = now * 1000
      const topEl = typeof document.elementFromPoint === 'function'
        ? document.elementFromPoint(pointerX, pointerY)
        : lastTarget

      if (forceCursor || topEl !== lastDragEl) {
        if (!topEl) {
          overDragRegion = false
        } else {
          const cachedDrag = dragRegionCache.get(topEl)
          if (!forceCursor && cachedDrag && nowMs - cachedDrag.at < DRAG_REGION_TTL_MS) {
            overDragRegion = cachedDrag.drag
          } else {
            overDragRegion = isInDragRegion(topEl)
            dragRegionCache.set(topEl, { drag: overDragRegion, at: nowMs })
          }
        }
        lastDragEl = topEl
        syncBodyClass()
      }

      if (overDragRegion) {
        targetShape = SHAPE_ARROW
        lastCursorEl = topEl
        lastCursorStateKey = topEl ? getElementStateKey(topEl, held) : ''
        lastCssCursor = 'auto'
        lastCursorHeld = held
        return
      }

      const sheetCount = document.styleSheets?.length ?? 0
      if (cursorRulesDirty || sheetCount !== cursorRuleSheetCount) {
        cursorRuleIndex = buildCursorRuleIndex(hideStyle)
        cursorRuleSheetCount = sheetCount
        cursorRulesDirty = false
      }

      const stateKey = topEl ? getElementStateKey(topEl, held) : ''
      const bodyOverrideCursor = document.body?.style.cursor?.trim().toLowerCase() ?? ''
      const hasBodyOverride = Boolean(bodyOverrideCursor && BODY_OVERRIDE_CURSOR_RE.test(bodyOverrideCursor))
      if (forceCursor || hasBodyOverride || topEl !== lastCursorEl || stateKey !== lastCursorStateKey || held !== lastCursorHeld) {
        lastCssCursor = topEl
          ? readUnderlyingCssCursor(topEl, hideStyle, cursorProbeCache, cursorRuleIndex, nowMs, held)
          : 'default'
        targetShape = resolveCursorShape(topEl, lastCssCursor, held)
        lastCursorEl = topEl
        lastCursorStateKey = stateKey
        lastCursorHeld = held
      }

      const mode = prefsRef.current.toneMode
      if (mode === 'dark') {
        targetDark = true
      } else if (mode === 'light') {
        targetDark = false
      } else if (
        forceCursor ||
        (
          (topEl !== lastToneEl || Math.hypot(pointerX - lastToneSampleX, pointerY - lastToneSampleY) > TONE_MOVE_THRESHOLD_PX) &&
          now - lastToneSampleAt >= TONE_RESAMPLE_SECS
        )
      ) {
        targetDark = detectSurfaceDark(pointerX, pointerY, targetDark)
        lastToneSampleAt = now
        lastToneSampleX = pointerX
        lastToneSampleY = pointerY
        lastToneEl = topEl
      }
    }

    const collectBadgeLabels = (now: number, p = prefsRef.current): string[] => {
      const labels: string[] = []
      if (p.copiedBadge && now < copiedUntil) labels.push('Copied')
      if (p.capsBadge && capsLockOn) labels.push('Caps')
      if (p.typingBadge && keyStrokes >= 3 && now - lastKeyAt < 2.5) labels.push('Typing')
      return labels
    }

    const renderFrame = (): void => {
      rafId = 0
      if (disposed) return
      const p = prefsRef.current
      if (!p.enabled || !pointerInside || !windowFocused || overDragRegion || !hasMovedOnce) {
        syncBodyClass()
        return
      }

      const now = performance.now() / 1000
      const dt = Math.max(0.001, Math.min(0.04, now - lastFrameTime))
      lastFrameTime = now

      samplePointerContext(now)
      if (overDragRegion) return

      const calm = Boolean(motionQuery?.matches)
      const exact = p.instant || calm || p.strengthPercent === 0
      const matIdx = materialIndex(p.material)
      const fIdx = feelIndex(p.feel)
      const tintNum = hexToNumber(p.customColor)

      let displayShape = targetShape
      if (displayShape === SHAPE_LOADER) {
        if (waitingSince === null) waitingSince = now
      } else if (waitingSince !== null) {
        if (now - waitingSince > 0.4) {
          tickUntil = now + 0.7
        }
        waitingSince = null
      }
      if (displayShape !== SHAPE_LOADER && now < tickUntil) {
        displayShape = SHAPE_TICK
      }

      const clicked = pendingClick
      pendingClick = false
      const wheel = pendingWheel
      pendingWheel = 0

      if (pointerX !== stirredX || pointerY !== stirredY || held || clicked || wheel !== 0) {
        stirredAt = now
        stirredX = pointerX
        stirredY = pointerY
      }
      const stillSecs = Math.max(0, now - stirredAt)

      const chosenSize = p.sizePercent / 100
      const shaking = shake.step(pointerX, engine.speed, held, now) && p.shakeToFind && !calm
      const targetSize = shaking ? Math.min(4.0, chosenSize * 3.1) : chosenSize
      const feel = computeFeel(fIdx, matIdx, p.stretch, p.strengthPercent / 100)

      engine.step(
        {
          x: pointerX,
          y: pointerY,
          clicked,
          held,
          shape: displayShape,
          scale: 1,
          calm,
          exact,
          size: targetSize,
          dark: targetDark
        },
        feel,
        dt
      )

      const targetBreath = p.breathe && !calm ? breath(stillSecs) : 0
      swell = stillSecs > 0 ? targetBreath : swell * 0.8
      if (swell < 0.0005) swell = 0

      const c = engine.size.x + swell

      if (clicked && p.clicks && !calm) {
        effects.click(pointerX, pointerY, now)
      }
      const trailX = engine.x.x + 4 * c
      const trailY = engine.y.x + 6 * c
      if (held && p.tail && !calm && Math.hypot(trailX - lastDrawnX, trailY - lastDrawnY) > 0.5) {
        effects.drag(trailX, trailY, now)
      }
      lastDrawnX = trailX
      lastDrawnY = trailY

      if (p.drops && !calm) {
        effects.shed(engine.x.x + 9 * c, engine.y.x + 13 * c, engine.x.v, engine.y.v, Math.min(2, c), 1, now)
      }
      if (wheel !== 0 && p.scrollBead && !calm) {
        effects.scroll(wheel)
        engine.scrolled(feel)
      }
      effects.step(now, dt, engine.x.x + 20 * c + 13, engine.y.x + 9 * c)

      const labels = collectBadgeLabels(now, p)
      const reach = tag.reach() + 18 * c
      tag.step(
        engine.x.x,
        engine.y.x,
        labels,
        engine.x.x + reach > viewportW,
        engine.y.x + 20 * c + 50 > viewportH,
        calm,
        dt,
        measureBadgeLabel
      )

      // Clear only the union of the previous and current dirty bounding boxes.
      const cursorPad = Math.max(56, 72 * c)
      let curMinX = Math.min(engine.x.x, pointerX) - cursorPad
      let curMinY = Math.min(engine.y.x, pointerY) - cursorPad
      let curMaxX = Math.max(engine.x.x, pointerX) + cursorPad
      let curMaxY = Math.max(engine.y.x, pointerY) + cursorPad
      const fxBounds = effects.getDirtyBounds(now, 1)
      if (fxBounds) {
        if (fxBounds[0] < curMinX) curMinX = fxBounds[0]
        if (fxBounds[1] < curMinY) curMinY = fxBounds[1]
        if (fxBounds[2] > curMaxX) curMaxX = fxBounds[2]
        if (fxBounds[3] > curMaxY) curMaxY = fxBounds[3]
      }
      const tagBounds = tag.getDirtyBounds(c, 1)
      if (tagBounds) {
        if (tagBounds[0] < curMinX) curMinX = tagBounds[0]
        if (tagBounds[1] < curMinY) curMinY = tagBounds[1]
        if (tagBounds[2] > curMaxX) curMaxX = tagBounds[2]
        if (tagBounds[3] > curMaxY) curMaxY = tagBounds[3]
      }
      const nextDirtyRect: [number, number, number, number] = [
        Math.max(0, Math.floor(curMinX)),
        Math.max(0, Math.floor(curMinY)),
        Math.min(viewportW, Math.ceil(curMaxX)),
        Math.min(viewportH, Math.ceil(curMaxY))
      ]

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      if (lastDirtyRect) {
        const clX = Math.max(0, Math.min(lastDirtyRect[0], nextDirtyRect[0]))
        const clY = Math.max(0, Math.min(lastDirtyRect[1], nextDirtyRect[1]))
        const clR = Math.min(viewportW, Math.max(lastDirtyRect[2], nextDirtyRect[2]))
        const clB = Math.min(viewportH, Math.max(lastDirtyRect[3], nextDirtyRect[3]))
        if (clR > clX && clB > clY) {
          ctx.clearRect(clX, clY, clR - clX, clB - clY)
        }
      } else {
        ctx.clearRect(0, 0, viewportW, viewportH)
      }
      lastDirtyRect = nextDirtyRect

      const opacity = Math.max(0.4, Math.min(1, p.opacityPercent / 100))
      ctx.save()
      ctx.globalAlpha = opacity

      const fxScene = {
        material: matIdx,
        tint: tintNum,
        tone: engine.tone.x,
        u: 1,
        c
      }
      effects.draw(ctx, fxScene, now)

      artist.drawCursor(ctx, engine, [engine.x.x, engine.y.x], {
        material: matIdx,
        tint: tintNum,
        scale: c * (1 / CURSOR_BASE) * 0.94,
        time: now,
        shadow: p.shadow
      })

      tag.draw(ctx, fxScene)

      if (p.realDot && !exact) {
        const behind = Math.hypot(pointerX - engine.x.x, pointerY - engine.y.x)
        const alpha = dotStrength(behind)
        if (alpha > 0.01) {
          drawRealPositionDot(ctx, pointerX, pointerY, 3.6, alpha)
        }
      }

      ctx.restore()

      const badgesPending = (p.copiedBadge && now < copiedUntil) || (p.typingBadge && keyStrokes >= 3 && now - lastKeyAt < 2.5)
      const isBreathingNow = p.breathe && !calm && stillSecs >= 2 && stillSecs < 62
      const activeMotion =
        !engine.atRest() ||
        effects.active() ||
        !tag.atRest(engine.x.x, engine.y.x) ||
        shaking ||
        now < tickUntil ||
        badgesPending

      if (activeMotion) {
        scheduleFrame()
      } else if (isBreathingNow) {
        breathWakeTimer = window.setTimeout(() => {
          breathWakeTimer = 0
          scheduleFrame()
        }, BREATHE_FRAME_MS)
      } else if (p.breathe && !calm && stillSecs < 2) {
        breathWakeTimer = window.setTimeout(() => {
          breathWakeTimer = 0
          scheduleFrame()
        }, Math.max(50, Math.ceil((2.02 - stillSecs) * 1000)))
      }
    }

    const handlePointerMove = (event: PointerEvent): void => {
      if (event.pointerType === 'touch') return
      const now = performance.now() / 1000
      const wasOutside = !pointerInside || !hasMovedOnce
      pointerX = event.clientX
      pointerY = event.clientY
      lastTarget = event.target instanceof Element ? event.target : null
      capsLockOn = Boolean(event.getModifierState?.('CapsLock'))
      pointerInside = true
      hasMovedOnce = true
      if (wasOutside) {
        snapToPointer(pointerX, pointerY, now)
        samplePointerContext(now, true)
      } else if (overDragRegion) {
        // Re-probe while hidden over a drag region so leaving it wakes the RAF loop cleanly.
        samplePointerContext(now, lastTarget !== lastDragEl)
        if (!overDragRegion) {
          snapToPointer(pointerX, pointerY, now)
        }
      }
      scheduleFrame()
    }

    const handlePointerDown = (event: PointerEvent): void => {
      if (event.pointerType === 'touch') return
      const now = performance.now() / 1000
      const wasOutside = !pointerInside || !hasMovedOnce
      pointerX = event.clientX
      pointerY = event.clientY
      held = true
      pendingClick = true
      capsLockOn = Boolean(event.getModifierState?.('CapsLock'))
      lastTarget = event.target instanceof Element ? event.target : null
      pointerInside = true
      hasMovedOnce = true
      if (wasOutside) {
        snapToPointer(pointerX, pointerY, now)
      }
      samplePointerContext(now, wasOutside)
      scheduleFrame()
    }

    const handlePointerUp = (): void => {
      held = false
      samplePointerContext(performance.now() / 1000, false)
      scheduleFrame()
    }

    const handlePointerEnter = (event: PointerEvent): void => {
      if (event.pointerType === 'touch') return
      const now = performance.now() / 1000
      const wasOutside = !pointerInside || !hasMovedOnce
      pointerInside = true
      hasMovedOnce = true
      pointerX = event.clientX
      pointerY = event.clientY
      capsLockOn = Boolean(event.getModifierState?.('CapsLock'))
      if (wasOutside) {
        snapToPointer(pointerX, pointerY, now)
      }
      samplePointerContext(now, true)
      syncBodyClass()
      scheduleFrame()
    }

    const handlePointerLeave = (): void => {
      pointerInside = false
      held = false
      overDragRegion = false
      lastCursorEl = null
      effects.clear()
      clearScheduled()
      syncBodyClass()
    }

    const handleMouseOut = (event: MouseEvent): void => {
      if (event.relatedTarget === null) {
        handlePointerLeave()
      }
    }

    const handleWheel = (event: WheelEvent): void => {
      if (!pointerInside || event.ctrlKey) return
      // Normalize browser deltaY to Glide's 120-per-notch convention
      const notchDelta = event.deltaMode === 1 ? event.deltaY * 40 : event.deltaY * 1.2
      pendingWheel -= notchDelta
      scheduleFrame()
    }

    const handleKeyDown = (event: KeyboardEvent): void => {
      const now = performance.now() / 1000
      const prevCaps = capsLockOn
      capsLockOn = Boolean(event.getModifierState?.('CapsLock'))
      const p = prefsRef.current
      let shouldWake = p.capsBadge && capsLockOn !== prevCaps
      if (!event.ctrlKey && !event.metaKey && !event.altKey && !MODIFIER_ONLY_KEYS.has(event.key) && !/^F\d{1,2}$/.test(event.key)) {
        if (now - lastKeyAt > (keyStrokes >= 3 ? 2.5 : 1.2)) {
          keyStrokes = 0
        }
        keyStrokes += 1
        lastKeyAt = now
        if (p.typingBadge) shouldWake = true
      }
      if (shouldWake) {
        scheduleFrame()
      }
    }

    const handleKeyUp = (event: KeyboardEvent): void => {
      const prevCaps = capsLockOn
      capsLockOn = Boolean(event.getModifierState?.('CapsLock'))
      if (prefsRef.current.capsBadge && capsLockOn !== prevCaps) {
        scheduleFrame()
      }
    }

    const handleCopy = (): void => {
      copiedUntil = performance.now() / 1000 + 1.8
      scheduleFrame()
    }

    const handleFocus = (): void => {
      windowFocused = true
      syncBodyClass()
      scheduleFrame()
    }

    const handleBlur = (): void => {
      windowFocused = false
      held = false
      pointerInside = false
      overDragRegion = false
      lastCursorEl = null
      lastSampledAt = -1
      effects.clear()
      clearScheduled()
      syncBodyClass()
    }

    const handleVisibilityChange = (): void => {
      if (document.visibilityState === 'hidden') {
        handleBlur()
      } else {
        windowFocused = document.hasFocus()
        syncBodyClass()
      }
    }

    const handleResize = (): void => {
      syncCanvasSize()
      scheduleFrame()
    }

    syncCanvasSize()
    syncBodyClass()

    window.addEventListener('pointermove', handlePointerMove, { passive: true })
    window.addEventListener('pointerdown', handlePointerDown, { passive: true })
    window.addEventListener('pointerup', handlePointerUp, { passive: true })
    window.addEventListener('pointercancel', handlePointerUp, { passive: true })
    window.addEventListener('wheel', handleWheel, { passive: true })
    window.addEventListener('keydown', handleKeyDown, { passive: true })
    window.addEventListener('keyup', handleKeyUp, { passive: true })
    window.addEventListener('copy', handleCopy, { passive: true })
    window.addEventListener('cut', handleCopy, { passive: true })
    window.addEventListener('focus', handleFocus)
    window.addEventListener('blur', handleBlur)
    window.addEventListener('resize', handleResize)
    document.addEventListener('visibilitychange', handleVisibilityChange)
    document.documentElement.addEventListener('pointerenter', handlePointerEnter, { passive: true })
    document.documentElement.addEventListener('pointerleave', handlePointerLeave, { passive: true })
    document.addEventListener('mouseout', handleMouseOut, { passive: true })

    const unsubscribeStore = useGlideCursorStore.subscribe(() => {
      syncBodyClass()
      if (!prefsRef.current.enabled) {
        effects.clear()
        clearScheduled()
        return
      }
      lastSampledAt = -1
      lastToneSampleAt = -1
      lastToneEl = null
      lastDragEl = null
      lastCursorEl = null
      lastCursorStateKey = ''
      if (pointerInside && hasMovedOnce) {
        samplePointerContext(performance.now() / 1000, true)
      }
      scheduleFrame()
    })

    return () => {
      disposed = true
      modalObserver?.disconnect()
      headObserver?.disconnect()
      if (topLayerRescanTimer !== 0) {
        window.clearTimeout(topLayerRescanTimer)
        topLayerRescanTimer = 0
      }
      document.removeEventListener('toggle', handleTopLayerToggle, true)
      try {
        const popoverCanvas = canvas as HTMLCanvasElement & { hidePopover?: () => void }
        if (typeof popoverCanvas.hidePopover === 'function' && popoverCanvas.matches(':popover-open')) {
          popoverCanvas.hidePopover()
        }
      } catch {
        // Ignore teardown errors if already disconnected
      }
      clearScheduled()
      unsubscribeStore()
      document.body.classList.remove(ACTIVE_BODY_CLASS)
      window.removeEventListener('pointermove', handlePointerMove)
      window.removeEventListener('pointerdown', handlePointerDown)
      window.removeEventListener('pointerup', handlePointerUp)
      window.removeEventListener('pointercancel', handlePointerUp)
      window.removeEventListener('wheel', handleWheel)
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('keyup', handleKeyUp)
      window.removeEventListener('copy', handleCopy)
      window.removeEventListener('cut', handleCopy)
      window.removeEventListener('focus', handleFocus)
      window.removeEventListener('blur', handleBlur)
      window.removeEventListener('resize', handleResize)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      document.documentElement.removeEventListener('pointerenter', handlePointerEnter)
      document.documentElement.removeEventListener('pointerleave', handlePointerLeave)
      document.removeEventListener('mouseout', handleMouseOut)
      if (ownsHideStyle && hideStyle.parentNode) {
        hideStyle.parentNode.removeChild(hideStyle)
      }
    }
  }, [])

  const overlay = (
    <canvas
      ref={canvasRef}
      className="glide-cursor-canvas"
      aria-hidden="true"
      popover="manual"
    />
  )

  return typeof document !== 'undefined' && document.body
    ? createPortal(overlay, document.body)
    : overlay
}
