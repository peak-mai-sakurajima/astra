import assert from 'node:assert/strict'
import test from 'node:test'
import {
  BINIMUM_DEFAULT_MIRRORS,
  SORONA_LYRICS_SOURCES,
  SoronaLyricsChain,
  createEnhancedLrc,
  parseBinimumLyricsResponse,
  parseTtmlLyrics,
  type SoronaFetch
} from './lyricsSorona.ts'
import { createLyricsPayload } from './lyricsParsing.ts'
import type { LyricsTrackQuery } from '../../types/lyrics.ts'

const BINIMUM_FIXTURE = {
  type: 'Word',
  metadata: {
    source: 'qApple',
    title: 'Blinding Lights',
    artist: 'The Weeknd',
    album: 'After Hours',
    language: 'en'
  },
  lyrics: [
    {
      time: 27395,
      duration: 1565,
      text: 'I been tryna call',
      syllabus: [
        { time: 27395, duration: 154, text: 'I ' },
        { time: 27549, duration: 191, text: 'been ' },
        { time: 27740, duration: 337, text: 'tryna ' },
        { time: 28077, duration: 883, text: 'call' }
      ]
    },
    {
      time: 30189,
      duration: 2340,
      text: "I've been on my own for long enough",
      syllabus: [
        { time: 30189, duration: 207, text: "I've " },
        { time: 30396, duration: 246, text: 'been ' },
        { time: 30642, duration: 157, text: 'on ' },
        { time: 30799, duration: 185, text: 'my ' },
        { time: 30984, duration: 261, text: 'own ' },
        { time: 31245, duration: 253, text: 'for ' },
        { time: 31498, duration: 341, text: 'long ' },
        { time: 31839, duration: 690, text: 'enough' }
      ]
    }
  ]
}

function makeQuery(overrides: Partial<LyricsTrackQuery> = {}): LyricsTrackQuery {
  return {
    path: '/music/track.flac',
    title: 'Blinding Lights',
    artist: 'The Weeknd',
    album: 'After Hours',
    durationSeconds: 200,
    ...overrides
  }
}

function jsonResponse(body: unknown, status = 200): { ok: boolean; status: number; json: () => Promise<unknown> } {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body
  }
}

function makeFetch(
  handler: (url: string, init?: { signal?: AbortSignal }) => Promise<{
    ok: boolean
    status: number
    json: () => Promise<unknown>
  }>
): SoronaFetch {
  const calls: string[] = []
  const fetchImpl = async (url: string, init?: { signal?: AbortSignal }) => {
    calls.push(url)
    return handler(url, init)
  }
  ;(fetchImpl as unknown as { calls: string[] }).calls = calls
  return fetchImpl as unknown as SoronaFetch
}

test('SORONA_LYRICS_SOURCES keeps the 16 Sorona source keys in priority order', () => {
  assert.equal(SORONA_LYRICS_SOURCES.length, 16)
  assert.deepEqual(
    SORONA_LYRICS_SOURCES.map((source) => source.key),
    [
      'bLyrics-richsynced',
      'unison-richsynced',
      'binimum-richsynced',
      'unison-wordsynced',
      'portato-richsynced',
      'musixmatch-richsync',
      'bLyrics-synced',
      'unison-synced',
      'yt-captions',
      'binimum-synced',
      'lrclib-synced',
      'legato-synced',
      'musixmatch-synced',
      'yt-lyrics',
      'unison-plain',
      'lrclib-plain'
    ]
  )
  assert.deepEqual(
    SORONA_LYRICS_SOURCES.map((source) => source.priority),
    Array.from({ length: 16 }, (_, index) => index)
  )
})

test('parseBinimumLyricsResponse converts syllabus timing into word timed lines', () => {
  const payload = parseBinimumLyricsResponse(BINIMUM_FIXTURE)
  assert.ok(payload)
  assert.equal(payload.source, 'binimum')
  assert.equal(payload.provider, 'binimum')
  assert.equal(payload.format, 'lrc')
  assert.equal(payload.syncedLines.length, 2)

  const firstLine = payload.syncedLines[0]
  assert.equal(firstLine.timestampMs, 27395)
  assert.equal(firstLine.text, 'I been tryna call')
  assert.deepEqual(firstLine.words?.map((word) => word.text), ['I ', 'been ', 'tryna ', 'call'])
  assert.deepEqual(firstLine.words?.map((word) => word.timestampMs), [27395, 27549, 27740, 28077])
  assert.equal(firstLine.endTimestampMs, 28960)
  assert.equal(payload.plainLyrics, 'I been tryna call\nI\'ve been on my own for long enough')
})

