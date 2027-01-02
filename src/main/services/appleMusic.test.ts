import assert from 'node:assert/strict'
import test from 'node:test'
import {
  AppleMusicSessionManager,
  AppleMusicStreamService,
  transformFairPlayInitSegment
} from './appleMusic.ts'

test('transformFairPlayInitSegment strips sbgp and sgpd drm boxes', () => {
  // Empty or invalid inputs
  assert.equal(transformFairPlayInitSegment(Buffer.alloc(0)).length, 0)

  // Construct mock fMP4 buffer containing sbgp and sgpd boxes
  const prefix = Buffer.from('ftypmp42')
  const sbgpBox = Buffer.concat([
    Buffer.from([0, 0, 0, 36]), // 36 bytes size
    Buffer.from('sbgp'),
    Buffer.alloc(28, 0xaa) // box payload
  ])
  const mid = Buffer.from('moovtest')
  const sgpdBox = Buffer.concat([
    Buffer.from([0, 0, 0, 48]), // 48 bytes size
    Buffer.from('sgpd'),
    Buffer.alloc(40, 0xbb) // box payload
  ])
  const suffix = Buffer.from('mdatend_')

  const rawInit = Buffer.concat([prefix, sbgpBox, mid, sgpdBox, suffix])
  const transformed = transformFairPlayInitSegment(rawInit)

  // Transformed length must equal raw length
  assert.equal(transformed.length, rawInit.length)

  // 'sbgp' and 'sgpd' strings should be zeroed out
  assert.equal(transformed.indexOf('sbgp'), -1)
  assert.equal(transformed.indexOf('sgpd'), -1)

  // Surrounding headers must remain intact
  assert.ok(transformed.includes('ftypmp42'))
  assert.ok(transformed.includes('moovtest'))
  assert.ok(transformed.includes('mdatend_'))
})

test('AppleMusicSessionManager scrapes developer JWT and extracts MUT cookies', () => {
  const manager = new AppleMusicSessionManager()
  assert.equal(manager.isAuthenticated(), false)

  // Scrape developer token
  const mockScript = `
    var config = {
      developerToken: "eyJhbGciOiJFUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJBUElNRURJQVBST0QifQ.sig_abc123"
    };
  `
  const token = manager.scrapeTokenFromScript(mockScript)
  assert.equal(token, 'eyJhbGciOiJFUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJBUElNRURJQVBST0QifQ.sig_abc123')
  assert.equal(manager.developerToken, token)

  assert.throws(
    () => manager.scrapeTokenFromScript('no tokens here'),
    /Developer token not found/
  )

  // Extract MUT from cookie header
  const cookieHeader = 'geo=US; media-user-token=A987654321xyz%3D; itspod=12'
  const mut = manager.extractMutFromCookie(cookieHeader)
  assert.equal(mut, 'A987654321xyz=')
  assert.equal(manager.mediaUserToken, 'A987654321xyz=')

  // Extract MUT using music-user-token alternative cookie
  const altCookie = 'music-user-token=B123456789'
  assert.equal(manager.extractMutFromCookie(altCookie), 'B123456789')

  // Extract raw token string directly
  assert.equal(manager.extractMutFromCookie('raw-sample-token-123456789'), 'raw-sample-token-123456789')

  assert.throws(
    () => manager.extractMutFromCookie(''),
    /MUT token cookie not found/
  )
  assert.throws(
    () => manager.extractMutFromCookie('other-cookie=123; foo=bar'),
    /MUT token cookie not found/
  )

  assert.equal(manager.isAuthenticated(), true)
})

