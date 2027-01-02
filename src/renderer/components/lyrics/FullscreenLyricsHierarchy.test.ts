import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  isLyricsWrittenInLatinNonEnglish,
  extractPronunciationText
} from '../../utils/lyricsPronunciation.ts'
import { toBraccatoLyrics } from '../../utils/braccatoPresentation.ts'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const globalsCssPath = path.resolve(__dirname, '../../styles/globals.css')
const lyricsDockPath = path.resolve(__dirname, 'LyricsDock.tsx')
const braccatoLyricsPath = path.resolve(__dirname, 'BraccatoLyrics.tsx')
const lyricsLineContentPath = path.resolve(__dirname, 'LyricsLineContent.tsx')
const fullscreenModePath = path.resolve(__dirname, '../layout/FullscreenMode.tsx')

test('CSS Hierarchy Case 1: Pronounce is lead', () => {
  const css = fs.readFileSync(globalsCssPath, 'utf8')
  // Pronounce lead: romanized 1em, 700 bold
  assert.ok(
    css.includes('.braccato-lyrics-mount[data-pronunciation-lead="true"] .blyrics--line .blyrics--romanized'),
    'Mount with pronunciation lead must target romanized line'
  )
  assert.ok(
    css.includes('font-size: 1em !important;') && css.includes('font-weight: 700 !important;'),
    'Pronounce lead must have 1em font size and 700 font weight'
  )
  // Original secondary: main 0.85em, 600
  assert.ok(
    css.includes('.braccato-lyrics-mount[data-pronunciation-lead="true"] .blyrics--line .blyrics-line-main'),
    'Mount with pronunciation lead must target main line'
  )
  assert.ok(
    css.includes('font-size: 0.85em !important;') && css.includes('font-weight: 600 !important;'),
    'Secondary original line must have 0.85em font size and 600 font weight'
  )
})

test('CSS Hierarchy Case 2: Original is lead', () => {
  const css = fs.readFileSync(globalsCssPath, 'utf8')
  // Original lead: main 1em, 700 bold
  assert.ok(
    css.includes('.braccato-lyrics-mount:not([data-pronunciation-lead="true"]) .blyrics--line:not([data-pronunciation-lead="true"]) .blyrics-line-main'),
    'Mount with original lead must target main line as lead'
  )
  // Pronounce secondary: romanized 0.85em, 600
  assert.ok(
    css.includes('.braccato-lyrics-mount:not([data-pronunciation-lead="true"]) .blyrics--line:not([data-pronunciation-lead="true"]) .blyrics--romanized'),
    'Mount with original lead must target romanized line as secondary'
  )
})

test('CSS Hierarchy Case 3: Available lyrics not English but written in English', () => {
  const css = fs.readFileSync(globalsCssPath, 'utf8')
  // Available lyrics: main 1em, 700 bold, animations yes
  assert.ok(
    css.includes('.braccato-lyrics-mount[data-latin-non-english="true"] .blyrics--line .blyrics-line-main'),
    'Case 3 must target main line on data-latin-non-english'
  )
  // No original: romanized display none
  assert.ok(
    css.includes('.braccato-lyrics-mount[data-latin-non-english="true"] .blyrics--romanized'),
    'Case 3 must hide romanized line on data-latin-non-english'
  )
  assert.ok(
    css.includes('display: none !important;'),
    'Case 3 must use display: none !important for romanized'
  )
  // Translation: 0.54em, no animations, transition none
  assert.ok(
    css.includes('.braccato-lyrics-mount[data-latin-non-english="true"] .blyrics--translated'),
    'Case 3 must target translated line'
  )
})

test('CSS Hierarchy Translation: smallest in all cases with no animations and no transitions', () => {
  const css = fs.readFileSync(globalsCssPath, 'utf8')
  assert.ok(
    css.includes('font-size: 0.54em !important;'),
    'Translation line must be 0.54em'
  )
  assert.ok(
    css.includes('animation: none !important;'),
    'Translation line must have animation: none !important'
  )
  assert.ok(
    css.includes('transition: none !important;'),
    'Translation line must have transition: none !important'
  )
})

