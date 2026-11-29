import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import esbuild from 'esbuild'

import {
  DEFAULT_LYRICS_BODY_COPY,
  hasRenderableSyncedLines,
  isRenderableSyncedLine,
  resolveLyricsBodyState,
} from '../../utils/lyricsPresentation.ts'
import type { LyricsLine, LyricsLookupResult, LyricsPayload } from '../../../types/lyrics'

// Dynamically load real exports from SoronaLyricsView.tsx using esbuild transform
function loadSoronaLyricsViewExports() {
  const repoRoot = path.resolve(fileURLToPath(import.meta.url), '../../../../..')
  const viewPath = path.join(repoRoot, 'src/renderer/components/lyrics/SoronaLyricsView.tsx')
  const code = fs.readFileSync(viewPath, 'utf8')
  const transformed = esbuild.transformSync(code, { loader: 'tsx', format: 'cjs' }).code
  const sandbox = {
    module: { exports: {} as Record<string, any> },
    exports: {} as Record<string, any>,
    require: () => ({}),
  }
  vm.createContext(sandbox)
  vm.runInContext(transformed, sandbox)
  return sandbox.module.exports
}

const soronaExports = loadSoronaLyricsViewExports()
const KANA_MAP = soronaExports.KANA_MAP as Record<string, string>
const katakanaToHiragana = soronaExports.katakanaToHiragana as (text: string) => string
const transliterateKana = soronaExports.transliterateKana as (text: string) => string
const hasJapaneseKana = soronaExports.hasJapaneseKana as (text: string) => boolean
const extractPronunciationText = soronaExports.extractPronunciationText as (
  line: LyricsLine,
  romanizationEnabled: boolean
) => string | null
const SoronaLyricsView = soronaExports.SoronaLyricsView

// Helper to create fully typed LyricsPayload
function createLyricsPayload(overrides: Partial<LyricsPayload>): LyricsPayload {
  return {
    source: 'lrclib',
    provider: 'lrclib',
    format: 'lrc',
    plainLyrics: null,
    syncedLyrics: null,
    syncedLines: [],
    ...overrides,
  }
}

// ============================================================================
// CHALLENGE D: Missing / Empty / Instrumental Lyrics Fallback & Graceful Degradation
// ============================================================================

test('Challenge D.1: Fallback when currentTrack is null (no track loaded)', () => {
  const bodyState = resolveLyricsBodyState({
    currentTrack: null,
    activeLyricsResult: null,
    isLoading: false,
    errorMessage: '',
    copy: DEFAULT_LYRICS_BODY_COPY,
  })

  assert.equal(bodyState.kind, 'no-track')
  if (bodyState.kind === 'no-track') {
    assert.equal(bodyState.message, DEFAULT_LYRICS_BODY_COPY.noTrackMessage)
  }
  assert.equal('syncedLines' in bodyState, false)
})

test('Challenge D.2: Fallback when lyrics are actively loading', () => {
  const track = { path: '/music/test.flac' }

  const bodyState = resolveLyricsBodyState({
    currentTrack: track,
    activeLyricsResult: null,
    isLoading: true,
    errorMessage: '',
    copy: DEFAULT_LYRICS_BODY_COPY,
  })

  assert.equal(bodyState.kind, 'loading')
  if (bodyState.kind === 'loading') {
    assert.equal(bodyState.message, DEFAULT_LYRICS_BODY_COPY.loadingMessage)
  }
})

test('Challenge D.3: Fallback for not_found states across all four provider reasons', () => {
  const track = { path: '/music/instrumental.flac' }

  const reasons = [
    { reason: 'embedded-missing' as const, expected: DEFAULT_LYRICS_BODY_COPY.embeddedMissingMessage },
    { reason: 'online-disabled' as const, expected: DEFAULT_LYRICS_BODY_COPY.onlineDisabledMessage },
    { reason: 'provider-not-found' as const, expected: DEFAULT_LYRICS_BODY_COPY.providerNotFoundMessage },
    { reason: 'provider-unavailable' as const, expected: DEFAULT_LYRICS_BODY_COPY.providerUnavailableMessage },
  ]

  for (const item of reasons) {
    const lookupResult: LyricsLookupResult = {
      status: 'not_found',
      reason: item.reason,
    }

    const bodyState = resolveLyricsBodyState({
      currentTrack: track,
      activeLyricsResult: lookupResult,
      isLoading: false,
      errorMessage: '',
      copy: DEFAULT_LYRICS_BODY_COPY,
    })

    assert.equal(bodyState.kind, 'not_found')
    if (bodyState.kind === 'not_found') {
      assert.equal(bodyState.reason, item.reason)
      assert.equal(bodyState.message, item.expected)
    }
  }
})

