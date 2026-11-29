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
