import assert from 'node:assert/strict'
import test from 'node:test'
import { LYRICS_POOL_SOURCES, type LyricsTrackQuery } from '../../../types/lyrics.ts'
import { LyricsSourcePool } from './pool.ts'
import { BetterLyricsTokenManager } from './betterLyricsToken.ts'
import { createBetterLyricsFetcher } from './betterLyricsFetcher.ts'
import { createBinimumFetcher } from './binimumFetcher.ts'
import { buildSyncedPayload } from './lrcText.ts'

function makeQuery(overrides: Partial<LyricsTrackQuery> = {}): LyricsTrackQuery {
  return {
    path: '/music/test.flac',
    title: 'Blinding Lights',
    artist: 'The Weeknd',
    album: 'After Hours',
    durationSeconds: 200,
    ...overrides
  }
}

test('LyricsSourcePool discovers all 16 source slots with honest per-provider statuses', async () => {
  const pool = new LyricsSourcePool({
    hitGraceMs: 25,
    timeouts: { unison: 30 },
    fetchers: [
      {
        id: 'better-lyrics',
        fetch: async () => ({
          kind: 'hit',
          entries: [{
            key: 'bLyrics-richsynced',
            lyrics: buildSyncedPayload('blyrics', 'blyrics', 'bLyrics-richsynced', [{
              timestampMs: 1_000,
              endTimestampMs: 5_000,
              text: 'Yeah I feel it',
              words: [
                { timestampMs: 1_000, durationMs: 800, text: 'Yeah ' },
                { timestampMs: 2_000, durationMs: 2_000, text: 'I feel it' }
              ]
            }])!
          }]
        })
      },
      {
        id: 'unison',
        fetch: async (_query, ctx) => await new Promise((resolve) => {
          ctx.signal.addEventListener('abort', () => resolve({ kind: 'timeout' }), { once: true })
        })
      },
      {
        id: 'binimum',
        fetch: async () => ({ kind: 'miss' })
      },
      {
        id: 'youtube-captions',
        fetch: async () => ({ kind: 'unsupported', message: 'Missing videoId' })
      },
      {
        id: 'lrclib',
        fetch: async () => ({
          kind: 'hit',
          entries: [{
            key: 'lrclib-synced',
            lyrics: buildSyncedPayload('lrclib', 'lrclib', 'lrclib-synced', [{
              timestampMs: 2_000,
              text: 'Blinding lights'
            }])!
          }]
        })
      },
      {
        id: 'youtube-lyrics',
        fetch: async () => ({ kind: 'error', message: 'Network unreachable' })
      }
    ]
  })

  const reports = await pool.discover(makeQuery())
  assert.equal(reports.length, LYRICS_POOL_SOURCES.length)
  assert.equal(reports.find((r) => r.source === 'bLyrics-richsynced')?.availability, 'available')
  assert.equal(reports.find((r) => r.source === 'unison-richsynced')?.availability, 'timed_out')
  assert.equal(reports.find((r) => r.source === 'binimum-richsynced')?.availability, 'not_available')
  assert.equal(reports.find((r) => r.source === 'yt-captions')?.availability, 'unsupported')
  assert.equal(reports.find((r) => r.source === 'lrclib-synced')?.availability, 'available')
  assert.equal(reports.find((r) => r.source === 'yt-lyrics')?.availability, 'error')
  assert.equal(reports.find((r) => r.source === 'yt-lyrics')?.message, 'Network unreachable')
})

