import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildSynthesizedTimedRomanization,
  toBraccatoLyrics
} from './braccatoPresentation.ts'

test('maps line timing from the next cue and holds the final line', () => {
  assert.deepEqual(
    toBraccatoLyrics([
      { timestampMs: 1_000, text: 'one' },
      { timestampMs: 2_500, text: 'two' },
    ]),
    [
      { startTimeMs: 1_000, words: 'one', durationMs: 1_500 },
      { startTimeMs: 2_500, words: 'two', durationMs: 4_000 },
    ]
  )
})

test('maps timed words to parts and ends the last part at the line end', () => {
  assert.deepEqual(
    toBraccatoLyrics([
      {
        timestampMs: 1_000,
        text: 'hold on',
        words: [
          { timestampMs: 1_000, text: 'hold' },
          { timestampMs: 1_400, text: 'on' },
        ],
      },
      { timestampMs: 2_000, text: 'next' },
    ]),
    [
      {
        startTimeMs: 1_000,
        words: 'hold on',
        durationMs: 1_000,
        parts: [
          { startTimeMs: 1_000, words: 'hold', durationMs: 400 },
          { startTimeMs: 1_400, words: 'on', durationMs: 600 },
        ],
      },
      { startTimeMs: 2_000, words: 'next', durationMs: 4_000 },
    ]
  )
})

test('maps translations to the primary translation and the lookup table', () => {
  assert.deepEqual(
    toBraccatoLyrics([
      {
        timestampMs: 1_000,
        text: 'hello',
        translations: [
          { lang: 'en', text: 'hello' },
          { lang: 'ja', text: 'こんにちは' },
        ],
      },
    ]),
    [
      {
        startTimeMs: 1_000,
        words: 'hello',
        durationMs: 4_000,
        translation: { text: 'hello', lang: 'en' },
        translations: { en: 'hello', ja: 'こんにちは' },
      },
    ]
  )
})

test('maps silence cues to instrumental lines without parts', () => {
  assert.deepEqual(
    toBraccatoLyrics([
      { timestampMs: 1_000, text: '', kind: 'silence', words: [{ timestampMs: 1_000, text: 'x' }] },
      { timestampMs: 5_000, text: 'after' },
    ]),
    [
      { startTimeMs: 1_000, words: '', durationMs: 4_000, isInstrumental: true },
      { startTimeMs: 5_000, words: 'after', durationMs: 4_000 },
    ]
  )
})

test('adds an animated instrumental cue for a long timed gap after vocals', () => {
  assert.deepEqual(
    toBraccatoLyrics([
      {
        timestampMs: 1_000,
        text: 'sing',
        words: [{ timestampMs: 1_000, text: 'sing', durationMs: 800 }],
      },
      { timestampMs: 4_000, text: 'again' },
    ]),
    [
      {
        startTimeMs: 1_000,
        words: 'sing',
        durationMs: 1_200,
        parts: [{ startTimeMs: 1_000, words: 'sing', durationMs: 800 }],
      },
      {
        startTimeMs: 2_200,
        words: '',
        durationMs: 1_800,
        isInstrumental: true,
      },
      { startTimeMs: 4_000, words: 'again', durationMs: 4_000 },
    ]
  )
})

test('does not add an instrumental cue for short gaps between vocal lines', () => {
  assert.deepEqual(
    toBraccatoLyrics([
      {
        timestampMs: 1_000,
        text: 'sing',
        words: [{ timestampMs: 1_000, text: 'sing', durationMs: 800 }],
      },
      { timestampMs: 3_000, text: 'again' },
    ]),
    [
      {
        startTimeMs: 1_000,
        words: 'sing',
        durationMs: 1_200,
        parts: [{ startTimeMs: 1_000, words: 'sing', durationMs: 800 }],
      },
      { startTimeMs: 3_000, words: 'again', durationMs: 4_000 },
    ]
  )
})

test('drops empty and invalid cues instead of fabricating timing', () => {
  assert.deepEqual(
    toBraccatoLyrics([
      { timestampMs: Number.NaN, text: 'invalid' },
      { timestampMs: 1_000, text: '   ' },
      { timestampMs: 2_000, text: 'kept' },
    ]),
    [{ startTimeMs: 2_000, words: 'kept', durationMs: 4_000 }]
  )
})

