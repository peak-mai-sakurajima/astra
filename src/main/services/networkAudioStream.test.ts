import assert from 'node:assert/strict'
import test from 'node:test'
import {
  fetchNetworkAudioResponse,
  isHttpUrl
} from './networkAudioStream.ts'

test('isHttpUrl identifies valid http and https urls', () => {
  assert.equal(isHttpUrl('http://example.com/song.mp3'), true)
  assert.equal(isHttpUrl('https://example.com/stream'), true)
  assert.equal(isHttpUrl('  https://example.com/spaced  '), true)
  assert.equal(isHttpUrl('network://https://example.com/stream.flac'), true)
  assert.equal(isHttpUrl('network://http://example.com/stream.flac'), true)
  assert.equal(isHttpUrl('file:///C:/music/song.flac'), false)
  assert.equal(isHttpUrl('apple_music://123456789'), false)
  assert.equal(isHttpUrl('youtube_music://dQw4w9WgXcQ'), false)
  assert.equal(isHttpUrl(''), false)
  assert.equal(isHttpUrl(null), false)
  assert.equal(isHttpUrl(undefined), false)
})

test('fetchNetworkAudioResponse rejects invalid stream URLs', async () => {
  await assert.rejects(
    () => fetchNetworkAudioResponse(''),
    /Invalid network stream URL/
  )
  await assert.rejects(
    () => fetchNetworkAudioResponse('not-a-valid-url'),
    /Invalid URL/
  )
})

test('fetchNetworkAudioResponse passes range headers and handles 206 partial content', async () => {
  const originalFetch = globalThis.fetch
  let capturedUrl = ''
  let capturedHeaders: Record<string, string> = {}

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    capturedUrl = String(input)
    capturedHeaders = (init?.headers as Record<string, string>) || {}
    return new Response(new Uint8Array([1, 2, 3, 4]), {
      status: 206,
      headers: {
        'content-length': '4',
        'content-type': 'audio/flac',
        'accept-ranges': 'bytes'
      }
    })
  }) as unknown as typeof fetch

  try {
    const result = await fetchNetworkAudioResponse('https://stream.example.com/live.flac', {
      rangeStart: 1024,
      rangeEnd: 2047,
      headers: { 'X-Custom-Auth': 'token123' }
    })

    assert.equal(capturedUrl, 'https://stream.example.com/live.flac')
    assert.equal(capturedHeaders.Range, 'bytes=1024-2047')
    assert.equal(capturedHeaders['X-Custom-Auth'], 'token123')
    assert.equal(result.status, 206)
    assert.equal(result.contentLength, 4)
    assert.equal(result.acceptRanges, true)
    assert.equal(result.mimeType, 'audio/flac')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('fetchNetworkAudioResponse throws on upstream HTTP errors', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () => {
    return new Response('Not Found', {
      status: 404,
      statusText: 'Not Found'
    })
  }) as unknown as typeof fetch

  try {
    await assert.rejects(
      () => fetchNetworkAudioResponse('https://stream.example.com/missing.mp3'),
      /Network audio stream request failed with HTTP 404/
    )
  } finally {
    globalThis.fetch = originalFetch
  }
})