test('Sorona LyricsDock Component: Full feature set matching Sorona', () => {
  const code = fs.readFileSync(lyricsDockPath, 'utf8')
  // Portaled menus
  assert.ok(code.includes('createPortal('), 'LyricsDock must portal dropdown menus')
  assert.ok(code.includes('document.body'), 'LyricsDock must portal menus to document.body')
  // Sync type colors matching Sorona
  assert.ok(code.includes('#fde69b'), 'Syllable sync type color must be #fde69b')
  assert.ok(code.includes('#aad1ff'), 'Word sync type color must be #aad1ff')
  assert.ok(code.includes('#c9f8da'), 'Line sync type color must be #c9f8da')
  // Source cycle chevron buttons
  assert.ok(code.includes('handleCycleSource'), 'Must have source cycling')
  // Translation toggle
  assert.ok(code.includes('toggleTranslations'), 'Must have translation toggle')
  // Romanization toggle and right-click lead toggle
  assert.ok(code.includes('toggleRomanization'), 'Must have romanization toggle')
  assert.ok(code.includes('togglePronunciationLead'), 'Must have right-click lead mode toggle')
  // Offset steppers and double-click reset
  assert.ok(code.includes('handleOffsetIconDoubleClick'), 'Must have double-click reset on offset')
  assert.ok(code.includes('OFFSET_STEP_SEC'), 'Must have offset step')
  assert.ok(code.includes('OFFSET_STEP_LARGE_SEC'), 'Must have large offset step')
  // Refresh button
  assert.ok(code.includes('handleRefresh'), 'Must have refresh button')
  // Fullscreen expand and collapse
  assert.ok(code.includes('onExpand'), 'Must support onExpand')
  assert.ok(code.includes('onCollapse'), 'Must support onCollapse')
  // Dock collapse into single button and expand
  assert.ok(code.includes('isCollapsed'), 'LyricsDock must support isCollapsed state')
  assert.ok(code.includes('setIsCollapsed(true)'), 'LyricsDock must have collapse action')
  assert.ok(code.includes('setIsCollapsed(false)'), 'LyricsDock must have expand action')
  assert.ok(code.includes('blyrics-dock__collapsed-trigger'), 'LyricsDock must render collapsed trigger button')
})

test('Invariant: Zero em dashes and zero en dashes across all lyrics and layout components', () => {
  const filesToCheck = [
    globalsCssPath,
    lyricsDockPath,
    braccatoLyricsPath,
    lyricsLineContentPath,
    fullscreenModePath,
    __filename
  ]

  for (const filePath of filesToCheck) {
    const content = fs.readFileSync(filePath, 'utf8')
    assert.ok(
      !content.includes('\u2014'),
      `File ${path.basename(filePath)} must contain zero em dashes (\\u2014)`
    )
    assert.ok(
      !content.includes('\u2013'),
      `File ${path.basename(filePath)} must contain zero en dashes (\\u2013)`
    )
  }
})

test('isLyricsWrittenInLatinNonEnglish and extractPronunciationText behave correctly for Case 1, 2, and 3', () => {
  // Case 3 test: Romaji lyrics detected as Latin non-English
  const romajiLines = [
    { timestampMs: 1000, text: 'kimi to boku no sekai de' },
    { timestampMs: 3000, text: 'aishiteru to tsutaetai' }
  ]
  assert.equal(isLyricsWrittenInLatinNonEnglish(romajiLines, 'en'), true)

  // English lyrics not detected as Latin non-English
  const englishLines = [
    { timestampMs: 1000, text: 'hello my friend we are here together' },
    { timestampMs: 3000, text: 'in this beautiful world today' }
  ]
  assert.equal(isLyricsWrittenInLatinNonEnglish(englishLines, 'en'), false)

  // Japanese Kana transliterated to pronunciation for Case 1 and 2
  const kanaLine = {
    timestampMs: 1000,
    text: '\u3042\u308a\u304c\u3068\u3046'
  }
  const pronunciation = extractPronunciationText(kanaLine, true)
  assert.equal(pronunciation, 'arigatou')
})

test('Last word duration is clamped during instrumental break and does not stretch across the musical gap', () => {
  // Line 1 ends at 5000ms (vocal ends at 5000ms), next line starts at 8000ms (3000ms instrumental gap)
  const lines = [
    {
      timestampMs: 1000,
      text: 'hello world test',
      words: [
        { timestampMs: 1000, text: 'hello ', durationMs: 1000 },
        { timestampMs: 2500, text: 'world ', durationMs: 1000 },
        { timestampMs: 4000, text: 'test' } // no explicit duration, gap to next line is 8000 - 4000 = 4000ms
      ]
    },
    {
      timestampMs: 8000,
      text: 'next line begins here',
      words: [
        { timestampMs: 8000, text: 'next ', durationMs: 500 },
        { timestampMs: 8500, text: 'line', durationMs: 500 }
      ]
    }
  ]

  const braccatoLines = toBraccatoLyrics(lines)
  const firstLine = braccatoLines[0]
  assert.ok(firstLine?.parts, 'First line must have parts')
  const lastPart = firstLine.parts[firstLine.parts.length - 1]

  // Last part should NOT take 4000ms (the entire gap to 8000ms)
  assert.ok(
    lastPart.durationMs < 2000,
    `Last word duration must be clamped during musical break, got ${lastPart.durationMs}ms`
  )
  // Line duration should also conclude with the vocal, not hold across all 3s of music
  assert.ok(
    firstLine.durationMs < 6000,
    `Line duration must not stretch across 3s musical break, got ${firstLine.durationMs}ms`
  )
})

