// Pure DOM style parsing helpers for GlideCursorRuntime (tested in Node without DOM).

export type RgbaTuple = [number, number, number, number]

function parseChannelToken(token: string, scale255: boolean): number | null {
  const trimmed = token.trim()
  if (!trimmed) return null
  if (trimmed.endsWith('%')) {
    const pct = Number.parseFloat(trimmed.slice(0, -1))
    if (!Number.isFinite(pct)) return null
    return Math.max(0, Math.min(255, (pct / 100) * 255))
  }
  const num = Number.parseFloat(trimmed)
  if (!Number.isFinite(num)) return null
  const value = scale255 ? num : num * 255
  return Math.max(0, Math.min(255, value))
}

function parseAlphaToken(token: string | undefined): number | null {
  if (token === undefined) return 1
  const trimmed = token.trim()
  if (!trimmed) return 1
  if (trimmed.endsWith('%')) {
    const pct = Number.parseFloat(trimmed.slice(0, -1))
    if (!Number.isFinite(pct)) return null
    return Math.max(0, Math.min(1, pct / 100))
  }
  const num = Number.parseFloat(trimmed)
  if (!Number.isFinite(num)) return null
  return Math.max(0, Math.min(1, num))
}

/**
 * Parses computed CSS backgroundColor values from Chromium:
 * rgb(...), rgba(...), and color(srgb r g b / a) emitted by color-mix().
 */
export function parseCssColorToRgba(colorStr: string): RgbaTuple | null {
  if (typeof colorStr !== 'string') return null
  const trimmed = colorStr.trim()
  if (!trimmed || trimmed === 'transparent') return null

  const rgbMatch = trimmed.match(/^rgba?\(\s*([^\s,]+)[,\s]+([^\s,]+)[,\s]+([^\s,/]+)(?:[,/\s]+([^\s)]+))?\s*\)$/i)
  if (rgbMatch) {
    const r = parseChannelToken(rgbMatch[1], true)
    const g = parseChannelToken(rgbMatch[2], true)
    const b = parseChannelToken(rgbMatch[3], true)
    const a = parseAlphaToken(rgbMatch[4])
    if (r === null || g === null || b === null || a === null) return null
    return [r, g, b, a]
  }

  const srgbMatch = trimmed.match(/^color\(\s*srgb\s+([^\s/]+)\s+([^\s/]+)\s+([^\s/]+)(?:\s*\/\s*([^\s)]+))?\s*\)$/i)
  if (srgbMatch) {
    const r = parseChannelToken(srgbMatch[1], false)
    const g = parseChannelToken(srgbMatch[2], false)
    const b = parseChannelToken(srgbMatch[3], false)
    const a = parseAlphaToken(srgbMatch[4])
    if (r === null || g === null || b === null || a === null) return null
    return [r, g, b, a]
  }

  return null
}

/**
 * Resolves effective Electron drag region from computed app-region values
 * ordered from the hit-tested element up to its ancestors.
 * First explicit 'no-drag' wins over ancestor 'drag'.
 */
export function resolveAppRegionDrag(regions: readonly string[]): boolean {
  for (const raw of regions) {
    const value = raw.trim().toLowerCase()
    if (value === 'no-drag') return false
    if (value === 'drag') return true
  }
  return false
}

export interface IndexedCursorRule {
  selector: string
  cursor: string
  important: boolean
  specScore: number
  order: number
  mediaText: string
  /** CSS Cascade layer order; Number.POSITIVE_INFINITY means unlayered. */
  layerOrder?: number
}

/**
 * Splits a CSS selector list on top-level commas while respecting brackets, parentheses, and quotes.
 */
export function splitSelectorList(selectorList: string): string[] {
  const parts: string[] = []
  let start = 0
  let parenDepth = 0
  let bracketDepth = 0
  let quote: string | null = null

  for (let i = 0; i < selectorList.length; i += 1) {
    const ch = selectorList[i]
    if (quote) {
      if (ch === '\\') {
        i += 1
      } else if (ch === quote) {
        quote = null
      }
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
    } else if (ch === '(') {
      parenDepth += 1
    } else if (ch === ')' && parenDepth > 0) {
      parenDepth -= 1
    } else if (ch === '[') {
      bracketDepth += 1
    } else if (ch === ']' && bracketDepth > 0) {
      bracketDepth -= 1
    } else if (ch === ',' && parenDepth === 0 && bracketDepth === 0) {
      const part = selectorList.slice(start, i).trim()
      if (part) parts.push(part)
      start = i + 1
    }
  }
  const tail = selectorList.slice(start).trim()
  if (tail) parts.push(tail)
  return parts
}

