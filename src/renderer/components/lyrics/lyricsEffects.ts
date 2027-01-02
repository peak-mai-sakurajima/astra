import type { LineData } from '../../vendor/braccato/core/index.js'
import {
  catmullRom,
  sustainedGlowIntensity,
  sustainedGoldFactor,
  sustainedLengthBias,
  sustainedLineDisplacement,
  sustainedNeighborPush,
  sustainedScaleEnvelope,
  sustainedTextShadow,
  sustainedVibrato,
  threadPalette,
  threadParticleColor,
  threadTrailLifetimeMs
} from '../../utils/lyricsEmphasis'

export interface LyricsEffectsSettings {
  sustainedVocalEnabled: boolean
  sustainedVocalThresholdMs: number
  sustainedVocalGoldenThresholdMs: number
  lyricThreadEnabled: boolean
  lyricThreadParticlesEnabled: boolean
  threadWordHitEnabled: boolean
}

export interface LyricsEffectsHost {
  getLines: () => readonly LineData[]
  getContainer: () => HTMLElement | null
  getSettings: () => LyricsEffectsSettings
  prefersReducedMotion: () => boolean
}

const SUSTAIN_ATTR = 'data-sustained-vocal'
const NEIGHBOR_ATTR = 'data-sustained-neighbor'
const DISPLACED_ATTR = 'data-sustained-displaced'
const HIT_ATTR = 'data-thread-hit'
const ROMANIZED_CLASS = 'blyrics--romanized'
const ROMANIZED_SELECTOR = '.blyrics--romanized'
const WORD_SELECTOR = '.blyrics--word:not(.blyrics-word-highlight)'
const HIGHLIGHT_WORD_SELECTOR = '.blyrics-word-highlight'
const BACKGROUND_SELECTOR = '.blyrics-background-line, .blyrics-background-lyric'
const THREAD_CANVAS_CLASS = 'braccato-thread-canvas'
const MAX_PARTICLES = 90
const MAX_STREAMS = 4
const JUMP_RESET_SECONDS = 0.8
const MAX_THREAD_DPR = 1.5
const MAX_THREAD_CANVAS_PIXELS = 4_000_000
const MIN_EFFECTS_FRAME_INTERVAL_MS = 12

interface ThreadPoint {
  x: number
  y: number
  time: number
  sustained: boolean
  jump: boolean
}

interface ThreadStream {
  trail: ThreadPoint[]
  headX: number
  headY: number
  initialized: boolean
  active: boolean
  alpha: number
  sustained: boolean
  key: string | null
  lineIndex: number
}

interface ThreadTarget {
  x: number
  y: number
  sustained: boolean
  stream: number
  key: string
  lineIndex: number
  hitElement: HTMLElement | null
}

interface Particle {
  x: number
  y: number
  vx: number
  vy: number
  alpha: number
  decay: number
  radius: number
  color: string
}

interface CachedLineMeta {
  partsLength: number
  firstPartEl: HTMLElement | undefined
  childCount: number
  ownParts: LineData['parts']
  mainParts: LineData['parts']
  bgParts: LineData['parts']
  duet: boolean
  rtl: boolean
  romanizedWords: HTMLElement[]
  romanizedHighlightWords: HTMLElement[]
  pronunciationLeadAttr: string | null
  containerLeadAttr: string | null
  leadRomanized: boolean
}

function createStream(): ThreadStream {
  return {
    trail: [],
    headX: 0,
    headY: 0,
    initialized: false,
    active: false,
    alpha: 0,
    sustained: false,
    key: null,
    lineIndex: -1
  }
}

const STYLE_PROPS = [
  'transform',
  'opacity',
  'transition',
  'filter',
  'text-shadow',
  'transform-origin',
  'will-change',
  'display',
  'position',
  'z-index',
  'overflow'
] as const

export class LyricsEffects {
  private readonly host: LyricsEffectsHost
  private readonly written = new WeakMap<HTMLElement, Map<string, string>>()
  private lineMetaCache = new WeakMap<LineData, CachedLineMeta>()
  private touched = new Set<HTMLElement>()
  private canvas: HTMLCanvasElement | null = null
  private context: CanvasRenderingContext2D | null = null
  private canvasHasContent = false
  private pixelRatio = 1
  private streams: ThreadStream[] = Array.from({ length: MAX_STREAMS }, createStream)
  private particles: Particle[] = []
  private wiggleBuffer = new Float32Array(128)
  private hitWords = new WeakSet<HTMLElement>()
  private lastFrameAt = 0
  private lastEffectTickAt = 0
  private lastLyricTime = -1
  private resizeObserver: ResizeObserver | null = null
  private destroyed = false