test('Line by line lyrics do not synthesize word by word animations', () => {
  // Plain line-by-line synced lyrics without word timing
  const lines = [
    { timestampMs: 1000, text: 'First line of the song' },
    { timestampMs: 5000, text: 'Second line of the song' }
  ]

  // With approximateWordTiming: false (as enforced when hasWordTiming is false)
  const braccatoLines = toBraccatoLyrics(lines, { approximateWordTiming: false })
  assert.equal(braccatoLines[0]?.parts, undefined, 'Line by line lyrics must not have parts')
  assert.equal(braccatoLines[1]?.parts, undefined, 'Line by line lyrics must not have parts')
})

test('Richsync polish and performance invariants: no highlight-only letter offset and no opaque queue blur', () => {
  const css = fs.readFileSync(globalsCssPath, 'utf8')
  assert.ok(
    !css.includes('.blyrics-word-highlight[data-word-state="active"] .blyrics--letter'),
    'Highlight-only letter offset causes double-vision against base layer'
  )
  const queueBlock = css.match(/\.sorona-pane-queue\s*\{[^}]*\}/)
  assert.ok(queueBlock, 'Expected .sorona-pane-queue block in globals.css')
  assert.ok(
    !queueBlock[0].includes('backdrop-filter'),
    'Opaque .sorona-pane-queue must not waste GPU compositing on backdrop-filter'
  )
  assert.ok(
    css.includes(':not([data-lyrics-animation="minimal"]):not([data-lyrics-motion="static"])'),
    'Line-by-line glow must respect minimal and static lyrics modes'
  )
  const enginePath = path.resolve(__dirname, '../../vendor/braccato/core/engine.js')
  const engineCode = fs.readFileSync(enginePath, 'utf8')
  assert.ok(
    engineCode.includes('activeBaseTextShadowKeyframes'),
    'Non-image richsync glow must render via unmasked base-word text-shadow to avoid box clipping'
  )
  assert.ok(
    engineCode.includes('parseDropShadowGlow'),
    'Non-image richsync glow must honor custom drop-shadow theme overrides and skip zero-radius animations'
  )
})