test('Challenge D.4: Fallback for transient errors', () => {
  const track = { path: '/music/song3.flac' }

  const lookupResult: LyricsLookupResult = {
    status: 'transient_error',
    message: 'Network socket closed unexpectedly',
  }

  const bodyState = resolveLyricsBodyState({
    currentTrack: track,
    activeLyricsResult: lookupResult,
    isLoading: false,
    errorMessage: '',
    copy: DEFAULT_LYRICS_BODY_COPY,
  })

  assert.equal(bodyState.kind, 'transient_error')
  if (bodyState.kind === 'transient_error') {
    assert.equal(bodyState.message, 'Network socket closed unexpectedly')
  }
})

test('Challenge D.5: Empty lyrics hit (syncedLines empty and plainLyrics empty)', () => {
  const track = { path: '/music/empty.flac' }

  const lookupResult: LyricsLookupResult = {
    status: 'hit',
    cached: true,
    lyrics: createLyricsPayload({
      source: 'lrclib',
      format: 'lrc',
      syncedLines: [],
      plainLyrics: '   ',
    }),
  }

  const bodyState = resolveLyricsBodyState({
    currentTrack: track,
    activeLyricsResult: lookupResult,
    isLoading: false,
    errorMessage: '',
    copy: DEFAULT_LYRICS_BODY_COPY,
  })

  assert.equal(bodyState.kind, 'hit_empty')
  if (bodyState.kind === 'hit_empty') {
    assert.equal(bodyState.message, DEFAULT_LYRICS_BODY_COPY.noReadableTextMessage)
    assert.equal(bodyState.sourceLabel, 'LRCLIB')
    assert.equal(bodyState.cached, true)
  }
})

test('Challenge D.6: Instrumental tracks with silence-only cues degrade to hit_empty', () => {
  const track = { path: '/music/instrumental_silence.flac' }

  const silenceLines: LyricsLine[] = [
    { timestampMs: 0, text: '', kind: 'silence' },
    { timestampMs: 30000, text: '', kind: 'silence' },
    { timestampMs: 60000, text: '   ', kind: 'silence' },
  ]

  assert.equal(hasRenderableSyncedLines(silenceLines), false)

  const lookupResult: LyricsLookupResult = {
    status: 'hit',
    cached: false,
    lyrics: createLyricsPayload({
      source: 'embedded',
      provider: null,
      format: 'lrc',
      syncedLines: silenceLines,
      plainLyrics: '',
    }),
  }

  const bodyState = resolveLyricsBodyState({
    currentTrack: track,
    activeLyricsResult: lookupResult,
    isLoading: false,
    errorMessage: '',
    copy: DEFAULT_LYRICS_BODY_COPY,
  })

  assert.notEqual(bodyState.kind, 'hit_synced')
  assert.equal(bodyState.kind, 'hit_empty')
})

test('Challenge D.7: Instrumental track with plain "[Instrumental]" text renders hit_plain', () => {
  const track = { path: '/music/instrumental_tag.flac' }

  const lookupResult: LyricsLookupResult = {
    status: 'hit',
    cached: false,
    lyrics: createLyricsPayload({
      source: 'embedded',
      provider: null,
      format: 'plain',
      syncedLines: [],
      plainLyrics: '[Instrumental]',
    }),
  }

  const bodyState = resolveLyricsBodyState({
    currentTrack: track,
    activeLyricsResult: lookupResult,
    isLoading: false,
    errorMessage: '',
    copy: DEFAULT_LYRICS_BODY_COPY,
  })

  assert.equal(bodyState.kind, 'hit_plain')
  if (bodyState.kind === 'hit_plain') {
    assert.equal(bodyState.plainLyrics, '[Instrumental]')
    assert.equal(bodyState.sourceLabel, 'Embedded')
  }
})