  constructor(host: LyricsEffectsHost) {
    this.host = host
  }

  invalidateLineCache(): void {
    this.lineMetaCache = new WeakMap<LineData, CachedLineMeta>()
  }

  tick(lyricTimeSeconds: number, isPlaying: boolean): void {
    if (this.destroyed) return
    const settings = this.host.getSettings()
    const reduced = this.host.prefersReducedMotion()
    const lines = this.host.getLines()

    const isFirstTick = this.lastLyricTime < 0
    const isJump = !isFirstTick && Math.abs(lyricTimeSeconds - this.lastLyricTime) > JUMP_RESET_SECONDS
    if (isJump) {
      this.resetThread()
      this.hitWords = new WeakSet<HTMLElement>()
    }

    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now()
    if (
      isPlaying &&
      !isFirstTick &&
      !isJump &&
      nowMs - this.lastEffectTickAt < MIN_EFFECTS_FRAME_INTERVAL_MS
    ) {
      return
    }
    this.lastEffectTickAt = nowMs
    this.lastLyricTime = lyricTimeSeconds

    const sustainedActive = settings.sustainedVocalEnabled && !reduced && isPlaying && lines.length > 0
    const threadActive = settings.lyricThreadEnabled && !reduced && isPlaying && lines.length > 0
    let hasWindowMatch = false
    if (sustainedActive || threadActive) {
      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i]
        if (lyricTimeSeconds >= line.time - 0.2 && lyricTimeSeconds <= line.time + line.duration + 0.3 && line.parts && line.parts.length > 0) {
          hasWindowMatch = true
          break
        }
      }
    }
    const shouldInspectDom = sustainedActive ? (hasWindowMatch || this.touched.size > 0) : false
    const shouldCollectThread = threadActive && (hasWindowMatch || this.canvasHasContent)
    const container = (shouldInspectDom || shouldCollectThread) ? this.host.getContainer() : null
    const containerLeadAttr = container ? container.getAttribute('data-pronunciation-lead') : null

    // Read phase first: gather thread target DOM measurements BEFORE tickSustained mutates inline styles,
    // avoiding forced synchronous layout thrash on every animation frame.
    let pendingTargets: ThreadTarget[] | null = null
    if (shouldCollectThread && container) {
      const context = this.ensureCanvas(container)
      if (context && this.canvas) {
        const origin = container.getBoundingClientRect()
        pendingTargets = this.collectTargets(lines, lyricTimeSeconds, origin, settings, containerLeadAttr)
      }
    }

    if (shouldInspectDom && hasWindowMatch) {
      this.tickSustained(lines, lyricTimeSeconds, settings, containerLeadAttr)
    } else if (this.touched.size > 0) {
      this.clearSustained()
    }

    if (pendingTargets !== null) {
      this.tickThreadWithTargets(pendingTargets, settings)
    } else if (this.canvas) {
      this.hideThread()
    }
  }

  reset(): void {
    this.clearSustained()
    this.resetThread()
    this.lineMetaCache = new WeakMap<LineData, CachedLineMeta>()
    this.hitWords = new WeakSet<HTMLElement>()
    this.lastLyricTime = -1
    this.lastEffectTickAt = 0
  }

  destroy(): void {
    if (this.destroyed) return
    this.clearSustained()
    this.resetThread()
    this.resizeObserver?.disconnect()
    this.resizeObserver = null
    this.canvas?.remove()
    this.canvas = null
    this.context = null
    this.destroyed = true
  }

  // -- Line metadata caching ------------------------------------------------------------------

  private getLineMeta(line: LineData, containerLeadAttr: string | null): CachedLineMeta {
    const parts = line.parts ?? []
    const firstPartEl = parts[0]?.lyricElement
    const childCount = line.lyricElement.children.length
    const lineLeadAttr = line.lyricElement.getAttribute('data-pronunciation-lead')
    const cached = this.lineMetaCache.get(line)

    if (
      cached &&
      cached.partsLength === parts.length &&
      cached.firstPartEl === firstPartEl &&
      cached.childCount === childCount &&
      cached.pronunciationLeadAttr === lineLeadAttr &&
      cached.containerLeadAttr === containerLeadAttr
    ) {
      return cached
    }

    const ownParts: LineData['parts'] = []
    const mainParts: LineData['parts'] = []
    const bgParts: LineData['parts'] = []

    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i]
      if (part.lyricElement.closest(ROMANIZED_SELECTOR)) continue
      ownParts.push(part)
      if (part.lyricElement.closest(BACKGROUND_SELECTOR)) {
        bgParts.push(part)
      } else {
        mainParts.push(part)
      }
    }

    let romanizedEl: HTMLElement | null = null
    const children = line.lyricElement.children
    for (let i = 0; i < children.length; i += 1) {
      const child = children[i]
      if (child instanceof HTMLElement && child.classList.contains(ROMANIZED_CLASS)) {
        romanizedEl = child
        break
      }
    }

    const romanizedWords = romanizedEl
      ? Array.from(romanizedEl.querySelectorAll<HTMLElement>(WORD_SELECTOR))
      : []
    const romanizedHighlightWords = romanizedEl
      ? Array.from(romanizedEl.querySelectorAll<HTMLElement>(HIGHLIGHT_WORD_SELECTOR))
      : []

    const agent = line.lyricElement.dataset.agent ?? ''
    const duet = agent === 'v2' || agent === 'v3'
    const rtl =
      line.lyricElement.getAttribute('data-direction') === 'rtl' ||
      line.lyricElement.classList.contains('blyrics-rtl') ||
      Boolean(line.lyricElement.closest("[dir='rtl'], .blyrics-rtl"))
    const leadRomanized =
      lineLeadAttr === 'true' ||
      containerLeadAttr === 'true' ||
      Boolean(line.lyricElement.closest("[data-pronunciation-lead='true']"))

    const meta: CachedLineMeta = {
      partsLength: parts.length,
      firstPartEl,
      childCount,
      ownParts,
      mainParts,
      bgParts,
      duet,
      rtl,
      romanizedWords,
      romanizedHighlightWords,
      pronunciationLeadAttr: lineLeadAttr,
      containerLeadAttr,
      leadRomanized
    }
    this.lineMetaCache.set(line, meta)
    return meta
  }

  // -- Sustained vocal emphasis ---------------------------------------------------------------

  private setStyle(element: HTMLElement, name: string, value: string): void {
    let map = this.written.get(element)
    if (!map) {
      map = new Map()
      this.written.set(element, map)
    }
    if (map.get(name) === value) return
    map.set(name, value)
    element.style.setProperty(name, value, 'important')
  }

  private mark(element: HTMLElement): void {
    this.touched.add(element)
  }

  private releaseElement(element: HTMLElement): void {
    const displaced = element.hasAttribute(DISPLACED_ATTR)
    for (const prop of STYLE_PROPS) {
      if (displaced && (prop === 'transform' || prop === 'opacity' || prop === 'transition')) continue
      element.style.removeProperty(prop)
    }
    if (displaced) {
      element.style.setProperty('transition', 'transform 0.25s cubic-bezier(0.16, 1, 0.3, 1), opacity 0.25s ease')
      element.style.removeProperty('transform')
      element.style.removeProperty('opacity')
      window.setTimeout(() => {
        if (!this.destroyed && !element.hasAttribute(DISPLACED_ATTR)) {
          element.style.removeProperty('transition')
        }
      }, 260)
      element.removeAttribute(DISPLACED_ATTR)
    }
    element.removeAttribute(SUSTAIN_ATTR)
    element.removeAttribute(NEIGHBOR_ATTR)
    this.written.delete(element)
  }

  private clearSustained(): void {
    for (const element of this.touched) this.releaseElement(element)
    this.touched.clear()
  }

  private tickSustained(
    lines: readonly LineData[],
    time: number,
    settings: LyricsEffectsSettings,
    containerLeadAttr: string | null
  ): void {
    const thresholdS = settings.sustainedVocalThresholdMs / 1000
    const goldenS = settings.sustainedVocalGoldenThresholdMs / 1000
    const live = new Set<HTMLElement>()

    for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
      const line = lines[lineIndex]
      if (time < line.time - 0.5 || time > line.time + line.duration + 0.5) continue
      if (!line.parts || line.parts.length === 0) continue

      const meta = this.getLineMeta(line, containerLeadAttr)
      const ownParts = meta.ownParts
      const romanizedWords = meta.leadRomanized ? meta.romanizedWords : []

      for (let partIndex = 0; partIndex < ownParts.length; partIndex += 1) {
        const part = ownParts[partIndex]
        if (part.duration < thresholdS) continue
        if (time < part.time || time > part.time + part.duration) continue

        let target: HTMLElement = part.lyricElement
        let highlight: HTMLElement | undefined = part.highlightElement
        if (meta.leadRomanized && romanizedWords.length > 0) {
          const ratio = ownParts.length > 1 ? partIndex / (ownParts.length - 1) : 0
          const romIndex = Math.min(romanizedWords.length - 1, Math.round(ratio * (romanizedWords.length - 1)))
          target = romanizedWords[romIndex]
          highlight = romIndex < meta.romanizedHighlightWords.length
            ? meta.romanizedHighlightWords[romIndex]
            : undefined
        }

        const progress = part.duration > 0 ? Math.max(0, Math.min(1, (time - part.time) / part.duration)) : 0
        const bias = sustainedLengthBias(part.duration, thresholdS)
        const scale = sustainedScaleEnvelope(progress, 1.08 + 0.42 * bias)
        const vibrato = sustainedVibrato(time, progress)
        const gold = sustainedGoldFactor(part.duration, thresholdS, goldenS)
        const rawIntensity = sustainedGlowIntensity(progress, bias)
        // Quantize text-shadow updates to 4 discrete steps so glyph blurs are rarely re-rasterized,
        // while transform (scale + vibrato) updates smoothly on the compositor.
        const quantizedIntensity = Math.round(rawIntensity * 4) / 4
        const quantizedGold = Math.round(gold * 4) / 4
        const glow = sustainedTextShadow(quantizedIntensity, quantizedGold)
        const transform = `scale(${scale.toFixed(3)}) translate(${vibrato.x.toFixed(2)}px, ${vibrato.y.toFixed(2)}px)`

        // Render the sustained halo on the unmasked base word element so per-letter
        // reveal masks on highlightLetterElements never clip text-shadow into boxes.
        this.applyEmphasis(target, transform, glow.textShadow, live)
        if (highlight) this.applyEmphasis(highlight, transform, 'none', live)

        const swell = Math.sin(progress * Math.PI)
        this.pushNeighbors(ownParts, partIndex, swell, bias, meta.rtl, live)
        this.displaceLines(lines, lineIndex, swell, bias, live)
        this.releaseStale(live)
        return
      }
    }

    this.releaseStale(live)
  }

  private applyEmphasis(element: HTMLElement, transform: string, textShadow: string, live: Set<HTMLElement>): void {
    if (element.getAttribute(SUSTAIN_ATTR) !== 'active') {
      this.setStyle(element, 'display', 'inline-block')
      this.setStyle(element, 'will-change', 'transform')
      this.setStyle(element, 'transform-origin', 'center 80%')
      this.setStyle(element, 'filter', 'none')
      this.setStyle(element, 'overflow', 'visible')
      element.setAttribute(SUSTAIN_ATTR, 'active')
    }
    this.setStyle(element, 'transform', transform)
    this.setStyle(element, 'text-shadow', textShadow)
    live.add(element)
    this.mark(element)
  }

  private pushNeighbors(
    parts: LineData['parts'],
    activeIndex: number,
    swell: number,
    bias: number,
    rtl: boolean,
    live: Set<HTMLElement>
  ): void {
    for (let index = 0; index < parts.length; index += 1) {
      if (index === activeIndex) continue
      const distance = Math.abs(index - activeIndex)
      const push = sustainedNeighborPush(distance, index < activeIndex ? 'before' : 'after', swell, bias, rtl)
      if (!push) continue
      const part = parts[index]
      const origin = rtl
        ? (index < activeIndex ? 'left center' : 'right center')
        : (index < activeIndex ? 'right center' : 'left center')
      for (const element of [part.lyricElement, part.highlightElement]) {
        if (!element) continue
        if (element.getAttribute(NEIGHBOR_ATTR) !== 'true') {
          this.setStyle(element, 'display', 'inline-block')
          this.setStyle(element, 'transform-origin', origin)
          element.setAttribute(NEIGHBOR_ATTR, 'true')
        }
        this.setStyle(element, 'transform', `translateX(${push.translateX.toFixed(2)}px) scale(${push.scale.toFixed(3)})`)
        live.add(element)
        this.mark(element)
      }
    }
  }

  private displaceLines(
    lines: readonly LineData[],
    activeLine: number,
    swell: number,
    bias: number,
    live: Set<HTMLElement>
  ): void {
    const { offsetPx, opacity } = sustainedLineDisplacement(swell, bias)
    for (const direction of [-1, 1]) {
      const neighbor = lines[activeLine + direction]
      if (!neighbor) continue
      const element = neighbor.lyricElement
      const side = direction < 0 ? 'above' : 'below'
      if (element.getAttribute(DISPLACED_ATTR) !== side) {
        this.setStyle(element, 'transition', 'none')
        element.setAttribute(DISPLACED_ATTR, side)
      }
      this.setStyle(element, 'transform', `translateY(${(direction < 0 ? -offsetPx : offsetPx).toFixed(2)}px)`)
      this.setStyle(element, 'opacity', opacity.toFixed(2))
      live.add(element)
      this.mark(element)
    }
  }

  private releaseStale(live: Set<HTMLElement>): void {
    for (const element of this.touched) {
      if (live.has(element)) continue
      this.releaseElement(element)
      this.touched.delete(element)
    }
  }

  // -- Lyric thread ---------------------------------------------------------------------------

  private ensureCanvas(container: HTMLElement): CanvasRenderingContext2D | null {
    if (this.canvas && this.canvas.isConnected && this.canvas.parentElement === container && this.context) {
      return this.context
    }
    this.canvas?.remove()
    const canvas = document.createElement('canvas')
    canvas.className = THREAD_CANVAS_CLASS
    canvas.setAttribute('aria-hidden', 'true')
    container.appendChild(canvas)
    this.canvas = canvas
    this.context = canvas.getContext('2d')
    this.canvasHasContent = false
    this.resizeObserver?.disconnect()
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        const current = this.host.getContainer()
        if (current) this.syncCanvasSize(current)
      })
      this.resizeObserver.observe(container)
    }
    this.syncCanvasSize(container)
    return this.context
  }

  private applyCanvasDimensions(rawWidth: number, rawHeight: number): void {
    const canvas = this.canvas
    if (!canvas) return
    const width = Math.max(1, rawWidth)
    const height = Math.max(1, rawHeight)
    const dpr = Math.min(window.devicePixelRatio || 1, MAX_THREAD_DPR)
    const area = width * height
    const ratio = Math.min(dpr, area * dpr * dpr > MAX_THREAD_CANVAS_PIXELS ? Math.sqrt(MAX_THREAD_CANVAS_PIXELS / area) : dpr)
    this.pixelRatio = Math.max(0.1, ratio)
    const pixelWidth = Math.floor(width * this.pixelRatio)
    const pixelHeight = Math.floor(height * this.pixelRatio)
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth
      canvas.height = pixelHeight
      this.canvasHasContent = false
    }
  }

  private syncCanvasSize(container: HTMLElement): void {
    const rect = container.getBoundingClientRect()
    this.applyCanvasDimensions(rect.width, rect.height)
  }

  private hideThread(): void {
    if (!this.canvas) return
    this.resetThread()
  }

  private resetThread(): void {
    for (const stream of this.streams) {
      stream.trail.length = 0
      stream.initialized = false
      stream.active = false
      stream.alpha = 0
      stream.sustained = false
      stream.key = null
      stream.lineIndex = -1
    }
    this.particles.length = 0
    this.lastFrameAt = 0
    if (this.canvas && this.context && this.canvasHasContent) {
      this.context.setTransform(1, 0, 0, 1, 0, 0)
      this.context.clearRect(0, 0, this.canvas.width, this.canvas.height)
      this.canvasHasContent = false
    }
  }

  private spawnParticles(x: number, y: number, count: number, golden: boolean, stream: number, settings: LyricsEffectsSettings): void {
    if (!settings.lyricThreadParticlesEnabled) return
    const color = threadParticleColor(stream, golden)
    for (let index = 0; index < count; index += 1) {
      if (this.particles.length >= MAX_PARTICLES) return
      const angle = golden ? Math.random() * Math.PI * 2 : 1.3 * Math.PI + (Math.random() - 0.5) * 1.2
      const speed = golden ? 0.35 + 0.9 * Math.random() : 0.25 + 0.7 * Math.random()
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 0.25,
        alpha: 0.85,
        decay: 0.03 + 0.03 * Math.random(),
        radius: golden ? 0.7 + 0.7 * Math.random() : 0.5 + 0.5 * Math.random(),
        color
      })
    }
  }

  private wordHit(element: HTMLElement, x: number, y: number, stream: number, settings: LyricsEffectsSettings): void {
    this.spawnParticles(x, y, 5, false, stream, settings)
    try {
      element.setAttribute(HIT_ATTR, 'active')
    } catch {
      // The element may have been removed between frames.
    }
    if (!element.hasAttribute(SUSTAIN_ATTR) && typeof element.animate === 'function') {
      try {
        // Pure compositor transform avoids software offscreen filter rasterization on every hit word.
        element.animate(
          [
            { transform: 'scale(1.1) translateY(-1px)' },
            { transform: 'scale(1) translateY(0)' }
          ],
          { duration: 220, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' }
        )
      } catch {
        // Animation is decoration only.
      }
    }
  }

  private collectTargets(
    lines: readonly LineData[],
    time: number,
    origin: DOMRect,
    settings: LyricsEffectsSettings,
    containerLeadAttr: string | null
  ): ThreadTarget[] {
    const targets: ThreadTarget[] = []
    const seen = new Map<string, number>()
    const sustainedThresholdS = settings.sustainedVocalThresholdMs / 1000

    for (let lineIndex = 0; lineIndex < lines.length && targets.length < MAX_STREAMS; lineIndex += 1) {
      const line = lines[lineIndex]
      if (time < line.time - 0.2 || time > line.time + line.duration + 0.3) continue
      if (!line.parts || line.parts.length === 0) continue

      const meta = this.getLineMeta(line, containerLeadAttr)
      const romanizedWords = meta.leadRomanized ? meta.romanizedWords : []
      const groups: Array<{ group: LineData['parts']; isBackground: boolean }> = []
      if (meta.mainParts.length > 0) groups.push({ group: meta.mainParts, isBackground: false })
      if (meta.bgParts.length > 0) groups.push({ group: meta.bgParts, isBackground: true })

      for (const { group, isBackground } of groups) {
        if (targets.length >= MAX_STREAMS) break
        const active = group.find((part) => time >= part.time && time <= part.time + part.duration)
        if (!active) continue

        const kind = meta.duet ? (isBackground ? 'duet-sub' : 'duet') : (isBackground ? 'sub' : 'lead')
        const count = seen.get(kind) ?? 0
        seen.set(kind, count + 1)
        const key = count === 0 ? `vocal-${kind}` : `vocal-${kind}-${count}`
        let stream = 0
        if (kind === 'lead') stream = count === 0 ? 0 : 1
        else if (kind === 'duet') stream = count === 0 ? 1 : 0
        else if (kind === 'sub') stream = count === 0 ? 2 : 3
        else stream = count === 0 ? 3 : 2

        const progress = active.duration > 0 ? Math.max(0, Math.min(1, (time - active.time) / active.duration)) : 0.5
        let element: HTMLElement = active.lyricElement
        if (meta.leadRomanized && romanizedWords.length > 0) {
          const index = group.indexOf(active)
          const ratio = group.length > 1 ? index / (group.length - 1) : 0
          element = romanizedWords[Math.min(romanizedWords.length - 1, Math.round(ratio * (romanizedWords.length - 1)))]
        }
        const rect = element.getBoundingClientRect()
        if (rect.width <= 0 && rect.height <= 0) continue
        const x = rect.left - origin.left + rect.width * progress
        const y = rect.bottom - origin.top - 1
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue

        let hitElement: HTMLElement | null = null
        if (!this.hitWords.has(element)) {
          this.hitWords.add(element)
          if (settings.threadWordHitEnabled) hitElement = element
        }
        targets.push({
          x,
          y,
          sustained: settings.sustainedVocalEnabled && active.duration >= sustainedThresholdS && targets.length === 0,
          stream,
          key,
          lineIndex,
          hitElement
        })
      }
    }
    return targets
  }

  private tickThreadWithTargets(
    targets: ThreadTarget[],
    settings: LyricsEffectsSettings
  ): void {
    const context = this.context
    const canvas = this.canvas
    if (!context || !canvas) return

    for (const target of targets) {
      if (target.hitElement) {
        this.wordHit(target.hitElement, target.x, target.y, target.stream, settings)
      }
    }

    let now = performance.now()
    if (now <= this.lastFrameAt) now = this.lastFrameAt + 0.001
    const dt = Math.min(0.05, Math.max(0.001, this.lastFrameAt > 0 ? (now - this.lastFrameAt) / 1000 : 0.016))
    this.lastFrameAt = now

    if (this.canvasHasContent) {
      context.setTransform(1, 0, 0, 1, 0, 0)
      context.clearRect(0, 0, canvas.width, canvas.height)
      this.canvasHasContent = false
    }

    const assigned: Array<ThreadTarget | null> = [null, null, null, null]
    const used = new Set<ThreadTarget>()
    this.streams.forEach((stream, index) => {
      if (!stream.key) return
      const match = targets.find((target) => !used.has(target) && target.key === stream.key)
      if (match) {
        assigned[index] = match
        used.add(match)
      }
    })
    for (const target of targets) {
      if (used.has(target)) continue
      if (assigned[target.stream] === null) {
        assigned[target.stream] = target
        used.add(target)
      }
    }
    for (const target of targets) {
      if (used.has(target)) continue
      const free = assigned.findIndex((entry) => entry === null)
      if (free === -1) break
      assigned[free] = target
      used.add(target)
    }

    let anyDrawable = this.particles.length > 0

    this.streams.forEach((stream, index) => {
      const target = assigned[index]
      if (target) {
        const lineChanged = stream.initialized && stream.lineIndex !== -1 && stream.lineIndex !== target.lineIndex
        stream.key = target.key
        stream.lineIndex = target.lineIndex
        stream.active = true
        stream.sustained = target.sustained
        stream.alpha += (1 - stream.alpha) * (1 - Math.exp(-14 * dt))
        if (stream.initialized) {
          const distance = Math.hypot(stream.headX - target.x, stream.headY - target.y)
          if (lineChanged || Math.abs(target.y - stream.headY) > 36 || distance > 260) {
            stream.headX = target.x
            stream.headY = target.y
            stream.trail.push({ x: target.x, y: target.y, time: now, sustained: target.sustained, jump: true })
          } else {
            const follow = 1 - Math.exp(-24 * dt)
            stream.headX += (target.x - stream.headX) * follow
            stream.headY += (target.y - stream.headY) * follow
            stream.trail.push({ x: stream.headX, y: stream.headY, time: now, sustained: target.sustained, jump: false })
          }
        } else {
          stream.headX = target.x
          stream.headY = target.y
          stream.initialized = true
          stream.trail.push({ x: target.x, y: target.y, time: now, sustained: target.sustained, jump: true })
        }
        if (settings.lyricThreadParticlesEnabled && (Math.random() < 0.42 || target.sustained)) {
          this.spawnParticles(stream.headX, stream.headY, 1, target.sustained, index, settings)
        }
      } else {
        stream.active = false
        stream.alpha += (0 - stream.alpha) * (1 - Math.exp(-4 * dt))
        if (stream.alpha < 0.01) {
          stream.initialized = false
          stream.alpha = 0
          stream.trail.length = 0
          stream.key = null
          stream.lineIndex = -1
        }
      }

      const lifetime = threadTrailLifetimeMs(stream.sustained, false)
      let drop = 0
      while (drop < stream.trail.length && now - stream.trail[drop].time > lifetime) drop += 1
      if (stream.active && stream.trail.length - drop < 2) drop = Math.max(0, stream.trail.length - 2)
      if (drop > 0) stream.trail.splice(0, drop)
      if (stream.trail.length >= 2 && stream.alpha > 0.01) anyDrawable = true
      if (this.particles.length > 0) anyDrawable = true
    })

    if (!anyDrawable) return

    context.save()
    context.setTransform(this.pixelRatio, 0, 0, this.pixelRatio, 0, 0)
    this.drawParticles(context, settings)
    this.streams.forEach((stream, index) => this.drawStream(context, stream, index, now))
    context.restore()
    this.canvasHasContent = true
  }

  private drawParticles(context: CanvasRenderingContext2D, settings: LyricsEffectsSettings): void {
    if (!settings.lyricThreadParticlesEnabled) {
      this.particles.length = 0
      return
    }
    const previous = context.globalAlpha
    for (let index = this.particles.length - 1; index >= 0; index -= 1) {
      const particle = this.particles[index]
      particle.x += particle.vx
      particle.y += particle.vy
      particle.alpha -= particle.decay
      if (particle.alpha <= 0) {
        this.particles[index] = this.particles[this.particles.length - 1]
        this.particles.pop()
        continue
      }
      context.beginPath()
      context.arc(particle.x, particle.y, particle.radius, 0, Math.PI * 2)
      context.globalAlpha = Math.max(0, Math.min(1, particle.alpha))
      context.fillStyle = particle.color
      context.fill()
    }
    context.globalAlpha = previous
  }

  private ensureWiggleCapacity(count: number): Float32Array {
    if (count > this.wiggleBuffer.length) {
      this.wiggleBuffer = new Float32Array(Math.max(count, this.wiggleBuffer.length * 2))
    }
    return this.wiggleBuffer
  }

  private drawStream(context: CanvasRenderingContext2D, stream: ThreadStream, index: number, now: number): void {
    const trail = stream.trail
    if (trail.length < 2 || stream.alpha <= 0.01) return
    const lifetime = threadTrailLifetimeMs(stream.sustained, false)
    const phase = 0.005 * now + 1.5 * index
    const count = trail.length
    const wiggle = this.ensureWiggleCapacity(count)
    for (let i = 0; i < count; i += 1) {
      const age = Math.sin(Math.max(0, Math.min(1, (now - trail[i].time) / lifetime)) * Math.PI)
      const wave = Math.sin(1.2 * phase + 0.22 * i) + 0.3 * Math.cos(1.6 * phase + 0.35 * i)
      wiggle[i] = wave * (stream.sustained ? 1.8 * age : age)
    }

    const segments = Math.min(4, count - 1)
    const step = Math.ceil((count - 1) / segments)
    const headSegments = stream.sustained ? Math.max(0, segments - 2) : segments - 1
    context.lineCap = 'round'
    context.lineJoin = 'round'

    for (let segment = 0; segment < segments; segment += 1) {
      const from = segment * step
      const to = Math.min(count - 1, (segment + 1) * step)
      if (from >= to) continue
      const mid = trail[Math.floor((from + to) / 2)]
      const fade = Math.max(0, 1 - Math.max(0, Math.min(1, (now - mid.time) / lifetime))) * stream.alpha
      if (fade <= 0.01) continue
      const palette = threadPalette(index, mid.sustained, fade)
      const baseWidth = (index === 0 ? 0.6 : 0.5) + (Math.floor((from + to) / 2) / count) * (index === 0 ? 0.8 : 0.65) + (mid.sustained ? 0.3 : 0)
      const glowExtraWidth = segment >= headSegments ? (mid.sustained ? 4.4 : 2.8) : (index === 0 ? 1.6 : 0)

      context.beginPath()
      context.moveTo(trail[from].x, trail[from].y + wiggle[from])
      for (let i = from; i < to; i += 1) {
        const current = trail[i]
        const next = trail[i + 1]
        if (next.jump) {
          if (glowExtraWidth > 0) {
            context.lineWidth = baseWidth + glowExtraWidth
            context.strokeStyle = palette.glow
            context.stroke()
          }
          context.lineWidth = baseWidth
          context.strokeStyle = palette.core
          context.stroke()
          context.beginPath()
          context.moveTo(next.x, next.y + wiggle[i + 1])
          continue
        }
        const before = current.jump ? current : trail[Math.max(0, i - 1)]
        const afterIndex = Math.min(count - 1, i + 2)
        const after = trail[i + 2]?.jump ? next : trail[afterIndex]
        const beforeWiggle = current.jump ? wiggle[i] : wiggle[Math.max(0, i - 1)]
        const afterWiggle = trail[i + 2]?.jump ? wiggle[i + 1] : wiggle[afterIndex]
        const c1x = current.x + (next.x - before.x) / 6
        const c1y = current.y + wiggle[i] + (next.y + wiggle[i + 1] - (before.y + beforeWiggle)) / 6
        const c2x = next.x - (after.x - current.x) / 6
        const c2y = next.y + wiggle[i + 1] - (after.y + afterWiggle - (current.y + wiggle[i])) / 6
        context.bezierCurveTo(c1x, c1y, c2x, c2y, next.x, next.y + wiggle[i + 1])
      }
      if (glowExtraWidth > 0) {
        context.lineWidth = baseWidth + glowExtraWidth
        context.strokeStyle = palette.glow
        context.stroke()
      }
      context.lineWidth = baseWidth
      context.strokeStyle = palette.core
      context.stroke()
    }

    if (stream.active && stream.alpha > 0.05) {
      const pulse = 0.25 * Math.sin(0.008 * now + 1.8 * index)
      const radius = stream.sustained ? 1.9 + 0.35 * pulse : (index === 0 ? 1.4 : 1.2) + 0.2 * pulse
      const previousAlpha = context.globalAlpha
      const glowRadius = radius * (stream.sustained ? 2.6 : 2.1)
      context.globalAlpha = Math.max(0, Math.min(1, 0.36 * stream.alpha))
      context.fillStyle = threadPalette(index, stream.sustained, 1).glow
      context.beginPath()
      context.arc(stream.headX, stream.headY, glowRadius, 0, Math.PI * 2)
      context.fill()

      context.globalAlpha = Math.max(0, Math.min(1, 0.98 * stream.alpha))
      context.fillStyle = '#ffffff'
      context.beginPath()
      context.arc(stream.headX, stream.headY, radius, 0, Math.PI * 2)
      context.fill()
      context.globalAlpha = previousAlpha
    }
  }
}

/** Exposed for tests: interpolation used by the thread curve. */
export const threadCurveValue = catmullRom