function findMatchingParen(input: string, openIndex: number): number {
  let depth = 0
  let quote: string | null = null
  for (let i = openIndex; i < input.length; i += 1) {
    const ch = input[i]
    if (quote) {
      if (ch === '\\') i += 1
      else if (ch === quote) quote = null
      continue
    }
    if (ch === '"' || ch === "'") quote = ch
    else if (ch === '(') depth += 1
    else if (ch === ')') {
      depth -= 1
      if (depth === 0) return i
    }
  }
  return input.length - 1
}

function computeSpecificityTuple(selector: string): [number, number, number] {
  let ids = 0
  let classes = 0
  let tags = 0
  let i = 0
  const len = selector.length

  while (i < len) {
    const ch = selector[i]
    if (ch === '"' || ch === "'") {
      const quote = ch
      i += 1
      while (i < len && selector[i] !== quote) {
        if (selector[i] === '\\') i += 1
        i += 1
      }
      i += 1
      continue
    }
    if (ch === '[') {
      classes += 1
      let quote: string | null = null
      i += 1
      while (i < len) {
        const c = selector[i]
        if (quote) {
          if (c === '\\') i += 1
          else if (c === quote) quote = null
        } else if (c === '"' || c === "'") {
          quote = c
        } else if (c === ']') {
          i += 1
          break
        }
        i += 1
      }
      continue
    }
    if (ch === '#') {
      ids += 1
      i += 1
      while (i < len && /[a-zA-Z0-9_-]/.test(selector[i])) i += 1
      continue
    }
    if (ch === '.') {
      classes += 1
      i += 1
      while (i < len && /[a-zA-Z0-9_-]/.test(selector[i])) i += 1
      continue
    }
    if (ch === ':') {
      if (selector[i + 1] === ':') {
        tags += 1
        i += 2
        while (i < len && /[a-zA-Z0-9_-]/.test(selector[i])) i += 1
        continue
      }
      i += 1
      const nameStart = i
      while (i < len && /[a-zA-Z0-9_-]/.test(selector[i])) i += 1
      const name = selector.slice(nameStart, i).toLowerCase()
      if (selector[i] === '(') {
        const closeIdx = findMatchingParen(selector, i)
        const inner = selector.slice(i + 1, closeIdx)
        if (name === 'where') {
          // :where() contributes zero specificity.
        } else if (name === 'is' || name === 'not' || name === 'has') {
          let bestA = 0
          let bestB = 0
          let bestC = 0
          for (const branch of splitSelectorList(inner)) {
            const [a, b, c] = computeSpecificityTuple(branch)
            if (a > bestA || (a === bestA && (b > bestB || (b === bestB && c > bestC)))) {
              bestA = a
              bestB = b
              bestC = c
            }
          }
          ids += bestA
          classes += bestB
          tags += bestC
        } else {
          classes += 1
        }
        i = closeIdx + 1
      } else {
        classes += 1
      }
      continue
    }
    if (/[a-zA-Z_]/.test(ch)) {
      tags += 1
      while (i < len && /[a-zA-Z0-9_-]/.test(selector[i])) i += 1
      continue
    }
    i += 1
  }

  return [ids, classes, tags]
}

export function computeSelectorSpecificity(selector: string): number {
  const [ids, classes, tags] = computeSpecificityTuple(selector)
  return Math.min(255, ids) * 65536 + Math.min(255, classes) * 256 + Math.min(255, tags)
}

export function compareCursorRuleRank(a: IndexedCursorRule, b: IndexedCursorRule): number {
  if (a.important !== b.important) return a.important ? -1 : 1
  const layerA = a.layerOrder ?? Number.POSITIVE_INFINITY
  const layerB = b.layerOrder ?? Number.POSITIVE_INFINITY
  if (layerA !== layerB) {
    // Per CSS Cascade Layers: normal unlayered beats layered (later layer wins);
    // !important reverses layer precedence (earlier layer beats later, layered beats unlayered).
    return a.important ? layerA - layerB : layerB - layerA
  }
  if (a.specScore !== b.specScore) return b.specScore - a.specScore
  return b.order - a.order
}