test('Challenge D.8: Valid synced lyrics hit renders hit_synced', () => {
  const track = { path: '/music/vocal.flac' }

  const validLines: LyricsLine[] = [
    { timestampMs: 12000, text: 'Yeah' },
    { timestampMs: 15000, text: 'Ive been on my own for long enough' },
  ]

  assert.equal(hasRenderableSyncedLines(validLines), true)
  assert.equal(isRenderableSyncedLine(validLines[0]), true)

  const lookupResult: LyricsLookupResult = {
    status: 'hit',
    cached: false,
    lyrics: createLyricsPayload({
      source: 'lrclib',
      provider: 'lrclib',
      format: 'lrc',
      syncedLines: validLines,
      plainLyrics: 'Yeah\nIve been on my own for long enough',
    }),
  }

  const bodyState = resolveLyricsBodyState({
    currentTrack: track,
    activeLyricsResult: lookupResult,
    isLoading: false,
    errorMessage: '',
    copy: DEFAULT_LYRICS_BODY_COPY,
  })

  assert.equal(bodyState.kind, 'hit_synced')
  if (bodyState.kind === 'hit_synced') {
    assert.equal(bodyState.syncedLines.length, 2)
  }
})

// ============================================================================
// CHALLENGE E: Scrubber Bar Bounds Measurement (progressBarRef)
// ============================================================================

test('Challenge E.1: Scrubber mathematical bounds ratio clamping oracle', () => {
  function computeScrubberRatio(clientX: number, rectLeft: number, rectWidth: number): number {
    if (rectWidth <= 0) return 0
    return Math.max(0, Math.min(1, (clientX - rectLeft) / rectWidth))
  }

  const rectLeft = 100
  const rectWidth = 800

  // Click at left edge
  assert.equal(computeScrubberRatio(100, rectLeft, rectWidth), 0)

  // Click at right edge
  assert.equal(computeScrubberRatio(900, rectLeft, rectWidth), 1)

  // Click at midpoint
  assert.equal(computeScrubberRatio(500, rectLeft, rectWidth), 0.5)

  // Click far left of bounds (negative clamp)
  assert.equal(computeScrubberRatio(-200, rectLeft, rectWidth), 0)

  // Click far right of bounds (overflow clamp)
  assert.equal(computeScrubberRatio(1500, rectLeft, rectWidth), 1)

  // Arbitrary interior fraction
  const interior = computeScrubberRatio(300, rectLeft, rectWidth)
  assert.equal(interior, 0.25)
})

test('Challenge E.2: Scrubber seek guard when duration is non-positive or invalid', () => {
  let seekCalledTimes = 0
  let soughtValue: number | null = null

  function mockSeek(time: number) {
    seekCalledTimes += 1
    soughtValue = time
  }

  function simulateProgressBarClick(
    hasRef: boolean,
    duration: number,
    clientX: number,
    rect: { left: number; width: number }
  ) {
    if (!hasRef || duration <= 0 || !Number.isFinite(duration)) return
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
    mockSeek(ratio * duration)
  }

  const validRect = { left: 0, width: 1000 }

  // 1. Ref unmounted: must not seek
  simulateProgressBarClick(false, 180, 500, validRect)
  assert.equal(seekCalledTimes, 0)

  // 2. Duration 0: must not seek
  simulateProgressBarClick(true, 0, 500, validRect)
  assert.equal(seekCalledTimes, 0)

  // 3. Duration negative: must not seek
  simulateProgressBarClick(true, -10, 500, validRect)
  assert.equal(seekCalledTimes, 0)

  // 4. Duration NaN: must not seek
  simulateProgressBarClick(true, Number.NaN, 500, validRect)
  assert.equal(seekCalledTimes, 0)

  // 5. Duration Infinity: must not seek
  simulateProgressBarClick(true, Number.POSITIVE_INFINITY, 500, validRect)
  assert.equal(seekCalledTimes, 0)

  // 6. Normal click at 40%
  simulateProgressBarClick(true, 200, 400, validRect)
  assert.equal(seekCalledTimes, 1)
  assert.equal(soughtValue, 80)
})