test('LyricsSourcePool resolve prefers higher-priority rich source arriving within hitGraceMs', async () => {
  const pool = new LyricsSourcePool({
    hitGraceMs: 120,
    fetchers: [
      {
        id: 'better-lyrics',
        fetch: async () => {
          await new Promise((resolve) => setTimeout(resolve, 25))
          return {
            kind: 'hit',
            entries: [{
              key: 'bLyrics-richsynced',
              lyrics: buildSyncedPayload('blyrics', 'blyrics', 'bLyrics-richsynced', [{
                timestampMs: 1_000,
                text: 'Higher priority line',
                words: [{ timestampMs: 1_000, durationMs: 500, text: 'Higher' }]
              }])!
            }]
          }
        }
      },
      {
        id: 'lrclib',
        fetch: async () => ({
          kind: 'hit',
          entries: [{
            key: 'lrclib-synced',
            lyrics: buildSyncedPayload('lrclib', 'lrclib', 'lrclib-synced', [{
              timestampMs: 1_000,
              text: 'Fast fallback'
            }])!
          }]
        })
      }
    ]
  })

  const resolved = await pool.resolve(makeQuery())
  assert.equal(resolved.status, 'hit')
  if (resolved.status === 'hit') {
    assert.equal(resolved.key, 'bLyrics-richsynced')
    assert.equal(resolved.lyrics.source, 'blyrics')
  }
})

test('LyricsSourcePool marks duration-mismatched lyrics as not_available', async () => {
  const pool = new LyricsSourcePool({
    fetchers: [
      {
        id: 'lrclib',
        fetch: async () => ({
          kind: 'hit',
          entries: [{
            key: 'lrclib-synced',
            lyrics: buildSyncedPayload('lrclib', 'lrclib', 'lrclib-synced', [{
              timestampMs: 600_000,
              text: 'Way past a 30s track'
            }])!
          }]
        })
      }
    ]
  })

  const reports = await pool.discover(makeQuery({ durationSeconds: 30 }))
  const lrclibReport = reports.find((r) => r.source === 'lrclib-synced')
  assert.equal(lrclibReport?.availability, 'not_available')
  assert.match(lrclibReport?.message ?? '', /duration/i)

  const resolved = await pool.resolve(makeQuery({ durationSeconds: 30 }))
  assert.equal(resolved.status, 'not_found')
})

test('BetterLyricsFetcher skips /token on tokenless 200 responses and refreshes token lazily on 401', async () => {
  const seenUrls: string[] = []
  let requireAuth = false

  const tokens = new BetterLyricsTokenManager({
    fetch: async (url) => {
      seenUrls.push(String(url))
      if (!requireAuth) return new Response('', { status: 404 })
      return new Response(JSON.stringify({ token: 'secret-tok', expires_in: 60 }), { status: 200 })
    }
  })

  const ttmlBody = JSON.stringify({
    ttml: '<tt xmlns="http://www.w3.org/ns/ttml" xmlns:itunes="http://music.apple.com/lyric-ttml-internal"><body><div><p begin="00:01.000" end="00:03.000"><span begin="00:01.000" end="00:02.000">Hello</span></p></div></body></tt>'
  })

  const fetcher = createBetterLyricsFetcher({
    tokens,
    fetch: async (url, init) => {
      seenUrls.push(String(url))
      const headers = new Headers(init?.headers)
      if (requireAuth && headers.get('Authorization') !== 'Bearer secret-tok') {
        return new Response('unauthorized', { status: 401 })
      }
      return new Response(ttmlBody, { status: 200 })
    }
  })

  const controller = new AbortController()
  const first = await fetcher.fetch(makeQuery(), { signal: controller.signal, timeoutMs: 2_000, forceRefresh: false })
  assert.equal(first.kind, 'hit')
  assert.equal(seenUrls.some((u) => u.includes('/token')), false)

  seenUrls.length = 0
  requireAuth = true
  const second = await fetcher.fetch(makeQuery(), { signal: controller.signal, timeoutMs: 2_000, forceRefresh: false })
  assert.equal(second.kind, 'hit')
  assert.equal(seenUrls.filter((u) => u.includes('/token')).length, 1)
  assert.equal(seenUrls.filter((u) => u.includes('/getLyrics')).length, 2)
})

test('createBinimumFetcher forwards injected fetch implementation', async () => {
  let calledUrl = ''
  const fetcher = createBinimumFetcher({
    mirrors: ['https://example-binimum.test'],
    fetch: async (url) => {
      calledUrl = String(url)
      return new Response(JSON.stringify({
        type: 'Line',
        source: 'Apple',
        lyrics: [{ time: 1_200, duration: 2_000, text: 'Binimum line' }]
      }), { status: 200 })
    }
  })

  const res = await fetcher.fetch(makeQuery(), { signal: new AbortController().signal, timeoutMs: 2_000, forceRefresh: false })
  assert.equal(res.kind, 'hit')
  assert.ok(calledUrl.includes('example-binimum.test'))
})

