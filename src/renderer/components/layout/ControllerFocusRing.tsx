import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'

interface ControllerFocusRingProps {
  active: boolean
}

// Scopes whose focused descendant should receive the controller highlight. Mirrors the CSS
// :focus rules so the ring tracks exactly what controller navigation focuses.
const HIGHLIGHT_SCOPE_SELECTOR = [
  '[data-controller-region="true"]',
  '[data-controller-scope="overlay"]',
  '.modal-overlay',
  '.track-context-menu',
  '.sidebar-playlist-popout'
].join(',')

const GLIDE_DURATION_MS = 160
const GLIDE_TRANSITION = 'transform 0.16s ease, width 0.16s ease, height 0.16s ease, '
const STATIC_TRANSITION = 'opacity 0.12s ease'

/**
 * A single floating highlight that animates to the currently focused controller target, rather than
 * relying solely on per-element CSS :focus. It glides between targets on a focus change and then
 * locks to the element so it stays glued while lists scroll.
 */
export default function ControllerFocusRing({ active }: ControllerFocusRingProps) {
  const ringRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!active) return
    const ring = ringRef.current
    if (!ring) return

    let rafId = 0
    let animateUntil = 0
    let lastTarget: HTMLElement | null = null
    let isVisible = false
    let lastTransition = ''
    let lastWidth = -1
    let lastHeight = -1
    let lastLeft = Number.NaN
    let lastTop = Number.NaN

    const resolveTarget = (): HTMLElement | null => {
      const el = document.activeElement
      if (!(el instanceof HTMLElement) || el === document.body) return null
      return el.closest<HTMLElement>(HIGHLIGHT_SCOPE_SELECTOR) ? el : null
    }

    const hide = (): void => {
      if (isVisible) {
        ring.classList.remove('is-visible')
        isVisible = false
      }
      lastTarget = null
      lastWidth = -1
      lastHeight = -1
      lastLeft = Number.NaN
      lastTop = Number.NaN
      lastTransition = ''
    }

    const frame = (now: number): void => {
      const target = resolveTarget()
      const rect = target?.isConnected ? target.getBoundingClientRect() : null
      if (!target || !rect || (rect.width === 0 && rect.height === 0)) {
        hide()
        rafId = window.requestAnimationFrame(frame)
        return
      }

      if (target !== lastTarget) {
        // Glide only between two real targets; the first appearance snaps into place.
        animateUntil = lastTarget ? now + GLIDE_DURATION_MS : 0
        lastTarget = target
        const radius = window.getComputedStyle(target).borderRadius
        ring.style.borderRadius = radius && radius !== '0px' ? radius : '10px'
      }

      const nextTransition = (now < animateUntil ? GLIDE_TRANSITION : '') + STATIC_TRANSITION
      if (nextTransition !== lastTransition) {
        ring.style.transition = nextTransition
        lastTransition = nextTransition
      }
      const nextWidth = Math.round(rect.width * 2) / 2
      const nextHeight = Math.round(rect.height * 2) / 2
      const nextLeft = Math.round(rect.left * 2) / 2
      const nextTop = Math.round(rect.top * 2) / 2
      if (nextWidth !== lastWidth) {
        ring.style.width = `${nextWidth}px`
        lastWidth = nextWidth
      }
      if (nextHeight !== lastHeight) {
        ring.style.height = `${nextHeight}px`
        lastHeight = nextHeight
      }
      if (nextLeft !== lastLeft || nextTop !== lastTop) {
        ring.style.transform = `translate(${nextLeft}px, ${nextTop}px)`
        lastLeft = nextLeft
        lastTop = nextTop
      }
      if (!isVisible) {
        ring.classList.add('is-visible')
        isVisible = true
      }
      rafId = window.requestAnimationFrame(frame)
    }

    rafId = window.requestAnimationFrame(frame)
    return () => {
      window.cancelAnimationFrame(rafId)
      hide()
    }
  }, [active])

  return createPortal(
    <div ref={ringRef} className="controller-focus-ring" aria-hidden="true" />,
    document.body
  )
}
