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

