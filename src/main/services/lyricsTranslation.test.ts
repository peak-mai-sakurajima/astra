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
        assert.equal(parsedUrl.searchParams.get('client'), 'dict-chrome-ex')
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

test('LyricsTranslationService batches Japanese romanization with pilcrow separator and retries transient 429 without fallback storm', async () => {
  let shouldFail = true
  let googleCalls = 0
  let callsDuringFirst = 0
  let callsDuringSecond = 0
  const service = new LyricsTranslationService({
    fetch: async (input) => {
      const url = String(input)
      if (url.includes('translate.googleapis.com')) {
        googleCalls += 1
        if (shouldFail) {
          callsDuringFirst += 1
          return new Response('rate limit', { status: 429 })
        }
        callsDuringSecond += 1
        const parsedUrl = new URL(url)
        assert.equal(parsedUrl.searchParams.get('q')?.includes('\u00b6'), true)
        return new Response(JSON.stringify([
          [[null, null, 'Yoru ni kakeru \u00b6 Omoidase \u00b6 Tokyo Eki', 'Yoru ni kakeru \u00b6 Omoidase \u00b6 Tokyo Eki']],
          null,
          'ja'
        ]), { status: 200 })
      }
      return new Response('', { status: 404 })
    }
  })

  const req = {
    lines: [
      { index: 0, text: '\u591c\u306b\u99c6\u3051\u308b' },
      { index: 1, text: '\u601d\u3044\u51fa\u305b' },
      { index: 2, text: '\u6771\u4eac\u99c5' }
    ],
    targetLanguage: 'en',
    needTranslation: false,
    needRomanization: true
  }

  const first = await service.enrich(req)
  assert.equal(first.lines.length, 0)
  // Transient 429 must short-circuit without firing per-line fallback requests.
  assert.equal(callsDuringFirst, 1)
  shouldFail = false
  const second = await service.enrich(req)
  assert.equal(second.lines.length, 3)
  assert.equal(second.lines[0].romanization, 'Yoru ni kakeru')
  assert.equal(second.lines[1].romanization, 'Omoidase')
  assert.equal(second.lines[2].romanization, 'Tokyo Eki')
  assert.equal(callsDuringSecond, 1)
  assert.equal(googleCalls, 2)
})

test('LyricsTranslationService retries partial enrich when Unison succeeds and Google romanization hits 429', async () => {
  let romanizeFails = true
  let googleCalls = 0
  const service = new LyricsTranslationService({
    fetch: async (input) => {
      const url = String(input)
      if (url.includes('unison.betterlyrics.org/translate')) {
        return new Response(JSON.stringify({
          lines: [
            { translation: 'Run into the night', romanization: null, needsTranslation: true },
            { translation: 'Remember', romanization: null, needsTranslation: true },
            { translation: 'Tokyo Station', romanization: null, needsTranslation: true }
          ],
          detectedLang: 'ja'
        }), { status: 200 })
      }
      if (url.includes('translate.googleapis.com')) {
        googleCalls += 1
        if (romanizeFails) return new Response('rate limit', { status: 429 })
        return new Response(JSON.stringify([
          [[null, null, 'Yoru ni kakeru \u00b6 Omoidase \u00b6 Tokyo Eki', 'Yoru ni kakeru \u00b6 Omoidase \u00b6 Tokyo Eki']],
          null,
          'ja'
        ]), { status: 200 })
      }
      return new Response('', { status: 404 })
    }
  })

  const req = {
    lines: [
      { index: 0, text: '\u591c\u306b\u99c6\u3051\u308b' },
      { index: 1, text: '\u601d\u3044\u51fa\u305b' },
      { index: 2, text: '\u6771\u4eac\u99c5' }
    ],
    targetLanguage: 'en',
    needTranslation: true,
    needRomanization: true
  }

  const first = await service.enrich(req)
  assert.equal(first.lines.length, 3)
  assert.equal(first.lines[0].translation, 'Run into the night')
  assert.equal(first.lines[0].romanization, undefined)
  assert.equal(googleCalls, 1)

  romanizeFails = false
  const second = await service.enrich(req)
  assert.equal(second.lines.length, 3)
  assert.equal(second.lines[0].romanization, 'Yoru ni kakeru')
  assert.equal(googleCalls, 2)
})

test('LyricsTranslationService preserves standalone newline separator segments in non-Japanese romanization batches', async () => {
  let calls = 0
  const service = new LyricsTranslationService({
    fetch: async (input) => {
      const url = String(input)
      if (url.includes('translate.googleapis.com')) {
        calls += 1
        return new Response(JSON.stringify([
          [
            [null, null, 'salanghaeyo', 'salanghaeyo'],
            [null, null, '\n', '\n'],
            [null, null, 'bogo sip-eo', 'bogo sip-eo'],
            [null, null, '\n', '\n'],
            [null, null, 'oneul bam-e', 'oneul bam-e']
          ],
          null,
          'ko'
        ]), { status: 200 })
      }
      return new Response('', { status: 404 })
    }
  })

  const res = await service.enrich({
    lines: [
      { index: 0, text: '\uc0ac\ub791\ud574\uc694' },
      { index: 1, text: '\ubcf4\uace0 \uc2f6\uc5b4' },
      { index: 2, text: '\uc624\ub298 \ubc24\uc5d0' }
    ],
    targetLanguage: 'en',
    needTranslation: false,
    needRomanization: true
  })
  assert.equal(calls, 1)
  assert.deepEqual(res.lines, [
    { index: 0, romanization: 'salanghaeyo' },
    { index: 1, romanization: 'bogo sip-eo' },
    { index: 2, romanization: 'oneul bam-e' }
  ])
})