test('default createBinimumFetcher queries Apple and QQ on live mirror and skips dead prjktla mirror', async () => {
  const seenUrls: string[] = []
  const fetcher = createBinimumFetcher({
    fetch: async (url) => {
      const s = String(url)
      seenUrls.push(s)
      if (s.includes('source=apple')) {
        return new Response(JSON.stringify({
          type: 'Word',
          metadata: { source: 'Apple' },
          lyrics: [{
            time: 1_000,
            duration: 1_500,
            text: 'Apple line',
            syllabus: [
              { time: 1_000, duration: 700, text: 'Apple ' },
              { time: 1_700, duration: 800, text: 'line' }
            ]
          }]
        }), { status: 200 })
      }
      if (s.includes('source=qq')) {
        return new Response(JSON.stringify({
          type: 'Word',
          metadata: { source: 'QQ Music' },
          lyrics: [{
            time: 1_000,
            duration: 1_500,
            text: 'QQ line',
            syllabus: [
              { time: 1_000, duration: 700, text: 'QQ ' },
              { time: 1_700, duration: 800, text: 'line' }
            ]
          }]
        }), { status: 200 })
      }
      return new Response('', { status: 404 })
    }
  })

  const res = await fetcher.fetch(makeQuery(), { signal: new AbortController().signal, timeoutMs: 3_000, forceRefresh: false })
  assert.equal(res.kind, 'hit')
  if (res.kind === 'hit') {
    assert.ok(res.entries.some((e) => e.key === 'binimum-richsynced'))
    assert.ok(res.entries.some((e) => e.key === 'portato-richsynced'))
  }
  assert.equal(seenUrls.some((u) => u.includes('prjktla.my.id')), false)
})

test('createLrclibFetcher preserves rich word-synced lyricsfile alongside line and plain entries', async () => {
  const { createLrclibFetcher } = await import('./lrclibFetcher.ts')
  const { parseLrclibLyricsFile } = await import('../lyricsLrclib.ts')
  const yaml = [
    'version: "1.0"',
    'lines:',
    '- text: "Hello world "',
    '  start_ms: 1000',
    '  end_ms: 2500',
    '  words:',
    '  - text: "Hello "',
    '    start_ms: 1000',
    '    end_ms: 1600',
    '  - text: "world "',
    '    start_ms: 1600',
    '    end_ms: 2500'
  ].join('\n')
  const parsed = parseLrclibLyricsFile(yaml)
  assert.equal(parsed.length, 1)
  assert.equal(parsed[0].words?.length, 2)
  assert.equal(parsed[0].words?.[1].durationMs, 900)

  const fetcher = createLrclibFetcher({
    lookup: async () => ({
      status: 'hit',
      lyrics: {
        source: 'lrclib',
        provider: 'lrclib',
        format: 'lrc',
        plainLyrics: 'Hello world',
        syncedLyrics: '[00:01.00] Hello world',
        syncedLines: parsed
      }
    })
  })
  const res = await fetcher.fetch(makeQuery(), { signal: new AbortController().signal, timeoutMs: 2_000, forceRefresh: false })
  assert.equal(res.kind, 'hit')
  if (res.kind === 'hit') {
    const rich = res.entries.find((e) => e.key === 'lrclib-richsynced')
    const line = res.entries.find((e) => e.key === 'lrclib-synced')
    const plain = res.entries.find((e) => e.key === 'lrclib-plain')
    assert.ok(rich?.lyrics.syncedLines[0].words?.length === 2)
    assert.equal(line?.lyrics.syncedLines[0].words, undefined)
    assert.ok(plain)
  }
})