test('parseBinimumLyricsResponse keeps line timing when syllabus is missing', () => {
  const payload = parseBinimumLyricsResponse({
    lyrics: [
      { time: 1000, duration: 500, text: 'Only a line' },
      { time: 2000, duration: 500, text: 'Another line' }
    ]
  })
  assert.ok(payload)
  assert.equal(payload.syncedLines.length, 2)
  assert.equal(payload.syncedLines[0].words, undefined)
  assert.equal(payload.syncedLines[0].endTimestampMs, 1500)
})

test('parseBinimumLyricsResponse rejects empty payloads', () => {
  assert.equal(parseBinimumLyricsResponse({ lyrics: [] }), null)
  assert.equal(parseBinimumLyricsResponse(null), null)
  assert.equal(parseBinimumLyricsResponse({ lyrics: [{ text: 'no timing' }] }), null)
})

test('createEnhancedLrc round-trips word timing through createLyricsPayload', () => {
  const payload = parseBinimumLyricsResponse(BINIMUM_FIXTURE)
  assert.ok(payload)
  const enhanced = createEnhancedLrc(payload.syncedLines)
  assert.ok(enhanced)
  assert.match(enhanced, /^\[00:27\.395\]<00:27\.395>I </)

  const reparsed = createLyricsPayload('binimum', 'binimum', 'lrc', payload.plainLyrics, enhanced, payload.syncedLines)
  assert.ok(reparsed)
  assert.deepEqual(
    reparsed.syncedLines[0].words?.map((word) => word.text),
    ['I ', 'been ', 'tryna ', 'call']
  )
})

test('parseTtmlLyrics reads TTML lines and word spans', () => {
  const ttml = `<?xml version="1.0" encoding="UTF-8"?>
<tt xmlns="http://www.w3.org/ns/ttml" xmlns:ttm="http://www.w3.org/ns/ttml#metadata">
  <body><div>
    <p begin="00:00:05.000" end="00:00:08.500"><span begin="00:00:05.000">Hello </span><span begin="00:00:05.600">world</span></p>
    <p begin="00:00:09.000" end="00:00:12.000">Plain &amp; simple</p>
  </div></body>
</tt>`

  const lines = parseTtmlLyrics(ttml)
  assert.equal(lines.length, 2)
  assert.equal(lines[0].timestampMs, 5000)
  assert.equal(lines[0].text, 'Hello world')
  assert.deepEqual(lines[0].words?.map((word) => word.text), ['Hello ', 'world'])
  assert.deepEqual(lines[0].words?.map((word) => word.timestampMs), [5000, 5600])
  assert.equal(lines[1].text, 'Plain & simple')
  assert.equal(lines[1].words, undefined)
  assert.equal(lines[0].endTimestampMs, 8500)
  assert.equal(lines[1].endTimestampMs, 12000)
})

test('parseTtmlLyrics returns no lines for non TTML text', () => {
  assert.deepEqual(parseTtmlLyrics('plain text without timed paragraphs'), [])
})

test('SoronaLyricsChain prefers richsync binimum results over line only fallbacks', async () => {
  const fetchImpl = makeFetch(async (url) => {
    if (url.startsWith(BINIMUM_DEFAULT_MIRRORS[0])) {
      return jsonResponse({ lyrics: [{ time: 1000, duration: 500, text: 'Line only' }] })
    }
    return jsonResponse(BINIMUM_FIXTURE)
  })

  const chain = new SoronaLyricsChain({ fetch: fetchImpl })
  const result = await chain.lookup(makeQuery())

  assert.equal(result.status, 'hit')
  if (result.status !== 'hit') return
  assert.equal(result.sourceKey, 'binimum-richsynced')
  assert.equal(result.syncType, 'syllable')
  assert.ok(result.lyrics.syncedLines[0].words?.length)
})

test('SoronaLyricsChain reports filled source keys and falls back to line sync', async () => {
  const fetchImpl = makeFetch(async () => jsonResponse({
    lyrics: [{ time: 1000, duration: 500, text: 'Line only' }]
  }))

  const chain = new SoronaLyricsChain({ fetch: fetchImpl, unisonEnabled: false })
  const result = await chain.lookup(makeQuery())

  assert.equal(result.status, 'hit')
  if (result.status !== 'hit') return
  assert.equal(result.sourceKey, 'binimum-synced')
  assert.equal(result.syncType, 'line')
  assert.deepEqual(result.filledSourceKeys, ['binimum-synced'])
})

test('SoronaLyricsChain returns not_found when every provider misses', async () => {
  const fetchImpl = makeFetch(async () => jsonResponse({ error: 'nope' }, 404))
  const chain = new SoronaLyricsChain({ fetch: fetchImpl, unisonEnabled: false })
  const result = await chain.lookup(makeQuery())
  assert.equal(result.status, 'not_found')
})

test('SoronaLyricsChain returns transient_error when every provider fails', async () => {
  const fetchImpl = makeFetch(async () => {
    throw new Error('socket hang up')
  })
  const chain = new SoronaLyricsChain({ fetch: fetchImpl, unisonEnabled: false })
  const result = await chain.lookup(makeQuery())
  assert.equal(result.status, 'transient_error')
})