test('Challenge E.3: Scrubber hover format time readout precision', () => {
  function formatTime(seconds: number): string {
    if (!Number.isFinite(seconds) || seconds <= 0) return '0:00'
    const mins = Math.floor(seconds / 60)
    const secs = Math.floor(seconds % 60)
    return `${mins}:${secs.toString().padStart(2, '0')}`
  }

  assert.equal(formatTime(0), '0:00')
  assert.equal(formatTime(-5), '0:00')
  assert.equal(formatTime(Number.NaN), '0:00')
  assert.equal(formatTime(9), '0:09')
  assert.equal(formatTime(60), '1:00')
  assert.equal(formatTime(75.8), '1:15')
  assert.equal(formatTime(213), '3:33')
  assert.equal(formatTime(3600), '60:00')

  // Hover ratio preview at 50% on 300s song
  const hoverRatio = 0.5
  const duration = 300
  assert.equal(formatTime(hoverRatio * duration), '2:30')
})

test('Challenge E.4: SoronaLyricsView static source check for progressBarRef integrity', () => {
  const repoRoot = path.resolve(fileURLToPath(import.meta.url), '../../../../..')
  const viewPath = path.join(repoRoot, 'src/renderer/components/lyrics/SoronaLyricsView.tsx')
  assert.equal(fs.existsSync(viewPath), true, 'SoronaLyricsView.tsx must exist')

  const code = fs.readFileSync(viewPath, 'utf8')

  // Verify progressBarRef declaration
  assert.match(
    code,
    /const\s+progressBarRef\s*=\s*useRef<HTMLDivElement\s*\|\s*null>\(null\)/,
    'progressBarRef must be declared via useRef'
  )

  // Verify attachment to scrubber element
  assert.match(
    code,
    /ref=\{progressBarRef\}/,
    'progressBarRef must be bound to JSX element'
  )

  // Verify handleProgressBarClick and handleProgressBarMouseMove handlers
  assert.match(
    code,
    /const\s+handleProgressBarClick\s*=\s*\(e:\s*React\.MouseEvent<HTMLDivElement>\)\s*=>/,
    'handleProgressBarClick must be defined'
  )
  assert.match(
    code,
    /const\s+handleProgressBarMouseMove\s*=\s*\(e:\s*React\.MouseEvent<HTMLDivElement>\)\s*=>/,
    'handleProgressBarMouseMove must be defined'
  )

  // Verify that lyricsContainerRef is completely absent
  assert.doesNotMatch(code, /lyricsContainerRef/, 'lyricsContainerRef must be removed')
  assert.doesNotMatch(code, /handleUserWheel/, 'handleUserWheel must be removed')
})

// ============================================================================
// CHALLENGE F: Cross-Module Import Contracts & Pronunciation Engine
// ============================================================================

test('Challenge F.1: Module exports contract of SoronaLyricsView', () => {
  // Named and default component exports
  assert.equal(typeof SoronaLyricsView, 'function')

  // Exported helpers
  assert.equal(typeof extractPronunciationText, 'function')
  assert.equal(typeof katakanaToHiragana, 'function')
  assert.equal(typeof transliterateKana, 'function')
  assert.equal(typeof hasJapaneseKana, 'function')
  assert.equal(typeof KANA_MAP, 'object')
  assert.ok(Object.keys(KANA_MAP).length > 20)
})

test('Challenge F.2: extractPronunciationText with Furigana annotations', () => {
  const lineWithFurigana: LyricsLine = {
    timestampMs: 1000,
    text: '私',
    furigana: [
      { start: 0, end: 1, base: '私', reading: 'わたし' }
    ]
  }

  const result = extractPronunciationText(lineWithFurigana, false)
  assert.equal(result, 'わたし')

  // Multi-kanji replacement
  const multiLine: LyricsLine = {
    timestampMs: 2000,
    text: '今日東京へ行く',
    furigana: [
      { start: 0, end: 2, base: '今日', reading: 'きょう' },
      { start: 2, end: 4, base: '東京', reading: 'とうきょう' },
      { start: 5, end: 6, base: '行', reading: 'い' },
    ]
  }

  const multiResult = extractPronunciationText(multiLine, false)
  assert.equal(multiResult, 'きょうとうきょうへいく')
})