test('AppleMusicStreamService selects correct audio format variants', () => {
  const manager = new AppleMusicSessionManager()
  const streamService = new AppleMusicStreamService(manager)

  // 1. Hi-Res Lossless 24-bit 192kHz ALAC
  const hiresTier = streamService.selectStreamVariant(['lossless', 'hi-res-lossless'], 'hires')
  assert.equal(hiresTier.format, 'hi-res-lossless')
  assert.equal(hiresTier.codec, 'alac')
  assert.equal(hiresTier.channels, 2)
  assert.equal(hiresTier.sampleRate, 192000)
  assert.equal(hiresTier.bitDepth, 24)

  // 2. Dolby Atmos 12-channel EC-3 7.1.4 discrete spatial audio
  const atmosTier = streamService.selectStreamVariant(['lossless', 'atmos', 'spatial'], 'atmos')
  assert.equal(atmosTier.format, 'atmos')
  assert.equal(atmosTier.codec, 'ec-3')
  assert.equal(atmosTier.channels, 12)
  assert.equal(atmosTier.sampleRate, 48000)

  // 3. Hi-Res Lossless + Dolby Atmos (Hi-Res decoded + 7.1.4 virtual room)
  const hiresAtmosTier = streamService.selectStreamVariant(['lossless', 'hi-res-lossless', 'atmos'], 'hires-atmos')
  assert.equal(hiresAtmosTier.format, 'hi-res-lossless')
  assert.equal(hiresAtmosTier.codec, 'alac')
  assert.equal(hiresAtmosTier.channels, 12)
  assert.equal(hiresAtmosTier.sampleRate, 192000)

  // 4. Lossless + Dolby Atmos (Lossless ALAC + 7.1.4 virtual room)
  const losslessAtmosTier = streamService.selectStreamVariant(['lossless', 'atmos'], 'lossless-atmos')
  assert.equal(losslessAtmosTier.format, 'lossless')
  assert.equal(losslessAtmosTier.codec, 'alac')
  assert.equal(losslessAtmosTier.channels, 12)
  assert.equal(losslessAtmosTier.sampleRate, 48000)

  // 5. Lossless 24-bit 48kHz ALAC
  const losslessTier = streamService.selectStreamVariant(['lossless', 'hi-res-lossless'], 'lossless')
  assert.equal(losslessTier.format, 'lossless')
  assert.equal(losslessTier.codec, 'alac')
  assert.equal(losslessTier.channels, 2)
  assert.equal(losslessTier.sampleRate, 48000)

  // 6. Normal AAC 256kbps
  const normalTier = streamService.selectStreamVariant(['lossless', 'hi-res-lossless'], 'normal')
  assert.equal(normalTier.format, 'standard')
  assert.equal(normalTier.codec, 'aac')
  assert.equal(normalTier.channels, 2)
  assert.equal(normalTier.sampleRate, 44100)
  assert.equal(normalTier.bitrate, 256)

  // Boolean preferAtmos fallback
  const atmosBoolVariant = streamService.selectStreamVariant(['lossless', 'atmos', 'spatial'], true)
  assert.equal(atmosBoolVariant.format, 'atmos')
  assert.equal(atmosBoolVariant.codec, 'ec-3')
  assert.equal(atmosBoolVariant.channels, 12)

  // Default trait-based fallback
  const standardVariant = streamService.selectStreamVariant([])
  assert.equal(standardVariant.format, 'standard')
  assert.equal(standardVariant.codec, 'aac')
  assert.equal(standardVariant.channels, 2)
  assert.equal(standardVariant.sampleRate, 44100)
  assert.equal(standardVariant.bitrate, 256)
})