test('resolvePoolVideoId matches valid YT Music tracks, caches hits, and rejects mismatches', async () => {
  const { clearYoutubeVideoIdCache, resolvePoolVideoId } = await import('./youtubeSearch.ts')
  clearYoutubeVideoIdCache()
  let calls = 0
  const fakeFetch = async () => {
    calls += 1
    return new Response(JSON.stringify({
      contents: {
        tabbedSearchResultsRenderer: {
          tabs: [{
            tabRenderer: {
              content: {
                sectionListRenderer: {
                  contents: [{
                    musicShelfRenderer: {
                      contents: [
                        {
                          musicResponsiveListItemRenderer: {
                            playlistItemData: { videoId: 'Wrong123456' },
                            flexColumns: [
                              { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'Blinding Lights' }] } } },
                              { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'Cover Band \u2022 1:50' }] } } }
                            ]
                          }
                        },
                        {
                          musicResponsiveListItemRenderer: {
                            playlistItemData: { videoId: 'J7p4bzqLvCw' },
                            flexColumns: [
                              { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'Blinding Lights' }] } } },
                              { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'The Weeknd \u2022 After Hours \u2022 3:22' }] } } }
                            ]
                          }
                        }
                      ]
                    }
                  }]
                }
              }
            }
          }]
        }
      }
    }), { status: 200 })
  }

  const first = await resolvePoolVideoId(makeQuery(), fakeFetch, new AbortController().signal)
  const second = await resolvePoolVideoId(makeQuery(), fakeFetch, new AbortController().signal)
  assert.equal(first, 'J7p4bzqLvCw')
  assert.equal(second, 'J7p4bzqLvCw')
  assert.equal(calls, 1)
  clearYoutubeVideoIdCache()
})

test('resolvePoolVideoId handles Song subtitle prefix and aborts concurrent waiters cleanly', async () => {
  const { clearYoutubeVideoIdCache, resolvePoolVideoId } = await import('./youtubeSearch.ts')
  clearYoutubeVideoIdCache()
  const prefixedFetch = async () => new Response(JSON.stringify({
    contents: {
      tabbedSearchResultsRenderer: {
        tabs: [{
          tabRenderer: {
            content: {
              sectionListRenderer: {
                contents: [{
                  musicShelfRenderer: {
                    contents: [{
                      musicResponsiveListItemRenderer: {
                        playlistItemData: { videoId: 'Prefixed123' },
                        flexColumns: [
                          { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'Blinding Lights' }] } } },
                          { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'Song \u2022 The Weeknd \u2022 3:20' }] } } }
                        ]
                      }
                    }]
                  }
                }]
              }
            }
          }
        }]
      }
    }
  }), { status: 200 })

  const matched = await resolvePoolVideoId(makeQuery({ title: 'Blinding Lights', artist: 'The Weeknd' }), prefixedFetch, new AbortController().signal)
  assert.equal(matched, 'Prefixed123')
  clearYoutubeVideoIdCache()

  let release!: () => void
  const slowFetch = async () => {
    await new Promise<void>((resolve) => { release = resolve })
    return new Response(JSON.stringify({}), { status: 200 })
  }
  const c1 = new AbortController()
  const c2 = new AbortController()
  const p1 = resolvePoolVideoId(makeQuery({ title: 'Slow Track', artist: 'Artist' }), slowFetch, c1.signal)
  const p2 = resolvePoolVideoId(makeQuery({ title: 'Slow Track', artist: 'Artist' }), slowFetch, c2.signal)
  c2.abort()
  const abortedResult = await Promise.race([
    p2,
    new Promise<'hung'>((resolve) => setTimeout(() => resolve('hung'), 100))
  ])
  assert.equal(abortedResult, null)
  c1.abort()
  release()
  await p1
  clearYoutubeVideoIdCache()
})

test('createBinimumFetcher reports transient HTTP 429/503 as error instead of cacheable miss', async () => {
  const { createBinimumFetcher } = await import('./binimumFetcher.ts')
  const fetcher = createBinimumFetcher({
    fetch: async () => ({
      ok: false,
      status: 503,
      json: async () => ({})
    })
  })
  const result = await fetcher.fetch(makeQuery(), {
    signal: new AbortController().signal,
    timeoutMs: 5_000,
    forceRefresh: false
  })
  assert.equal(result.kind, 'error')
})