test('SoronaLyricsChain can read Unison TTML results when enabled', async () => {
  const fetchImpl = makeFetch(async (url) => {
    if (url.startsWith('https://unison.betterlyrics.org')) {
      return jsonResponse({
        data: {
          format: 'ttml',
          lyrics: '<tt><body><div><p begin="00:00:01.000" end="00:00:03.000"><span begin="00:00:01.000">Uni</span><span begin="00:00:01.500">son</span></p></div></body></tt>'
        }
      })
    }
    return jsonResponse({}, 404)
  })

  const chain = new SoronaLyricsChain({ fetch: fetchImpl })
  const result = await chain.lookup(makeQuery({ path: 'youtube_music://4NRXx6U8ABQ' }))

  assert.equal(result.status, 'hit')
  if (result.status !== 'hit') return
  assert.equal(result.sourceKey, 'unison-richsynced')
  assert.equal(result.lyrics.syncedLines[0].text, 'Unison')
})

test('SoronaLyricsChain.lookupSource isolates a single provider', async () => {
  const fetchImpl = makeFetch(async (url) => {
    if (url.startsWith('https://unison.betterlyrics.org')) {
      return jsonResponse({
        data: {
          format: 'ttml',
          lyrics: '<tt><body><div><p begin="00:00:01.000" end="00:00:03.000">Unison line</p></div></body></tt>'
        }
      })
    }
    return jsonResponse({ lyrics: [{ time: 1000, duration: 500, text: 'Binimum line' }] })
  })

  const chain = new SoronaLyricsChain({ fetch: fetchImpl })
  const unison = await chain.lookupSource('unison', makeQuery({ path: 'youtube_music://4NRXx6U8ABQ' }))
  assert.equal(unison.source, 'unison')
  assert.equal(unison.status, 'hit')

  const binimum = await chain.lookupSource('binimum', makeQuery())
  assert.equal(binimum.source, 'binimum')
  assert.equal(binimum.status, 'hit')
  if (binimum.status !== 'hit') return
  assert.equal(binimum.lyrics.source, 'binimum')
})

test('SoronaLyricsChain.lookupAll reports every Sorona source in registry order', async () => {
  const fetchImpl = makeFetch(async (url) => {
    if (url.startsWith('https://unison.betterlyrics.org')) {
      return jsonResponse({
        data: {
          format: 'ttml',
          lyrics: '<tt><body><div><p begin="00:00:01.000" end="00:00:03.000">Unison line</p></div></body></tt>'
        }
      })
    }
    return jsonResponse({ lyrics: [{ time: 1000, duration: 500, text: 'Binimum line' }] })
  })

  const chain = new SoronaLyricsChain({ fetch: fetchImpl })
  const results = await chain.lookupAll(makeQuery({ path: 'youtube_music://4NRXx6U8ABQ' }))

  assert.deepEqual(results.map((entry) => entry.source), ['binimum', 'unison'])
  assert.equal(results.filter((entry) => entry.status === 'hit').length, 2)
})

test('parseTtmlLyrics preserves inter-span spacing and parses iTunesMetadata translations and transliterations', () => {
  const ttml = `<?xml version="1.0" encoding="UTF-8"?>
<tt xmlns="http://www.w3.org/ns/ttml" xmlns:itunes="http://music.apple.com/lyric-ttml-internal" xml:lang="ja">
  <head><metadata>
    <iTunesMetadata xmlns="http://music.apple.com/lyric-ttml-internal">
      <translations>
        <translation type="subtitle" xml:lang="en">
          <text for="L1">Sinking and melting</text>
        </translation>
      </translations>
      <transliterations>
        <transliteration xml:lang="ja-Latn">
          <text for="L1"><span begin="00:01.000" end="00:01.400">shizu</span><span begin="00:01.400" end="00:01.800">mu</span> <span begin="00:01.800" end="00:02.200">you ni</span></text>
        </transliteration>
      </transliterations>
    </iTunesMetadata>
  </metadata></head>
  <body><div>
    <p begin="00:01.000" end="00:03.000" itunes:key="L1"><span begin="00:01.000" end="00:01.800">\u6c88\u3080</span> <span begin="00:01.800" end="00:02.600">\u3088\u3046\u306b</span></p>
  </div></body>
</tt>`

  const lines = parseTtmlLyrics(ttml)
  assert.equal(lines.length, 1)
  assert.equal(lines[0].text, '\u6c88\u3080 \u3088\u3046\u306b')
  assert.equal(lines[0].romanization, 'shizumu you ni')
  assert.deepEqual(lines[0].translations, [{ lang: 'en', text: 'Sinking and melting' }])
  assert.equal(lines[0].words?.length, 2)
  assert.equal(lines[0].words?.[0].text, '\u6c88\u3080 ')
})