test('LyricsTranslationService normalizes Kangxi radicals before Google requests while keeping original cache keys', async () => {
  const seenQueries: string[] = []
  const service = new LyricsTranslationService({
    fetch: async (input) => {
      const url = new URL(String(input))
      if (url.hostname === 'translate.googleapis.com') {
        const q = url.searchParams.get('q') ?? ''
        seenQueries.push(q)
        if (url.searchParams.get('tl') === 'ja-Latn') {
          return new Response(JSON.stringify([
            [[null, null, 'Futaridake no sora \u00b6 sono hitokoto de \u00b6 hi ga shizumu', 'Futaridake no sora \u00b6 sono hitokoto de \u00b6 hi ga shizumu']],
            null,
            'ja'
          ]), { status: 200 })
        }
        return new Response(JSON.stringify([
          [['Just the two of us\nThat one word\nThe sun sets', q]],
          null,
          'ja'
        ]), { status: 200 })
      }
      return new Response('', { status: 404 })
    }
  })

  // U+2F06 (⼆), U+2F08 (⼈), U+2F00 (⼀), U+2F94 (⾔), U+2F47 (⽇)
  const res = await service.enrich({
    lines: [
      { index: 0, text: '\u2f06\u2f08\u3060\u3051\u306e\u7a7a' },
      { index: 1, text: '\u305d\u306e\u2f00\u2f94\u3067' },
      { index: 2, text: '\u2f47\u304c\u6c88\u3080' }
    ],
    targetLanguage: 'en',
    needTranslation: true,
    needRomanization: true
  })

  assert.equal(seenQueries.length, 2)
  for (const query of seenQueries) {
    assert.equal(/[\u2e80-\u2fdf]/.test(query), false, `expected no Kangxi radicals in query: ${query}`)
    assert.ok(query.includes('\u4e8c\u4eba'))
  }
  assert.deepEqual(res.lines, [
    { index: 0, translation: 'Just the two of us', romanization: 'Futaridake no sora' },
    { index: 1, translation: 'That one word', romanization: 'sono hitokoto de' },
    { index: 2, translation: 'The sun sets', romanization: 'hi ga shizumu' }
  ])
})

test('LyricsTranslationService short-circuits non-transient 400 errors without per-line fallback storms', async () => {
  let translateCalls = 0
  let romanizeCalls = 0
  const service = new LyricsTranslationService({
    fetch: async (input) => {
      const url = String(input)
      if (url.includes('unison.betterlyrics.org')) {
        return new Response('unavailable', { status: 503 })
      }
      if (url.includes('translate.googleapis.com')) {
        const parsed = new URL(url)
        if (parsed.searchParams.get('tl') === 'ja-Latn') {
          romanizeCalls += 1
        } else {
          translateCalls += 1
        }
        return new Response('bad request', { status: 400 })
      }
      return new Response('', { status: 404 })
    }
  })

  const res = await service.enrich({
    lines: [
      { index: 0, text: '\u591c\u306b\u99c6\u3051\u308b' },
      { index: 1, text: '\u601d\u3044\u51fa\u305b' },
      { index: 2, text: '\u6771\u4eac\u99c5' }
    ],
    targetLanguage: 'en',
    needTranslation: true,
    needRomanization: true
  })

  assert.equal(res.lines.length, 0)
  assert.equal(translateCalls, 1)
  assert.equal(romanizeCalls, 1)
})

test('LyricsTranslationService retries when Google per-line translation fallback hits HTTP 429', async () => {
  let phase: 'fail' | 'recover' = 'fail'
  let googleCalls = 0
  const service = new LyricsTranslationService({
    fetch: async (input) => {
      const url = String(input)
      if (url.includes('unison.betterlyrics.org')) {
        return new Response('unavailable', { status: 503 })
      }
      if (url.includes('translate.googleapis.com')) {
        googleCalls += 1
        const parsed = new URL(url)
        const q = parsed.searchParams.get('q') ?? ''
        // Force newline mismatch on the batch call so per-line fallback executes.
        if (q.includes('\n')) {
          if (phase === 'fail') {
            return new Response(JSON.stringify([[['merged line', q]], null, 'ja']), { status: 200 })
          }
          return new Response(JSON.stringify([[['Into the night\n', 'a\n'], ['Remember', 'b']], null, 'ja']), { status: 200 })
        }
        return new Response('rate limit', { status: 429 })
      }
      return new Response('', { status: 404 })
    }
  })

  const req = {
    lines: [
      { index: 0, text: '\u591c\u306b\u99c6\u3051\u308b' },
      { index: 1, text: '\u601d\u3044\u51fa\u305b' }
    ],
    targetLanguage: 'en',
    needTranslation: true,
    needRomanization: false
  }

  const first = await service.enrich(req)
  assert.equal(first.lines.length, 0)
  assert.equal(googleCalls, 3)

  phase = 'recover'
  const second = await service.enrich(req)
  assert.deepEqual(second.lines, [
    { index: 0, translation: 'Into the night' },
    { index: 1, translation: 'Remember' }
  ])
  assert.equal(googleCalls, 4)
})