test('never invents word parts when the source has no word timings', () => {
  assert.deepEqual(toBraccatoLyrics([{ timestampMs: 1_000, text: 'plain' }]), [
    { startTimeMs: 1_000, words: 'plain', durationMs: 4_000 },
  ])
})

test('approximates proportional word timings only when opted in', () => {
  assert.deepEqual(
    toBraccatoLyrics([{ timestampMs: 1_000, text: 'hold on' }], { approximateWordTiming: true }),
    [
      {
        startTimeMs: 1_000,
        words: 'hold on',
        durationMs: 4_000,
        parts: [
          { startTimeMs: 1_000, words: 'hold', durationMs: 2_667 },
          { startTimeMs: 3_667, words: ' ', durationMs: 0 },
          { startTimeMs: 3_667, words: 'on', durationMs: 1_333 },
        ],
      },
    ]
  )
})

test('splits unspaced Japanese lines into animated syllables when opted in', () => {
  const [lyric] = toBraccatoLyrics(
    [{ timestampMs: 1_000, text: 'ねえ今日は' }, { timestampMs: 3_000, text: 'next' }],
    { approximateWordTiming: true }
  )
  const parts = lyric.parts ?? []
  assert.equal(parts.map((part) => part.words).join(''), 'ねえ今日は')
  assert.ok(parts.length > 2)
  assert.equal(parts[0].startTimeMs, 1_000)
  const last = parts[parts.length - 1]
  assert.equal(last.startTimeMs + last.durationMs, 3_000)
  assert.ok(parts.every((part) => part.durationMs > 0))
})

test('keeps exact word timings instead of approximating them', () => {
  const [lyric] = toBraccatoLyrics(
    [
      {
        timestampMs: 1_000,
        text: 'hold on',
        words: [
          { timestampMs: 1_000, text: 'hold' },
          { timestampMs: 1_400, text: 'on' },
        ],
      },
      { timestampMs: 2_000, text: 'next' },
    ],
    { approximateWordTiming: true }
  )
  assert.deepEqual(lyric.parts, [
    { startTimeMs: 1_000, words: 'hold', durationMs: 400 },
    { startTimeMs: 1_400, words: 'on', durationMs: 600 },
  ])
})

test('selects the translation language by priority instead of source order', () => {
  assert.deepEqual(
    toBraccatoLyrics(
      [
        {
          timestampMs: 1_000,
          text: 'hello',
          translations: [
            { lang: 'en', text: 'hello' },
            { lang: 'ja-Latn', text: 'konnichiwa' },
          ],
        },
      ],
      { translationLanguagePriority: ['ja-Latn', 'en'] }
    ),
    [
      {
        startTimeMs: 1_000,
        words: 'hello',
        durationMs: 4_000,
        translation: { text: 'konnichiwa', lang: 'ja-Latn' },
        translations: { en: 'hello', 'ja-Latn': 'konnichiwa' },
      },
    ]
  )
})

test('falls back to the first translation when no priority language matches', () => {
  const [lyric] = toBraccatoLyrics(
    [
      {
        timestampMs: 1_000,
        text: 'hello',
        translations: [
          { lang: 'fr', text: 'bonjour' },
          { lang: 'de', text: 'hallo' },
        ],
      },
    ],
    { translationLanguagePriority: ['en'] }
  )
  assert.deepEqual(lyric.translation, { text: 'bonjour', lang: 'fr' })
})

test('ends the last word at the declared line end instead of the next cue', () => {
  const [line] = toBraccatoLyrics([
    {
      timestampMs: 1_000,
      endTimestampMs: 4_000,
      text: 'hold on',
      words: [
        { timestampMs: 1_000, text: 'hold' },
        { timestampMs: 3_000, text: 'on' },
      ],
    },
    { timestampMs: 8_000, text: 'next' },
  ])
  assert.equal(line.durationMs, 3_000)
  assert.deepEqual(line.parts, [
    { startTimeMs: 1_000, words: 'hold', durationMs: 2_000 },
    { startTimeMs: 3_000, words: 'on', durationMs: 1_000 },
  ])
})

test('uses the declared line end for the final line instead of the post-line hold', () => {
  assert.deepEqual(
    toBraccatoLyrics([{ timestampMs: 1_000, endTimestampMs: 2_500, text: 'last' }]),
    [{ startTimeMs: 1_000, words: 'last', durationMs: 1_500 }]
  )
})

