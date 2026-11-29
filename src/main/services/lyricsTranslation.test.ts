import assert from 'node:assert/strict'
import test from 'node:test'
import { createScriptClassifier } from '../../shared/lyrics/nonLatinScript.ts'
import { extractPronunciationText } from '../../renderer/utils/lyricsPronunciation.ts'
import { LyricsTranslationService } from './lyricsTranslation.ts'

test('createScriptClassifier detects script languages and ignores stylized Latin lookalikes', () => {
  const classifier = createScriptClassifier([
    'Hello W\u043erld', // stylized 'o' Cyrillic lookalike on a Latin track
    'Dancing in the dark'
  ])
  assert.equal(classifier.hasNonLatinScript('Hello W\u043erld'), false)

  const jpClassifier = createScriptClassifier([
    '\u591c\u306b\u99c6\u3051\u308b', // Hiragana+Kanji -> ja
    '\u6771\u4eac\u99c5'            // Pure Kanji inside Japanese song -> stays ja
  ])
  assert.equal(jpClassifier.detectScriptLanguage('\u6771\u4eac\u99c5'), 'ja')

  const zhClassifier = createScriptClassifier(['\u591c\u7a7a\u4e2d\u6700\u4eae\u7684\u661f'])
  assert.equal(zhClassifier.detectScriptLanguage('\u591c\u7a7a\u4e2d\u6700\u4eae\u7684\u661f'), 'zh')
})

test('LyricsTranslationService uses Unison batch translations and Google romanization for Kanji', async () => {
  const calls: string[] = []
  const service = new LyricsTranslationService({
    fetch: async (input) => {
      const url = String(input)
      calls.push(url)
      if (url.includes('unison.betterlyrics.org/translate')) {
        return new Response(JSON.stringify({
          lines: [
            { translation: 'Run into the night', romanization: null, needsTranslation: true },
            { translation: 'Remember', romanization: null, needsTranslation: true }
          ],
          detectedLang: 'ja'
        }), { status: 200 })
      }
      if (url.includes('translate.googleapis.com')) {
        const parsedUrl = new URL(url)
        const q = parsedUrl.searchParams.get('q')
        assert.equal(parsedUrl.searchParams.get('sl'), 'ja')
        assert.equal(parsedUrl.searchParams.get('tl'), 'ja-Latn')
        const rom = q === '\u591c\u306b\u99c6\u3051\u308b' ? 'Yoru ni kakeru' : 'Omoidase'
        return new Response(JSON.stringify([
          [[q, q, null, null, 5], [null, null, rom, rom]],
          null,
          'ja'
        ]), { status: 200 })
      }
      return new Response('', { status: 404 })
    }
  })

  const result = await service.enrich({
    lines: [
      { index: 0, text: '\u591c\u306b\u99c6\u3051\u308b' },
      { index: 1, text: '\u601d\u3044\u51fa\u305b' },
      { index: 2, text: '\u591c\u306b\u99c6\u3051\u308b' }
    ],
    targetLanguage: 'en',
    needTranslation: true,
    needRomanization: true
  })

  assert.equal(result.lines.length, 3)
  assert.deepEqual(result.lines[0], { index: 0, translation: 'Run into the night', romanization: 'Yoru ni kakeru' })
  assert.deepEqual(result.lines[1], { index: 1, translation: 'Remember', romanization: 'Omoidase' })
  assert.deepEqual(result.lines[2], { index: 2, translation: 'Run into the night', romanization: 'Yoru ni kakeru' })

  // Identical repeat request hits cache without new fetches
  const callCountAfterFirst = calls.length
  const cached = await service.enrich({
    lines: [
      { index: 0, text: '\u591c\u306b\u99c6\u3051\u308b' },
      { index: 1, text: '\u601d\u3044\u51fa\u305b' },
      { index: 2, text: '\u591c\u306b\u99c6\u3051\u308b' }
    ],
    targetLanguage: 'en',
    needTranslation: true,
    needRomanization: true
  })
  assert.equal(calls.length, callCountAfterFirst)
  assert.equal(cached.lines.length, 3)
})

test('LyricsTranslationService falls back to Google Translate when Unison fails and suppresses same-language output', async () => {
  const service = new LyricsTranslationService({
    fetch: async (input) => {
      const url = String(input)
      if (url.includes('unison.betterlyrics.org')) {
        return new Response('bad gateway', { status: 502 })
      }
      const parsed = new URL(url)
      const q = parsed.searchParams.get('q') ?? ''
      if (q.includes('Hola')) {
        return new Response(JSON.stringify([
          [['Hello\n', 'Hola\n'], ['My love', 'Mi amor']],
          null,
          'es'
        ]), { status: 200 })
      }
      return new Response(JSON.stringify([
        [['Already English', 'Already English']],
        null,
        'en'
      ]), { status: 200 })
    }
  })

  const spanishResult = await service.enrich({
    lines: [
      { index: 0, text: 'Hola' },
      { index: 1, text: 'Mi amor' }
    ],
    targetLanguage: 'en',
    needTranslation: true,
    needRomanization: false
  })
  assert.deepEqual(spanishResult.lines, [
    { index: 0, translation: 'Hello' },
    { index: 1, translation: 'My love' }
  ])

  const englishResult = await service.enrich({
    lines: [{ index: 0, text: 'Already English' }],
    targetLanguage: 'en',
    needTranslation: true,
    needRomanization: false
  })
  assert.equal(englishResult.lines.length, 0)
})

test('extractPronunciationText surfaces online romanization for Kanji and non-Latin lines when enabled', () => {
  assert.equal(extractPronunciationText({ timestampMs: 0, text: '\u6771\u4eac' }, true), null)
  assert.equal(
    extractPronunciationText({ timestampMs: 0, text: '\u6771\u4eac', romanization: 'T\u014dky\u014d' }, true),
    'T\u014dky\u014d'
  )
  assert.equal(
    extractPronunciationText({ timestampMs: 0, text: '\u6771\u4eac', romanization: 'T\u014dky\u014d' }, false),
    null
  )
})
