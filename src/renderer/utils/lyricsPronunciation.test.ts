import assert from 'node:assert/strict'
import test from 'node:test'
import {
  extractPronunciationText,
  isLyricsWrittenInLatinNonEnglish,
  transliterateKana,
  transliterateText
} from './lyricsPronunciation.ts'

test('renders furigana readings as kana when romanization is disabled', () => {
  assert.equal(
    extractPronunciationText(
      {
        timestampMs: 0,
        text: '東京',
        furigana: [
          { start: 0, end: 1, base: '東', reading: 'とう' },
          { start: 1, end: 2, base: '京', reading: 'きょう' },
        ],
      },
      false
    ),
    'とうきょう'
  )
})

test('renders furigana readings as romaji when romanization is enabled', () => {
  assert.equal(
    extractPronunciationText(
      {
        timestampMs: 0,
        text: '東京',
        furigana: [
          { start: 0, end: 1, base: '東', reading: 'とう' },
          { start: 1, end: 2, base: '京', reading: 'きょう' },
        ],
      },
      true
    ),
    'toukyou'
  )
})

test('transliterates kana without inserting spaces between mora', () => {
  assert.equal(
    extractPronunciationText({ timestampMs: 0, text: 'きょうは' }, true),
    'kyouha'
  )
  assert.equal(transliterateKana('なんならやるまでしとけよ'), 'nannarayarumadeshitokeyo')
})

test('handles sokuon, long vowel marks and combination kana', () => {
  assert.equal(transliterateKana('がっこう'), 'gakkou')
  assert.equal(transliterateKana('コーヒー'), 'koohii')
  assert.equal(transliterateKana('しゃしん'), 'shashin')
  assert.equal(transliterateKana('メディア'), 'media')
  assert.equal(transliterateKana('パーティー'), 'paatii')
  assert.equal(transliterateKana('ヴァイオリン'), 'vaiorin')
})

test('keeps latin words and existing spaces intact', () => {
  assert.equal(
    extractPronunciationText({ timestampMs: 0, text: 'If you gonna do it then 他二の次' }, true),
    'If you gonna do it then 他二no次'
  )
})

test('converts japanese punctuation into readable separators', () => {
  assert.equal(transliterateKana('そう、そう。'), 'sou, sou.')
})

test('returns null for lines without kana or furigana', () => {
  assert.equal(extractPronunciationText({ timestampMs: 0, text: '東京' }, true), null)
  assert.equal(extractPronunciationText({ timestampMs: 0, text: 'hello' }, true), null)
  assert.equal(extractPronunciationText({ timestampMs: 0, text: 'きょう' }, false), null)
})

test('returns null when pronunciation duplicates the original text', () => {
  assert.equal(
    extractPronunciationText(
      {
        timestampMs: 0,
        text: 'A',
        furigana: [{ start: 0, end: 1, base: 'A', reading: 'A' }],
      },
      true
    ),
    null
  )
})

test('romanizes hangul syllables into revised romanization', () => {
  assert.equal(transliterateText('사랑해'), 'saranghae')
  assert.equal(transliterateText('안녕하세요'), 'annyeonghaseyo')
  assert.equal(
    extractPronunciationText({ timestampMs: 0, text: '사랑해' }, true),
    'saranghae'
  )
})

test('romanizes cyrillic into readable latin', () => {
  assert.equal(transliterateText('Привет'), 'Privet')
  assert.equal(
    extractPronunciationText({ timestampMs: 0, text: 'Привет' }, true),
    'Privet'
  )
})

test('romanizes greek including accented letters', () => {
  assert.equal(transliterateText('Αγάπη'), 'Agapi')
  assert.equal(
    extractPronunciationText({ timestampMs: 0, text: 'Αγάπη' }, true),
    'Agapi'
  )
})

test('preserves latin runs while romanizing other scripts', () => {
  assert.equal(transliterateText('Hello 사랑'), 'Hello sarang')
})

test('leaves scripts without a romanization table untouched', () => {
  assert.equal(transliterateText('東京'), '東京')
  assert.equal(extractPronunciationText({ timestampMs: 0, text: '東京' }, true), null)
})


test('isLyricsWrittenInLatinNonEnglish returns false for empty or missing lines', () => {
  assert.equal(isLyricsWrittenInLatinNonEnglish([]), false)
})

test('isLyricsWrittenInLatinNonEnglish returns false when lines contain non-Latin scripts', () => {
  assert.equal(
    isLyricsWrittenInLatinNonEnglish([
      { timestampMs: 0, text: '君がいるから' }
    ]),
    false
  )
  assert.equal(
    isLyricsWrittenInLatinNonEnglish([
      { timestampMs: 0, text: '사랑해' }
    ]),
    false
  )
})

test('isLyricsWrittenInLatinNonEnglish returns true for Romaji lyrics matching Romaji vocabulary', () => {
  const lines = [
    { timestampMs: 1000, text: 'kimi ga iru kara' },
    { timestampMs: 3000, text: 'boku wa zutto shiawase da' },
    { timestampMs: 5000, text: 'anata to futari de zutto' }
  ]
  assert.equal(isLyricsWrittenInLatinNonEnglish(lines), true)
})

test('isLyricsWrittenInLatinNonEnglish returns false for ordinary English lyrics', () => {
  const lines = [
    { timestampMs: 1000, text: 'I think that you and I can make this work out over time' },
    { timestampMs: 3000, text: 'Every little thing will be alright when we get through' },
    { timestampMs: 5000, text: 'Just take my hand and tell me what you see' }
  ]
  assert.equal(isLyricsWrittenInLatinNonEnglish(lines), false)
})

test('isLyricsWrittenInLatinNonEnglish returns true when lines have distinct English translation', () => {
  const lines = [
    {
      timestampMs: 1000,
      text: 'Despacito quiero respirar tu cuello',
      translations: [{ lang: 'en', text: 'Slowly I want to breathe your neck' }]
    }
  ]
  assert.equal(isLyricsWrittenInLatinNonEnglish(lines), true)
})

test('isLyricsWrittenInLatinNonEnglish handles single-line Romaji lyrics', () => {
  assert.equal(isLyricsWrittenInLatinNonEnglish([{ timestampMs: 1000, text: 'aishiteru' }]), true)
  assert.equal(isLyricsWrittenInLatinNonEnglish([{ timestampMs: 1000, text: 'kimi ga suki' }]), true)
})

test('isLyricsWrittenInLatinNonEnglish matches en-US language codes', () => {
  const lines = [
    {
      timestampMs: 1000,
      text: 'sukida yo',
      translations: [{ lang: 'en-US', text: 'I love you' }]
    }
  ]
  assert.equal(isLyricsWrittenInLatinNonEnglish(lines), true)
})

test('isLyricsWrittenInLatinNonEnglish does not misclassify English songs with non-English or paraphrased translations', () => {
  const englishWithSpanish = [
    {
      timestampMs: 0,
      text: 'I am here with you in this dark room tonight',
      translations: [{ lang: 'es', text: 'Estoy aqui contigo en este cuarto oscuro esta noche' }]
    }
  ]
  assert.equal(isLyricsWrittenInLatinNonEnglish(englishWithSpanish, 'es'), false)

  const englishWithParaphrase = [
    {
      timestampMs: 0,
      text: 'I have been on my own for long enough and you are the one',
      translations: [{ lang: 'en', text: 'I am alone for long enough and you are the only one' }]
    }
  ]
  assert.equal(isLyricsWrittenInLatinNonEnglish(englishWithParaphrase, 'en'), false)
})