test('ignores a declared line end that lands before the last word starts', () => {
  const [line] = toBraccatoLyrics([
    {
      timestampMs: 1_000,
      endTimestampMs: 1_500,
      text: 'a b',
      words: [
        { timestampMs: 1_000, text: 'a' },
        { timestampMs: 2_000, text: 'b' },
      ],
    },
    { timestampMs: 5_000, text: 'next' },
  ])
  // Declared end (1500ms) precedes word 'b' (2000ms), so it is ignored and the trailing word completes naturally instead of stretching across the 3s gap.
  assert.equal(line.durationMs, 2_400)
  assert.deepEqual(line.parts, [
    { startTimeMs: 1_000, words: 'a', durationMs: 1_000 },
    { startTimeMs: 2_000, words: 'b', durationMs: 1_000 },
  ])
})


test('buildSynthesizedTimedRomanization synthesizes timed parts matching word tokens', () => {
  const romanized = 'Kimi ga iru kara'
  const sourceParts = [
    { words: '君が', startTimeMs: 1000, durationMs: 800 },
    { words: 'いるから', startTimeMs: 1800, durationMs: 1200 }
  ]
  const timed = buildSynthesizedTimedRomanization(romanized, sourceParts)
  assert.ok(timed !== null)
  assert.equal(timed.length, 4)
  assert.equal(timed[0].words, 'Kimi ')
  assert.equal(timed[1].words, 'ga ')
  assert.equal(timed[2].words, 'iru ')
  assert.equal(timed[3].words, 'kara')
  assert.equal(timed[0].startTimeMs, 1000)
  assert.ok(timed[0].durationMs > 0)
  assert.ok(timed[1].startTimeMs >= timed[0].startTimeMs)
  assert.ok(timed[2].startTimeMs >= 1800)
  assert.ok(timed[3].startTimeMs >= timed[2].startTimeMs)
})

test('buildSynthesizedTimedRomanization handles empty source parts gracefully', () => {
  const romanized = 'Hello world'
  const timed = buildSynthesizedTimedRomanization(romanized, [])
  assert.equal(timed, null)
})

test('buildSynthesizedTimedRomanization handles empty or whitespace text', () => {
  const timed = buildSynthesizedTimedRomanization('   ', [{ words: 'test', startTimeMs: 500, durationMs: 500 }])
  assert.equal(timed, null)
})

test('toBraccatoLyrics matches BCP-47 regional translation tags by base language', () => {
  const [line] = toBraccatoLyrics([
    {
      timestampMs: 1_000,
      endTimestampMs: 3_000,
      text: 'Kimi',
      translations: [
        { lang: 'zh-Hans', text: 'Ni' },
        { lang: 'en-US', text: 'You' }
      ]
    }
  ], { translationLanguagePriority: ['en'] })
  assert.deepEqual(line.translation, { lang: 'en-US', text: 'You' })
})

test('buildSynthesizedTimedRomanization stays monotonic and non-overlapping for uneven word counts', () => {
  const cases = [
    {
      text: 'one two three four',
      sourceParts: [
        { words: 'a', startTimeMs: 1_000, durationMs: 600 },
        { words: 'b', startTimeMs: 1_600, durationMs: 600 },
        { words: 'c', startTimeMs: 2_200, durationMs: 600 }
      ]
    },
    {
      text: 'one two three four five',
      sourceParts: [
        { words: 'a', startTimeMs: 0, durationMs: 1_000 },
        { words: 'b', startTimeMs: 1_000, durationMs: 1_000 }
      ]
    }
  ]

  for (const entry of cases) {
    const timed = buildSynthesizedTimedRomanization(entry.text, entry.sourceParts)
    assert.ok(timed !== null)
    assert.equal(timed.length, entry.text.split(' ').length)
    for (let i = 1; i < timed.length; i += 1) {
      const prevEnd = timed[i - 1].startTimeMs + timed[i - 1].durationMs
      assert.ok(timed[i].startTimeMs >= timed[i - 1].startTimeMs, `word ${i} went backwards`)
      assert.ok(timed[i].startTimeMs >= prevEnd, `word ${i} overlapped word ${i - 1} (${timed[i].startTimeMs} < ${prevEnd})`)
    }
  }
})