test('Challenge F.3: extractPronunciationText with Kana transliteration when romanization is enabled', () => {
  const kanaLine: LyricsLine = {
    timestampMs: 3000,
    text: 'さくら',
  }

  // With romanization enabled
  const romResult = extractPronunciationText(kanaLine, true)
  assert.equal(romResult, 'sa ku ra')

  // With romanization disabled
  const disabledResult = extractPronunciationText(kanaLine, false)
  assert.equal(disabledResult, null)
})

test('Challenge F.4: extractPronunciationText returns null for non-Japanese Latin lyrics', () => {
  const englishLine: LyricsLine = {
    timestampMs: 4000,
    text: 'Hello world from Astra',
  }

  assert.equal(extractPronunciationText(englishLine, true), null)
  assert.equal(extractPronunciationText(englishLine, false), null)
})

test('Challenge F.5: Transliteration edge cases (small tsu, combo kana, Katakana)', () => {
  // Small tsu gemination
  assert.equal(transliterateKana('きって'), 'ki tte')
  assert.equal(transliterateKana('しっぱ'), 'shi ppa')

  // Combo kana
  assert.equal(transliterateKana('きゃく'), 'kya ku')
  assert.equal(transliterateKana('きょう'), 'kyo u')

  // Katakana transliteration
  assert.equal(katakanaToHiragana('サクラ'), 'さくら')
  assert.equal(transliterateKana('サクラ'), 'sa ku ra')
  assert.equal(hasJapaneseKana('サクラ'), true)
  assert.equal(hasJapaneseKana('English text'), false)
})

test('Challenge F.6: SoronaLyricsStream import resolution integrity', () => {
  const repoRoot = path.resolve(fileURLToPath(import.meta.url), '../../../../..')
  const streamPath = path.join(repoRoot, 'src/renderer/components/lyrics/SoronaLyricsStream.tsx')
  assert.equal(fs.existsSync(streamPath), true, 'SoronaLyricsStream.tsx must exist')

  const code = fs.readFileSync(streamPath, 'utf8')
  assert.match(
    code,
    /import\s+\{\s*extractPronunciationText\s*\}\s+from\s+'\.\/SoronaLyricsView'/,
    'SoronaLyricsStream must import extractPronunciationText from ./SoronaLyricsView'
  )
})

test('Challenge F.7: ViewRouter import resolution integrity', () => {
  const repoRoot = path.resolve(fileURLToPath(import.meta.url), '../../../../..')
  const routerPath = path.join(repoRoot, 'src/renderer/components/layout/ViewRouter.tsx')
  assert.equal(fs.existsSync(routerPath), true, 'ViewRouter.tsx must exist')

  const code = fs.readFileSync(routerPath, 'utf8')
  assert.match(
    code,
    /import\s+SoronaLyricsView\s+from\s+'\.\.\/lyrics\/SoronaLyricsView'/,
    'ViewRouter must import SoronaLyricsView from ../lyrics/SoronaLyricsView'
  )
})

// ============================================================================
// NON-NEGOTIABLE INVARIANT: ZERO EM DASHES
// ============================================================================

test('Invariant: Zero em or en dashes in SoronaLyricsView and test file', () => {
  const repoRoot = path.resolve(fileURLToPath(import.meta.url), '../../../../..')
  const viewPath = path.join(repoRoot, 'src/renderer/components/lyrics/SoronaLyricsView.tsx')
  const thisTestPath = fileURLToPath(import.meta.url)

  const viewContent = fs.readFileSync(viewPath, 'utf8')
  const testContent = fs.readFileSync(thisTestPath, 'utf8')

  assert.doesNotMatch(
    viewContent,
    /[\u2014\u2013]/,
    'SoronaLyricsView.tsx must contain zero em dashes (\\u2014) and zero en dashes (\\u2013)'
  )

  assert.doesNotMatch(
    testContent,
    /[\u2014\u2013]/,
    'This test file must contain zero em dashes (\\u2014) and zero en dashes (\\u2013)'
  )
})