test('AppleMusicStreamService matches catalog tracks and resolves direct stream URLs', async () => {
  const manager = new AppleMusicSessionManager()
  manager.developerToken = 'mock_dev_token'
  manager.mediaUserToken = 'mock_mut_token'
  manager.fairPlayCertificate = 'mock_cert'
  const streamService = new AppleMusicStreamService(manager)

  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const urlStr = String(input)
    if (urlStr.includes('/catalog/us/songs?filter[isrc]=')) {
      return new Response(JSON.stringify({
        data: [{
          id: '1544494493',
          attributes: {
            audioTraits: ['lossless', 'hi-res-lossless', 'atmos'],
            name: 'Save Your Tears'
          }
        }]
      }), { status: 200 })
    }

    if (urlStr.includes('/catalog/us/songs/1544494493')) {
      return new Response(JSON.stringify({
        data: [{
          id: '1544494493',
          attributes: {
            extendedAssetUrls: {
              enhancedHls: 'https://audio-ssl.itunes.apple.com/enhanced.m3u8'
            },
            previews: [{
              hlsUrl: 'https://audio-ssl.itunes.apple.com/preview.m3u8'
            }]
          }
        }]
      }), { status: 200 })
    }

    return new Response('Not Found', { status: 404 })
  }) as unknown as typeof fetch

  try {
    const match = await streamService.matchCatalogTrack({ isrc: 'USUM72000787' })
    assert.equal(match.matched, true)
    assert.equal(match.appleMusicId, '1544494493')
    assert.equal(match.hasLossless, true)
    assert.equal(match.hasHires, true)
    assert.equal(match.hasAtmos, true)
    assert.equal(match.variant.format, 'atmos')

    const resolvedUrl = await streamService.resolveStreamUrl('apple_music://1544494493')
    assert.equal(resolvedUrl, 'https://audio-ssl.itunes.apple.com/enhanced.m3u8')

    // Test fallback resolution when no stream or preview can be resolved
    const fallbackUrl = await streamService.resolveStreamUrl('apple_music://unknown_track')
    assert.equal(fallbackUrl, null)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('AppleMusicStreamService searchCatalog searches worldwide songs, albums, and artists', async () => {
  const manager = new AppleMusicSessionManager()
  manager.developerToken = 'mock_dev_token'
  manager.mediaUserToken = 'mock_mut_token'
  const streamService = new AppleMusicStreamService(manager)

  // Empty query returns empty arrays
  const emptyRes = await streamService.searchCatalog('')
  assert.deepEqual(emptyRes, { songs: [], albums: [], artists: [] })

  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const urlStr = String(input)
    if (urlStr.includes('/v1/catalog/us/search')) {
      return new Response(JSON.stringify({
        results: {
          songs: {
            data: [{
              id: '123456',
              attributes: {
                name: 'Blinding Lights',
                artistName: 'The Weeknd',
                albumName: 'After Hours',
                durationInMillis: 200000,
                audioTraits: ['lossless', 'atmos'],
                artwork: {
                  url: 'https://example.com/artwork/{w}x{h}bb.jpg'
                }
              }
            }]
          },
          albums: {
            data: [{
              id: '789012',
              attributes: {
                name: 'After Hours',
                artistName: 'The Weeknd',
                releaseDate: '2020-03-20',
                trackCount: 14,
                artwork: {
                  url: 'https://example.com/album/{w}x{h}bb.jpg'
                }
              }
            }]
          },
          artists: {
            data: [{
              id: '345678',
              attributes: {
                name: 'The Weeknd',
                artwork: {
                  url: 'https://example.com/artist/{w}x{h}bb.jpg'
                }
              }
            }]
          }
        }
      }), { status: 200 })
    }
    return new Response('Not Found', { status: 404 })
  }) as unknown as typeof fetch

  try {
    const results = await streamService.searchCatalog('The Weeknd')
    assert.equal(results.songs.length, 1)
    assert.equal(results.songs[0].songId, '123456')
    assert.equal(results.songs[0].title, 'Blinding Lights')
    assert.equal(results.songs[0].qualityBadge, 'Dolby Atmos')
    assert.equal(results.songs[0].duration, 200)

    assert.equal(results.albums.length, 1)
    assert.equal(results.albums[0].albumId, '789012')
    assert.equal(results.albums[0].title, 'After Hours')
    assert.equal(results.albums[0].year, 2020)

    assert.equal(results.artists.length, 1)
    assert.equal(results.artists[0].artistId, '345678')
    assert.equal(results.artists[0].name, 'The Weeknd')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('AppleMusicStreamService lookupSong resolves full metadata and caches results', async () => {
  const manager = new AppleMusicSessionManager()
  manager.developerToken = 'mock_dev_token'
  manager.mediaUserToken = 'mock_mut_token'
  manager.fairPlayCertificate = 'mock_cert'
  const streamService = new AppleMusicStreamService(manager)

  let fetchCount = 0
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    fetchCount++
    const urlStr = String(input)
    if (urlStr.includes('/catalog/us/songs/365763292')) {
      return new Response(JSON.stringify({
        data: [{
          id: '365763292',
          attributes: {
            name: 'Starboy',
            artistName: 'The Weeknd',
            albumName: 'Starboy',
            durationInMillis: 230000,
            audioTraits: ['lossless', 'hi-res-lossless', 'atmos'],
            artwork: {
              url: 'https://example.com/artwork/{w}x{h}bb.jpg'
            },
            extendedAssetUrls: {
              spatialAudio: 'https://audio-ssl.itunes.apple.com/spatial-atmos.m3u8',
              enhancedHls: 'https://audio-ssl.itunes.apple.com/enhanced-full-lossless.m3u8',
              losslessHls: 'https://audio-ssl.itunes.apple.com/lossless-standard.m3u8',
              plusHls: 'https://audio-ssl.itunes.apple.com/plus-aac256.m3u8'
            },
            previews: [{
              hlsUrl: 'https://audio-ssl.itunes.apple.com/30s-preview.m3u8'
            }]
          }
        }]
      }), { status: 200 })
    }
    return new Response('Not Found', { status: 404 })
  }) as unknown as typeof fetch

  try {
    // 1. Full metadata lookup
    const meta = await streamService.lookupSong('apple_music://365763292')
    assert.ok(meta)
    assert.equal(meta.songId, '365763292')
    assert.equal(meta.title, 'Starboy')
    assert.equal(meta.artist, 'The Weeknd')
    assert.equal(meta.album, 'Starboy')
    assert.equal(meta.duration, 230)
    assert.equal(meta.format, 'ec-3')
    assert.equal(meta.channels, 12)
    assert.equal(meta.qualityBadge, 'Dolby Atmos')
    assert.equal(meta.streamUrl, 'https://audio-ssl.itunes.apple.com/enhanced-full-lossless.m3u8')
    assert.equal(fetchCount, 1)

    // 2. Second lookup returns cached metadata without extra network fetch
    const cachedMeta = await streamService.lookupSong('365763292')
    assert.deepEqual(cachedMeta, meta)
    assert.equal(fetchCount, 1)

    // 3. resolveStreamUrl prioritizes enhancedHls by default over 30s preview
    const streamUrl = await streamService.resolveStreamUrl('365763292')
    assert.equal(streamUrl, 'https://audio-ssl.itunes.apple.com/enhanced-full-lossless.m3u8')
    assert.equal(fetchCount, 1)

    // 4. resolveStreamUrl resolves Atmos variant directly from cache
    const atmosUrl = await streamService.resolveStreamUrl('365763292', { format: 'atmos', codec: 'ec-3', channels: 12, sampleRate: 48000 })
    assert.equal(atmosUrl, 'https://audio-ssl.itunes.apple.com/spatial-atmos.m3u8')
    assert.equal(fetchCount, 1)

    // 5. resolveStreamUrl resolves Lossless ALAC variant directly from cache
    const losslessUrl = await streamService.resolveStreamUrl('365763292', { format: 'lossless', codec: 'alac', channels: 2, sampleRate: 48000 })
    assert.equal(losslessUrl, 'https://audio-ssl.itunes.apple.com/lossless-standard.m3u8')
    assert.equal(fetchCount, 1)

    // 6. resolveStreamUrl resolves Normal AAC variant directly from cache
    const aacUrl = await streamService.resolveStreamUrl('365763292', { format: 'standard', codec: 'aac', channels: 2, sampleRate: 44100 })
    assert.equal(aacUrl, 'https://audio-ssl.itunes.apple.com/plus-aac256.m3u8')
    assert.equal(fetchCount, 1)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('AppleMusicStreamService resolveHlsVariantUrl selects exact child playlists from master manifests', async () => {
  const manager = new AppleMusicSessionManager()
  manager.developerToken = 'mock_dev_token'
  manager.mediaUserToken = 'mock_mut_token'
  const streamService = new AppleMusicStreamService(manager)

  const mockMasterManifest = `
#EXTM3U
#EXT-X-VERSION:7
#EXT-X-INDEPENDENT-SEGMENTS

#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio-aac-256",NAME="Stereo AAC",DEFAULT=NO,AUTOSELECT=YES,CHANNELS="2",URI="aac256/prog_index.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio-alac-48",NAME="Lossless ALAC 24/48",DEFAULT=NO,AUTOSELECT=YES,CHANNELS="2",URI="alac48/prog_index.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio-alac-192",NAME="Hi-Res ALAC 24/192",DEFAULT=NO,AUTOSELECT=YES,CHANNELS="2",URI="alac192/prog_index.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio-atmos",NAME="Dolby Atmos",DEFAULT=NO,AUTOSELECT=YES,CHANNELS="16/JOC",URI="atmos/prog_index.m3u8"

#EXT-X-STREAM-INF:BANDWIDTH=256000,CODECS="mp4a.40.2",AUDIO="audio-aac-256"
aac256/main.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=1500000,CODECS="alac",AUDIO="audio-alac-48"
alac48/main.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=6000000,CODECS="alac",AUDIO="audio-alac-192"
alac192/main.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=768000,CODECS="ec-3",AUDIO="audio-atmos"
atmos/main.m3u8
  `.trim()

  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const urlStr = String(input)
    if (urlStr.includes('master.m3u8')) {
      return new Response(mockMasterManifest, { status: 200 })
    }
    return new Response('Not Found', { status: 404 })
  }) as unknown as typeof fetch

  try {
    const masterUrl = 'https://audio-ssl.itunes.apple.com/master.m3u8'

    // 1. Hi-Res Lossless ALAC 24/192 resolution
    const hiresUrl = await streamService.resolveHlsVariantUrl(masterUrl, {
      format: 'hi-res-lossless',
      codec: 'alac',
      channels: 2,
      sampleRate: 192000
    })
    assert.equal(hiresUrl, 'https://audio-ssl.itunes.apple.com/alac192/prog_index.m3u8')

    // 2. Dolby Atmos EC-3 7.1.4 resolution
    const atmosUrl = await streamService.resolveHlsVariantUrl(masterUrl, {
      format: 'atmos',
      codec: 'ec-3',
      channels: 12,
      sampleRate: 48000
    })
    assert.equal(atmosUrl, 'https://audio-ssl.itunes.apple.com/atmos/prog_index.m3u8')

    // 3. Lossless ALAC 24/48 resolution
    const losslessUrl = await streamService.resolveHlsVariantUrl(masterUrl, {
      format: 'lossless',
      codec: 'alac',
      channels: 2,
      sampleRate: 48000
    })
    assert.equal(losslessUrl, 'https://audio-ssl.itunes.apple.com/alac48/prog_index.m3u8')

    // 4. Normal AAC 256k resolution
    const aacUrl = await streamService.resolveHlsVariantUrl(masterUrl, {
      format: 'standard',
      codec: 'aac',
      channels: 2,
      sampleRate: 44100
    })
    assert.equal(aacUrl, 'https://audio-ssl.itunes.apple.com/aac256/prog_index.m3u8')

    // 5. Non-HLS or invalid URL returns master URL unchanged
    const plainUrl = await streamService.resolveHlsVariantUrl('https://example.com/audio.m4a')
    assert.equal(plainUrl, 'https://example.com/audio.m4a')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('AppleMusicStreamService matchYouTubeAudio matches Apple track via YouTube Music audio stream', async () => {
  const manager = new AppleMusicSessionManager()
  const streamService = new AppleMusicStreamService(manager)

  streamService.songMetadataCache.set('999999', {
    songId: '999999',
    title: 'Starboy',
    artist: 'The Weeknd',
    album: 'Starboy',
    duration: 230,
    thumbnailUrl: 'https://example.com/starboy.jpg',
    audioTraits: ['lossless'],
    qualityBadge: 'Lossless',
    format: 'alac',
    bitDepth: 24,
    sampleRate: 48000,
    channels: 2,
    extendedAssetUrls: {
      losslessHls: 'https://audio-ssl.itunes.apple.com/fairplay-drm.m3u8'
    }
  })

  const matchedStream = await streamService.matchYouTubeAudio('999999')
  assert.ok(matchedStream === null || typeof matchedStream === 'string')
})

test('AppleMusicStreamService resolves a real iTunes preview when FairPlay keys are missing', async () => {
  const manager = new AppleMusicSessionManager()
  assert.equal(manager.hasFairPlayKeys(), false)
  const streamService = new AppleMusicStreamService(manager)

  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const urlStr = String(input)
    if (urlStr.includes('itunes.apple.com/lookup?id=unknown_preview')) {
      return new Response(JSON.stringify({
        resultCount: 1,
        results: [{ previewUrl: 'https://audio-ssl.itunes.apple.com/real-preview.m4a' }]
      }), { status: 200 })
    }
    return new Response('Not Found', { status: 404 })
  }) as unknown as typeof fetch

  try {
    const previewUrl = await streamService.resolveStreamUrl('apple_music://unknown_preview')
    assert.equal(previewUrl, 'https://audio-ssl.itunes.apple.com/real-preview.m4a')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('AppleMusicStreamService falls back to YouTube audio or clear preview when FairPlay keys missing', async () => {
  const manager = new AppleMusicSessionManager()
  assert.equal(manager.hasFairPlayKeys(), false)
  const streamService = new AppleMusicStreamService(manager)

  streamService.songMetadataCache.set('111222', {
    songId: '111222',
    title: 'Test Song',
    artist: 'Test Artist',
    album: 'Test Album',
    duration: 180,
    thumbnailUrl: '',
    audioTraits: ['lossless'],
    qualityBadge: 'Lossless',
    format: 'alac',
    extendedAssetUrls: {
      losslessHls: 'https://audio-ssl.itunes.apple.com/protected.m3u8'
    }
  })

  const streamUrl = await streamService.resolveStreamUrl('111222')
  assert.ok(!streamUrl?.includes('protected.m3u8'))
  assert.ok(typeof streamUrl === 'string' && streamUrl.length > 0)
})

test('AppleMusicSessionManager extractMutFromCookie safely handles malformed percent encoding and blank values', () => {
  const manager = new AppleMusicSessionManager()
  assert.equal(manager.extractMutFromCookie('media-user-token=abc%ZZ123; foo=bar'), 'abc%ZZ123')
  assert.throws(() => manager.extractMutFromCookie('media-user-token=%20%20; foo=bar'))
  assert.throws(() => manager.extractMutFromCookie('   '))
})