test('activeBaseTextShadowKeyframes handles calc(), zero calc, color-first, multi-layer, and non-drop-shadow filters', async () => {
  const { activeBaseTextShadowKeyframes, parseDropShadowGlow } = await import('../../vendor/braccato/core/engine.js')
  const makeConfig = (glowFrom: string, glowTo: string, imageGlowFrom = '0.8rem', imageGlowTo = '0px') => ({
    highlight: { glowFrom, glowTo, imageGlowFrom, imageGlowTo }
  })

  // Chromium returns unresolved calc(0.8rem * 1) for --blyrics-highlight-glow-radius-from in all animated modes.
  const classicFrames = activeBaseTextShadowKeyframes(
    makeConfig('drop-shadow(0 0 calc(0.8rem * 1) var(--blyrics-glow-color))', 'drop-shadow(0 0 0px var(--blyrics-glow-color))')
  )
  assert.deepEqual(classicFrames, [
    { textShadow: '0 0 calc(0.8rem * 1) var(--blyrics-glow-color)' },
    { textShadow: '0 0 0px var(--blyrics-glow-color)' }
  ])

  // Minimal / static modes resolve to calc(0px * 1) -> must skip WAAPI animation completely.
  assert.equal(
    activeBaseTextShadowKeyframes(
      makeConfig('drop-shadow(0 0 calc(0px * 1) var(--blyrics-glow-color))', 'drop-shadow(0 0 0px var(--blyrics-glow-color))')
    ),
    null
  )
  assert.equal(activeBaseTextShadowKeyframes(makeConfig('none', 'none')), null)

  // Color-first custom theme syntax.
  const colorFirst = activeBaseTextShadowKeyframes(
    makeConfig('drop-shadow(rgba(255, 100, 100, 0.7) 0 0 12px)', 'none')
  )
  assert.deepEqual(colorFirst, [
    { textShadow: '0 0 12px rgba(255, 100, 100, 0.7)' },
    { textShadow: '0 0 0px transparent' }
  ])

  // calc() + color-mix() custom theme syntax.
  const calcMix = parseDropShadowGlow(
    'drop-shadow(0 0 calc(var(--r) * 1.2) color-mix(in srgb, red 50%, transparent))',
    '0.8rem',
    'var(--blyrics-glow-color)'
  )
  assert.equal(calcMix?.css, '0 0 calc(var(--r) * 1.2) color-mix(in srgb, red 50%, transparent)')
  assert.equal(calcMix?.isZero, false)

  // Multiple drop-shadow layers stay valid comma-separated text-shadow.
  const multi = activeBaseTextShadowKeyframes(
    makeConfig('drop-shadow(0 0 8px red) drop-shadow(0 2px 16px blue)', 'none')
  )
  assert.deepEqual(multi, [
    { textShadow: '0 0 8px red, 0 2px 16px blue' },
    { textShadow: '0 0 0px transparent' }
  ])

  // Custom CSS var() radius and var() color.
  const varPair = activeBaseTextShadowKeyframes(
    makeConfig('drop-shadow(0 0 var(--my-r) var(--my-c))', 'drop-shadow(0 0 0px var(--my-c))')
  )
  assert.deepEqual(varPair, [
    { textShadow: '0 0 var(--my-r) var(--my-c)' },
    { textShadow: '0 0 0px var(--my-c)' }
  ])

  // Non-drop-shadow filters must not fabricate a fake white glow.
  assert.equal(activeBaseTextShadowKeyframes(makeConfig('brightness(1.2)', 'none')), null)
})

test('resolveBaseGlowLayer handles fade-out, fade-in, resting glow, and zero-radius modes', async () => {
  const { resolveBaseGlowLayer, planLetterClipSweep } = await import('../../vendor/braccato/core/engine.js')
  const makeConfig = (glowFrom: string, glowTo: string, imageGlowFrom = '0.8rem', imageGlowTo = '0px') => ({
    highlight: { glowFrom, glowTo, imageGlowFrom, imageGlowTo }
  })

  // Fade-out (standard richsync glow).
  assert.deepEqual(
    resolveBaseGlowLayer(makeConfig('drop-shadow(0 0 12px red)', 'none')),
    { textShadow: '0 0 12px red', fromOpacity: 1, toOpacity: 0 }
  )

  // Fade-in (glowFrom zero, glowTo non-zero) must use glowTo instead of 0px transparent.
  assert.deepEqual(
    resolveBaseGlowLayer(makeConfig('none', 'drop-shadow(0 0 14px cyan)')),
    { textShadow: '0 0 14px cyan', fromOpacity: 0, toOpacity: 0.45 }
  )

  // Non-zero resting glow.
  assert.deepEqual(
    resolveBaseGlowLayer(makeConfig('drop-shadow(0 0 12px red)', 'drop-shadow(0 0 4px red)')),
    { textShadow: '0 0 12px red', fromOpacity: 1, toOpacity: 0.45 }
  )

  // Minimal / static zero-radius glow skips animation.
  assert.equal(resolveBaseGlowLayer(makeConfig('drop-shadow(0 0 calc(0px * 1) white)', 'none')), null)

  // planLetterClipSweep covers LTR, RTL, and non-linear easing.
  const ltr = planLetterClipSweep({ easing: 'linear', startFrom: -0.1, startTo: 1, endFrom: 0, endTo: 1.1 }, 2, 400, false)
  assert.equal(ltr.length, 2)
  assert.equal(ltr[0].keyframes[0].clipPath, 'inset(-25% 100% -25% 0%)')
  assert.equal(ltr[0].keyframes[1].clipPath, 'inset(-25% 0% -25% 0%)')

  const rtl = planLetterClipSweep({ easing: 'ease-in-out', startFrom: -0.1, startTo: 1, endFrom: 0, endTo: 1.1 }, 2, 400, true)
  assert.equal(rtl.length, 2)
  assert.equal(rtl[0].delayMs, 0)
  assert.equal(rtl[0].durationMs, 400)
  assert.equal(rtl[0].keyframes[0].clipPath, 'inset(-25% 0% -25% 100%)')
  assert.equal(rtl[0].keyframes.at(-1)?.clipPath, 'inset(-25% 0% -25% 0%)')
})