test('createYoutubeCaptionsFetcher reports transient caption HTTP 429 as error instead of miss', async () => {
  const { createYoutubeCaptionsFetcher } = await import('./youtubeFetchers.ts')
  const fetcher = createYoutubeCaptionsFetcher({
    fetch: async (url) => {
      if (String(url).includes('youtubei/v1/player')) {
        return new Response(JSON.stringify({
          captions: {
            playerCaptionsTracklistRenderer: {
              captionTracks: [
                { baseUrl: 'https://www.youtube.com/api/timedtext?v=test', languageCode: 'en' }
              ]
            }
          }
        }), { status: 200 })
      }
      return new Response('rate limited', { status: 429 })
    }
  })
  const result = await fetcher.fetch(makeQuery({ videoId: 'J7p4bzqLvCw' }), {
    signal: new AbortController().signal,
    timeoutMs: 5_000,
    forceRefresh: false
  })
  assert.equal(result.kind, 'error')
})

test('LyricsSourcePool default tiered grace waits for rich-synced sources ahead of fast yt-lyrics and binimum', async () => {
  const richPool = new LyricsSourcePool({
    fetchers: [
      {
        id: 'youtube-lyrics',
        fetch: async () => ({
          kind: 'hit',
          entries: [{
            key: 'yt-lyrics',
            lyrics: {
              source: 'youtube',
              sourceKey: 'yt-lyrics',
              provider: 'youtube',
              format: 'plain',
              plainLyrics: 'Plain lyrics arriving first',
              syncedLyrics: null,
              syncedLines: []
            }
          }]
        })
      },
      {
        id: 'binimum',
        fetch: async () => {
          await new Promise((resolve) => setTimeout(resolve, 900))
          return {
            kind: 'hit',
            entries: [{
              key: 'binimum-richsynced',
              lyrics: buildSyncedPayload('binimum', 'binimum', 'binimum-richsynced', [{
                timestampMs: 1_000,
                text: 'Rich binimum line',
                words: [{ timestampMs: 1_000, durationMs: 400, text: 'Rich' }]
              }])!
            }]
          }
        }
      },
      {
        id: 'unison',
        fetch: async () => {
          await new Promise((resolve) => setTimeout(resolve, 1_150))
          return {
            kind: 'hit',
            entries: [{
              key: 'unison-richsynced',
              lyrics: buildSyncedPayload('unison', 'unison', 'unison-richsynced', [{
                timestampMs: 1_000,
                text: 'Rich unison line',
                words: [{ timestampMs: 1_000, durationMs: 400, text: 'Rich' }]
              }])!
            }]
          }
        }
      }
    ]
  })

  const resolved = await richPool.resolve(makeQuery())
  assert.equal(resolved.status, 'hit')
  if (resolved.status === 'hit') {
    assert.equal(resolved.key, 'unison-richsynced')
  }
})

test('resolvePoolVideoId does not cache HTTP 408 timeout as a miss', async () => {
  const { clearYoutubeVideoIdCache, resolvePoolVideoId } = await import('./youtubeSearch.ts')
  clearYoutubeVideoIdCache()
  let calls = 0
  const fakeFetch = async () => {
    calls += 1
    if (calls === 1) {
      return new Response('request timeout', { status: 408 })
    }
    return new Response(JSON.stringify({
      contents: {
        tabbedSearchResultsRenderer: {
          tabs: [{
            tabRenderer: {
              content: {
                sectionListRenderer: {
                  contents: [{
                    musicShelfRenderer: {
                      contents: [{
                        musicResponsiveListItemRenderer: {
                          playlistItemData: { videoId: 'abc123XYZ89' },
                          flexColumns: [
                            { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'Blinding Lights' }] } } },
                            { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'The Weeknd \u2022 3:20' }] } } }
                          ]
                        }
                      }]
                    }
                  }]
                }
              }
            }
          }]
        }
      }
    }), { status: 200 })
  }

  const query = makeQuery()
  const first = await resolvePoolVideoId(query, fakeFetch, new AbortController().signal)
  assert.equal(first, null)
  const second = await resolvePoolVideoId(query, fakeFetch, new AbortController().signal)
  assert.equal(second, 'abc123XYZ89')
  assert.equal(calls, 2)
  clearYoutubeVideoIdCache()
})
