import assert from 'node:assert/strict'
import test from 'node:test'
import {
  YouTubeMusicService,
  extractCleanVideoId
} from './youtubeMusic.ts'

test('extractCleanVideoId extracts 11-char IDs from various formats and protocols', () => {
  const expectedId = 'dQw4w9WgXcQ'

  assert.equal(extractCleanVideoId('dQw4w9WgXcQ'), expectedId)
  assert.equal(extractCleanVideoId('youtube_music://dQw4w9WgXcQ'), expectedId)
  assert.equal(extractCleanVideoId('youtube_music:///dQw4w9WgXcQ'), expectedId)
  assert.equal(extractCleanVideoId('ytm-dQw4w9WgXcQ'), expectedId)
  assert.equal(extractCleanVideoId('https://music.youtube.com/watch?v=dQw4w9WgXcQ'), expectedId)
  assert.equal(extractCleanVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ&feature=share'), expectedId)
  assert.equal(extractCleanVideoId('https://youtu.be/dQw4w9WgXcQ'), expectedId)

  assert.equal(extractCleanVideoId(''), null)
  assert.equal(extractCleanVideoId(null as unknown as string), null)
  assert.equal(extractCleanVideoId(undefined as unknown as string), null)
})

test('YouTubeMusicService authentication and SAPISIDHASH generation', () => {
  const service = new YouTubeMusicService()
  assert.equal(service.connected, false)

  // Direct SAPISID authentication
  service.authenticateWithSessionCookie('mock_sapisid_value_123')
  assert.equal(service.connected, true)
  assert.equal(service.sapisid, 'mock_sapisid_value_123')

  // SAPISIDHASH format validation
  const hashStr = service.generateSapisidHash('mock_sapisid_value_123', 'https://music.youtube.com')
  assert.match(hashStr, /^SAPISIDHASH \d+_[0-9a-f]{40}$/)

  // Headers validation
  const headers = service.getAuthHeaders()
  assert.equal(headers['x-youtube-client-name'], '67')
  assert.ok(headers.Authorization.startsWith('SAPISIDHASH '))
  assert.ok(headers.Cookie.includes('SAPISID=mock_sapisid_value_123'))

  // Cookie string authentication with __Secure-3PAPISID
  const cookieService = new YouTubeMusicService()
  cookieService.authenticateWithFullCookie('SID=abc; __Secure-3PAPISID=cookie_sapisid_789; HSID=def')
  assert.equal(cookieService.connected, true)
  assert.equal(cookieService.sapisid, 'cookie_sapisid_789')

  // OAuth bearer authentication
  const oauthService = new YouTubeMusicService()
  oauthService.authenticateWithOAuth('ya29.sample_oauth_bearer_token')
  assert.equal(oauthService.connected, true)
  assert.equal(oauthService.oauthToken, 'ya29.sample_oauth_bearer_token')
  const oauthHeaders = oauthService.getAuthHeaders()
  assert.equal(oauthHeaders.Authorization, 'Bearer ya29.sample_oauth_bearer_token')
})

test('YouTubeMusicService playback scrobbler enforces 30s threshold and pings stats beacon', async () => {
  const service = new YouTubeMusicService()
  service.authenticateWithSessionCookie('test_sapisid_beacon')

  const originalFetch = globalThis.fetch
  let beaconUrlCalled = ''
  let beaconPayload: any = null

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    beaconUrlCalled = String(input)
    if (init?.body && typeof init.body === 'string') {
      try {
        beaconPayload = JSON.parse(init.body)
      } catch {}
    }
    return new Response(null, { status: 204 })
  }) as unknown as typeof fetch

  try {
    // Under 30 seconds: should NOT scrobble
    const resultShort = await service.recordPlaybackStats('dQw4w9WgXcQ', 29.5, 212.0)
    assert.equal(resultShort, false)
    assert.equal(beaconUrlCalled, '')

    // At or over 30 seconds: should scrobble
    const resultSuccess = await service.recordPlaybackStats('youtube_music://dQw4w9WgXcQ', 30.2, 212.0)
    assert.equal(resultSuccess, true)
    assert.ok(beaconUrlCalled.includes('https://music.youtube.com/youtubei/v1/playback/stats'))
    assert.ok(beaconUrlCalled.includes('docid=dQw4w9WgXcQ'))
    assert.ok(beaconUrlCalled.includes('cmt=30.2'))
    assert.ok(beaconUrlCalled.includes('len=212.0'))
    assert.equal(beaconPayload?.context?.client?.clientName, 'WEB_REMIX')
    assert.equal(beaconPayload?.playbackContext?.contentPlaybackContext?.currentUrl, '/watch?v=dQw4w9WgXcQ')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('YouTubeMusicService clearCachedStream evicts cached stream URL', () => {
  const service = new YouTubeMusicService()
  const testId = 'dQw4w9WgXcQ'
  ;(service as any).streamCache.set(testId, {
    url: 'https://rr1---sn-abc.googlevideo.com/videoplayback?id=123',
    expiresAt: Date.now() + 60000
  })
  assert.equal((service as any).streamCache.has(testId), true)

  service.clearCachedStream(`youtube_music://${testId}`)
  assert.equal((service as any).streamCache.has(testId), false)
})

test('YouTubeMusicService getRadioTracks parses next endpoint queue tracks', async () => {
  const service = new YouTubeMusicService()
  service.authenticateWithSessionCookie('test_sapisid_radio')
  const seedId = 'dQw4w9WgXcQ'

  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const urlStr = String(input)
    if (urlStr.includes('/youtubei/v1/next')) {
      const mockItems = [
        {
          playlistPanelVideoRenderer: {
            videoId: seedId, // Should be skipped (matches seed)
            title: { runs: [{ text: 'Seed Song' }] }
          }
        }
      ]
      for (let i = 1; i <= 5; i++) {
        const recId = `recVid0000${i}` // Exactly 11 characters
        mockItems.push({
          playlistPanelVideoRenderer: {
            videoId: recId,
            title: { runs: [{ text: `Recommended Track ${i}` }] },
            shortBylineText: {
              runs: [
                { text: `Artist ${i}` },
                { text: ' • ' },
                { text: `Album ${i}` }
              ]
            },
            lengthText: { runs: [{ text: '3:45' }] },
            thumbnail: {
              thumbnails: [
                { url: `https://example.com/thumb${i}.jpg` }
              ]
            }
          }
        } as any)
      }

      return new Response(JSON.stringify({
        contents: {
          singleColumnMusicWatchNextResultsRenderer: {
            tabbedRenderer: {
              watchNextTabbedResultsRenderer: {
                tabs: [{
                  tabRenderer: {
                    content: {
                      musicQueueRenderer: {
                        content: {
                          playlistPanelRenderer: {
                            contents: mockItems
                          }
                        }
                      }
                    }
                  }
                }]
              }
            }
          }
        }
      }), { status: 200 })
    }
    return new Response('Not Found', { status: 404 })
  }) as unknown as typeof fetch

  try {
    const tracks = await service.getRadioTracks(seedId)
    assert.equal(tracks.length, 5)
    assert.equal(tracks[0].videoId, 'recVid00001')
    assert.equal(tracks[0].title, 'Recommended Track 1')
    assert.equal(tracks[0].artist, 'Artist 1')
    assert.equal(tracks[0].album, 'Album 1')
    assert.equal(tracks[0].duration, 225) // 3 * 60 + 45
    assert.equal(tracks[0].qualityBadge, 'Opus 256kbps')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('YouTubeMusicService searchCatalog parses songs, albums, and artists', async () => {
  const service = new YouTubeMusicService()
  ;(service as any).ytmusicInstance = {
    searchSongs: async (_q: string) => [
      {
        videoId: 'song1234567',
        name: 'Echoes',
        artist: { name: 'Pink Floyd' },
        album: { name: 'Meddle' },
        duration: 1414,
        thumbnails: [{ url: 'https://example.com/song.jpg' }]
      }
    ],
    searchAlbums: async (_q: string) => [
      {
        albumId: 'album123456',
        name: 'The Dark Side of the Moon',
        artist: { name: 'Pink Floyd' },
        year: 1973,
        thumbnails: [{ url: 'https://example.com/album.jpg' }]
      }
    ],
    searchArtists: async (_q: string) => [
      {
        artistId: 'artist12345',
        name: 'Pink Floyd',
        thumbnails: [{ url: 'https://example.com/artist.jpg' }]
      }
    ]
  }

  const result = await service.searchCatalog('Pink Floyd')
  assert.equal(result.songs.length, 1)
  assert.equal(result.songs[0].videoId, 'song1234567')
  assert.equal(result.songs[0].title, 'Echoes')
  assert.equal(result.songs[0].artist, 'Pink Floyd')
  assert.equal(result.songs[0].album, 'Meddle')
  assert.equal(result.songs[0].qualityBadge, 'Opus 256kbps')

  assert.equal(result.albums.length, 1)
  assert.equal(result.albums[0].albumId, 'album123456')
  assert.equal(result.albums[0].title, 'The Dark Side of the Moon')
  assert.equal(result.albums[0].year, 1973)

  assert.equal(result.artists.length, 1)
  assert.equal(result.artists[0].artistId, 'artist12345')
  assert.equal(result.artists[0].name, 'Pink Floyd')
})

test('YouTubeMusicService getHomeFeed parses dynamic chips and recommendation shelves', async () => {
  const service = new YouTubeMusicService()
  service.authenticateWithSessionCookie('test_sapisid_feed')

  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const bodyObj = init?.body && typeof init.body === 'string' ? JSON.parse(init.body) : {}
    const isChipQuery = !bodyObj.params

    if (isChipQuery) {
      return new Response(JSON.stringify({
        contents: {
          singleColumnBrowseResultsRenderer: {
            tabs: [{
              tabRenderer: {
                content: {
                  sectionListRenderer: {
                    header: {
                      chipCloudRenderer: {
                        chips: [
                          { chipCloudChipRenderer: { text: { runs: [{ text: 'Energise' }] }, navigationEndpoint: { browseEndpoint: { params: 'chip_energise_token' } } } },
                          { chipCloudChipRenderer: { text: { runs: [{ text: 'Workout' }] }, navigationEndpoint: { browseEndpoint: { params: 'chip_workout_token' } } } }
                        ]
                      }
                    },
                    contents: [
                      {
                        musicCarouselShelfRenderer: {
                          header: {
                            musicCarouselShelfBasicHeaderRenderer: {
                              title: { runs: [{ text: 'Quick Picks' }] },
                              strapline: { runs: [{ text: 'Listen again' }] }
                            }
                          },
                          contents: [
                            {
                              musicResponsiveListItemRenderer: {
                                playlistItemData: { videoId: 'quick123456' },
                                flexColumns: [
                                  { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'Time' }] } } },
                                  { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'Pink Floyd' }, { text: ' - ' }, { text: 'Dark Side' }] } } }
                                ],
                                thumbnail: { musicThumbnailRenderer: { thumbnail: { thumbnails: [{ url: 'https://example.com/time.jpg' }] } } }
                              }
                            }
                          ]
                        }
                      }
                    ]
                  }
                }
              }
            }]
          }
        }
      }), { status: 200 })
    }

    return new Response(JSON.stringify({
      contents: {
        singleColumnBrowseResultsRenderer: {
          tabs: [{
            tabRenderer: {
              content: {
                sectionListRenderer: {
                  contents: [
                    {
                      musicCarouselShelfRenderer: {
                        header: {
                          musicCarouselShelfBasicHeaderRenderer: {
                            title: { runs: [{ text: 'Workout Mixes' }] }
                          }
                        },
                        contents: [
                          {
                            musicResponsiveListItemRenderer: {
                              playlistItemData: { videoId: 'work1234567' },
                              flexColumns: [
                                { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'Run Fast' }] } } },
                                { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'Various Artists' }] } } }
                              ]
                            }
                          }
                        ]
                      }
                    }
                  ]
                }
              }
            }
          }]
        }
      }
    }), { status: 200 })
  }) as unknown as typeof fetch

  try {
    const feed = await service.getHomeFeed('Workout')
    assert.ok(feed.categories.includes('Energise'))
    assert.ok(feed.categories.includes('Workout'))
    assert.equal(feed.shelves.length, 1)
    assert.equal(feed.shelves[0].title, 'Workout Mixes')
    assert.equal(feed.shelves[0].items[0].videoId, 'work1234567')
    assert.equal(feed.shelves[0].items[0].title, 'Run Fast')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('YouTubeMusicService getHomeFeed uses baseData directly when mood is All and avoids redundant fetch', async () => {
  const service = new YouTubeMusicService()
  service.authenticateWithSessionCookie('test_sapisid_feed_all')

  let fetchCount = 0
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (_input: RequestInfo | URL) => {
    fetchCount++
    return new Response(JSON.stringify({
      contents: {
        singleColumnBrowseResultsRenderer: {
          tabs: [{
            tabRenderer: {
              content: {
                sectionListRenderer: {
                  contents: [
                    {
                      musicShelfRenderer: {
                        title: { runs: [{ text: 'Listen Again' }] },
                        contents: [
                          {
                            musicTwoRowItemRenderer: {
                              navigationEndpoint: { watchEndpoint: { videoId: 'listen12345' } },
                              title: { runs: [{ text: 'Shine On You Crazy Diamond' }] },
                              subtitle: { runs: [{ text: 'Pink Floyd' }, { text: ' • ' }, { text: 'Wish You Were Here' }] },
                              thumbnailRenderer: {
                                musicThumbnailRenderer: {
                                  thumbnail: {
                                    thumbnails: [{ url: '//example.com/shine.jpg' }]
                                  }
                                }
                              }
                            }
                          }
                        ]
                      }
                    }
                  ]
                }
              }
            }
          }]
        }
      }
    }), { status: 200 })
  }) as unknown as typeof fetch

  try {
    const feed = await service.getHomeFeed('All')
    assert.equal(fetchCount, 1, 'Should make exactly 1 fetch call when mood is All')
    assert.equal(feed.shelves.length, 1)
    assert.equal(feed.shelves[0].title, 'Listen Again')
    assert.equal(feed.shelves[0].items[0].videoId, 'listen12345')
    assert.equal(feed.shelves[0].items[0].artist, 'Pink Floyd')
    assert.equal(feed.shelves[0].items[0].album, 'Wish You Were Here')
    assert.equal(feed.shelves[0].items[0].thumbnailUrl, 'https://example.com/shine.jpg')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('YouTubeMusicService getHomeFeed falls back to search when InnerTube returns empty', async () => {
  const service = new YouTubeMusicService()
  service.authenticateWithSessionCookie('test_sapisid_fallback')

  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () => {
    return new Response(JSON.stringify({ contents: {} }), { status: 200 })
  }) as unknown as typeof fetch

  ;(service as any).ytmusicInstance = {
    searchSongs: async (_q: string) => [
      {
        videoId: 'fallbackVid1',
        name: 'Comfortably Numb',
        artist: { name: 'Pink Floyd' },
        album: { name: 'The Wall' },
        thumbnails: [{ url: 'https://example.com/numb.jpg' }]
      }
    ]
  }

  try {
    const feed = await service.getHomeFeed('Relax')
    assert.equal(feed.shelves.length, 1)
    assert.equal(feed.shelves[0].title, 'Relax Mix')
    assert.equal(feed.shelves[0].items[0].videoId, 'fallbackVid1')
    assert.equal(feed.shelves[0].items[0].title, 'Comfortably Numb')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('YouTubeMusicService getRadioTracks handles non-zero queue tab and multi-hour durations', async () => {
  const service = new YouTubeMusicService()
  service.authenticateWithSessionCookie('test_sapisid_radio_tab')
  const seedId = 'seedTrack01'

  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () => {
    return new Response(JSON.stringify({
      contents: {
        singleColumnMusicWatchNextResultsRenderer: {
          tabbedRenderer: {
            watchNextTabbedResultsRenderer: {
              tabs: [
                { tabRenderer: { title: 'Lyrics', content: {} } },
                {
                  tabRenderer: {
                    title: 'Up Next',
                    content: {
                      musicQueueRenderer: {
                        content: {
                          playlistPanelRenderer: {
                            contents: [
                              {
                                playlistPanelVideoRenderer: {
                                  videoId: seedId, // seed, should be skipped
                                  title: { simpleText: 'Seed' }
                                }
                              },
                              {
                                playlistPanelVideoRenderer: {
                                  videoId: 'longVideo01',
                                  title: { runs: [{ text: 'Live Concert Symphony' }] },
                                  shortBylineText: { runs: [{ text: 'Orchestra' }] },
                                  lengthText: { simpleText: '1:24:35' },
                                  thumbnail: { thumbnails: [{ url: '//example.com/symphony.jpg' }] }
                                }
                              },
                              {
                                playlistPanelVideoWrapperRenderer: {
                                  primaryRenderer: {
                                    navigationEndpoint: { watchEndpoint: { videoId: 'wrapVideo02' } },
                                    title: { runs: [{ text: 'Wrapped Track' }] },
                                    shortBylineText: { runs: [{ text: 'Artist B' }, { text: ' • ' }, { text: 'Album B' }] },
                                    lengthText: { runs: [{ text: '4:20' }] },
                                    thumbnail: { thumbnails: [{ url: 'https://example.com/b.jpg' }] }
                                  }
                                }
                              }
                            ]
                          }
                        }
                      }
                    }
                  }
                }
              ]
            }
          }
        }
      }
    }), { status: 200 })
  }) as unknown as typeof fetch

  ;(service as any).ytmusicInstance = {
    searchSongs: async () => [
      {
        videoId: 'extraVid001',
        name: 'Extra 1',
        artist: { name: 'Extra Artist' },
        album: { name: 'Extra Album' },
        duration: 200,
        thumbnails: [{ url: 'https://example.com/extra.jpg' }]
      },
      {
        videoId: 'extraVid002',
        name: 'Extra 2',
        artist: { name: 'Extra Artist' },
        album: { name: 'Extra Album' },
        duration: 210,
        thumbnails: [{ url: 'https://example.com/extra2.jpg' }]
      },
      {
        videoId: 'extraVid003',
        name: 'Extra 3',
        artist: { name: 'Extra Artist' },
        album: { name: 'Extra Album' },
        duration: 220,
        thumbnails: [{ url: 'https://example.com/extra3.jpg' }]
      }
    ]
  }

  try {
    const tracks = await service.getRadioTracks(seedId)
    assert.ok(tracks.length >= 5, 'Should have filled up to at least 5 tracks using search fallback')
    assert.equal(tracks[0].videoId, 'longVideo01')
    assert.equal(tracks[0].duration, 1 * 3600 + 24 * 60 + 35) // 5075s
    assert.equal(tracks[0].thumbnailUrl, 'https://example.com/symphony.jpg')
    assert.equal(tracks[1].videoId, 'wrapVideo02')
    assert.equal(tracks[1].duration, 4 * 60 + 20) // 260s
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('YouTubeMusicService recordPlaybackStats boundary and param verification', async () => {
  const service = new YouTubeMusicService()
  service.authenticateWithSessionCookie('mock_sapisid_stats')

  let calledUrl = ''
  let calledHeaders: any = null
  let calledPayload: any = null

  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calledUrl = String(input)
    calledHeaders = init?.headers
    if (init?.body && typeof init.body === 'string') {
      try {
        calledPayload = JSON.parse(init.body)
      } catch {}
    }
    return new Response(null, { status: 204 })
  }) as unknown as typeof fetch

  try {
    // 1. Invalid or NaN current time
    assert.equal(await service.recordPlaybackStats('dQw4w9WgXcQ', NaN, 200), false)
    assert.equal(await service.recordPlaybackStats('dQw4w9WgXcQ', -5, 200), false)
    assert.equal(await service.recordPlaybackStats('', 35, 200), false)

    // 2. Exactly 29.9s (under threshold)
    assert.equal(await service.recordPlaybackStats('dQw4w9WgXcQ', 29.9, 200), false)

    // 3. Exactly 30.0s (at threshold)
    assert.equal(await service.recordPlaybackStats('dQw4w9WgXcQ', 30.0, 180), true)
    assert.ok(calledUrl.includes('cmt=30.0'))
    assert.ok(calledUrl.includes('len=180.0'))
    assert.ok(calledUrl.includes('ns=yt'))
    assert.ok(calledUrl.includes('docid=dQw4w9WgXcQ'))
    assert.ok(calledUrl.includes('cpn='))
    assert.ok(calledHeaders?.Authorization?.startsWith('SAPISIDHASH '))
    assert.equal(calledPayload?.playbackContext?.contentPlaybackContext?.currentUrl, '/watch?v=dQw4w9WgXcQ')

    // 4. Missing duration uses fallback
    await service.recordPlaybackStats('dQw4w9WgXcQ', 45.0)
    assert.ok(calledUrl.includes('cmt=45.0'))
    assert.ok(calledUrl.includes('len=180.0')) // Math.max(180, 45)
    assert.ok(calledUrl.includes('ver=2'))
    assert.ok(calledUrl.includes('state=playing'))
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('YouTubeMusicService getHomeFeed matches UK/US spelling variants and parses gridRenderer', async () => {
  const service = new YouTubeMusicService()
  service.authenticateWithSessionCookie('test_sapisid_spelling')

  const originalFetch = globalThis.fetch
  let requestedParams: string | undefined

  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const bodyObj = init?.body && typeof init.body === 'string' ? JSON.parse(init.body) : {}
    requestedParams = bodyObj.params

    if (!requestedParams) {
      // Base response with US spelling 'Energize'
      return new Response(JSON.stringify({
        contents: {
          singleColumnBrowseResultsRenderer: {
            tabs: [{
              tabRenderer: {
                content: {
                  sectionListRenderer: {
                    header: {
                      chipCloudRenderer: {
                        chips: [
                          {
                            chipCloudChipRenderer: {
                              text: { simpleText: 'Energize' }, // US spelling
                              navigationEndpoint: { browseEndpoint: { params: 'energize_params_123' } }
                            }
                          }
                        ]
                      }
                    },
                    contents: []
                  }
                }
              }
            }]
          }
        }
      }), { status: 200 })
    }

    // Browse response with gridRenderer
    return new Response(JSON.stringify({
      contents: {
        singleColumnBrowseResultsRenderer: {
          tabs: [{
            tabRenderer: {
              content: {
                sectionListRenderer: {
                  contents: [
                    {
                      gridRenderer: {
                        header: {
                          gridHeaderRenderer: {
                            title: { runs: [{ text: 'High Energy Albums' }] },
                            subtitle: { runs: [{ text: 'Power up your run' }] }
                          }
                        },
                        items: [
                          {
                            musicTwoRowItemRenderer: {
                              navigationEndpoint: { watchEndpoint: { videoId: 'energyVid01' } },
                              title: { runs: [{ text: 'Invincible' }] },
                              subtitle: {
                                runs: [
                                  { text: 'Song' }, // Qualifier prefix to be filtered
                                  { text: ' • ' },
                                  { text: 'Tool' },
                                  { text: ' • ' },
                                  { text: 'Fear Inoculum' }
                                ]
                              },
                              thumbnailRenderer: {
                                musicThumbnailRenderer: {
                                  thumbnail: { thumbnails: [{ url: '//example.com/invincible.jpg' }] }
                                }
                              }
                            }
                          }
                        ]
                      }
                    }
                  ]
                }
              }
            }
          }]
        }
      }
    }), { status: 200 })
  }) as unknown as typeof fetch

  try {
    // Request with UK spelling 'Energise' from default chips
    const feed = await service.getHomeFeed('Energise')
    assert.equal(requestedParams, 'energize_params_123', 'Should match Energise query to Energize chip')
    assert.equal(feed.shelves.length, 1)
    assert.equal(feed.shelves[0].title, 'High Energy Albums')
    assert.equal(feed.shelves[0].strapline, 'Power up your run')
    assert.equal(feed.shelves[0].items[0].videoId, 'energyVid01')
    assert.equal(feed.shelves[0].items[0].artist, 'Tool', 'Should filter out Song prefix and extract Tool')
    assert.equal(feed.shelves[0].items[0].album, 'Fear Inoculum')
    assert.equal(feed.shelves[0].items[0].thumbnailUrl, 'https://example.com/invincible.jpg')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('YouTubeMusicService getHomeFeed parses continuationContents and avoids baseData on missing mood', async () => {
  const service = new YouTubeMusicService()
  service.authenticateWithSessionCookie('test_sapisid_continuation')

  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const bodyObj = init?.body && typeof init.body === 'string' ? JSON.parse(init.body) : {}

    if (!bodyObj.params) {
      // Base feed with no 'Focus' chip
      return new Response(JSON.stringify({
        contents: {
          singleColumnBrowseResultsRenderer: {
            tabs: [{
              tabRenderer: {
                content: {
                  sectionListRenderer: {
                    header: {
                      chipCloudRenderer: {
                        chips: [
                          { chipCloudChipRenderer: { text: { simpleText: 'Party' } } }
                        ]
                      }
                    },
                    contents: [
                      {
                        musicCarouselShelfRenderer: {
                          header: { musicCarouselShelfBasicHeaderRenderer: { title: { simpleText: 'Generic Base Shelf' } } },
                          contents: [{ musicResponsiveListItemRenderer: { playlistItemData: { videoId: 'gen12345678' }, flexColumns: [{ musicResponsiveListItemFlexColumnRenderer: { text: { simpleText: 'Generic Track' } } }] } }]
                        }
                      }
                    ]
                  }
                }
              }
            }]
          }
        }
      }), { status: 200 })
    }

    return new Response('Not Found', { status: 404 })
  }) as unknown as typeof fetch

  let searchSongsQuery = ''
  ;(service as any).ytmusicInstance = {
    searchSongs: async (query: string) => {
      searchSongsQuery = query
      return [
        {
          videoId: 'focusVid001',
          name: 'Weightless',
          artist: { name: 'Marconi Union' },
          album: { name: 'Ambient 1' },
          thumbnails: [{ url: 'https://example.com/weightless.jpg' }]
        }
      ]
    }
  }

  try {
    // When Focus is requested and not in InnerTube chips, it should search "Focus music",
    // NOT return the "Generic Base Shelf" from baseData
    const feed = await service.getHomeFeed('Focus')
    assert.equal(searchSongsQuery, 'Focus music')
    assert.equal(feed.shelves.length, 1)
    assert.equal(feed.shelves[0].title, 'Focus Mix')
    assert.equal(feed.shelves[0].items[0].videoId, 'focusVid001')
    assert.equal(feed.shelves[0].items[0].artist, 'Marconi Union')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('YouTubeMusicService getRadioTracks uses seed artist/title for fallback and filters qualifiers', async () => {
  const service = new YouTubeMusicService()
  service.authenticateWithSessionCookie('test_sapisid_seed_meta')

  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () => {
    // Return empty contents to force fallback
    return new Response(JSON.stringify({
      contents: {
        singleColumnMusicWatchNextResultsRenderer: {
          tabbedRenderer: {
            watchNextTabbedResultsRenderer: {
              tabs: [{ tabRenderer: { content: { musicQueueRenderer: { content: { playlistPanelRenderer: { contents: [] } } } } } }]
            }
          }
        }
      }
    }), { status: 200 })
  }) as unknown as typeof fetch

  let fallbackSearchQuery = ''
  ;(service as any).ytmusicInstance = {
    searchSongs: async (q: string) => {
      fallbackSearchQuery = q
      return [
        {
          videoId: 'radioRec001',
          name: 'Time',
          artist: { name: 'Pink Floyd' },
          album: { name: 'Dark Side' },
          duration: 413,
          thumbnails: [{ url: 'https://example.com/time.jpg' }]
        }
      ]
    }
  }

  try {
    const tracks = await service.getRadioTracks('seedVid1234', 'Echoes', 'Pink Floyd')
    assert.equal(fallbackSearchQuery, 'Pink Floyd Echoes', 'Should construct search query from seedArtist and seedTitle')
    assert.equal(tracks.length, 1)
    assert.equal(tracks[0].videoId, 'radioRec001')
    assert.equal(tracks[0].artist, 'Pink Floyd')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('YouTubeMusicService searches all fan-made edits, mashups, covers, and remixes', async () => {
  const service = new YouTubeMusicService()
  ;(service as any).ytmusicInstance = {
    searchSongs: async (_q: string) => [
      {
        videoId: 'official001',
        name: 'Blinding Lights',
        artist: { name: 'The Weeknd' },
        album: { name: 'After Hours' },
        duration: 200,
        thumbnails: [{ url: 'https://example.com/official.jpg' }]
      }
    ],
    searchVideos: async (_q: string) => [
      {
        videoId: 'mashup001',
        name: 'The Weeknd - Starboy X Blinding Lights (Mashup)',
        artist: { name: 'Fallen One' },
        duration: 215,
        thumbnails: [{ url: 'https://example.com/mashup.jpg' }]
      },
      {
        videoId: 'slowed002',
        name: 'Blinding Lights (Slowed + Reverb)',
        artist: { name: 'NightVibes' },
        duration: 260,
        thumbnails: [{ url: 'https://example.com/slowed.jpg' }]
      },
      {
        videoId: 'cover003',
        name: 'Blinding Lights - Acoustic Cover',
        artist: { name: 'Alex G' },
        duration: 195,
        thumbnails: [{ url: 'https://example.com/cover.jpg' }]
      }
    ],
    search: async (_q: string) => [
      {
        videoId: 'general004',
        name: 'The Weeknd - Blinding Lights (Remix)',
        artist: { name: 'DJ Remix' },
        duration: 210,
        thumbnails: [{ url: 'https://example.com/general.jpg' }]
      }
    ],
    searchAlbums: async () => [],
    searchArtists: async () => []
  }

  // searchCatalog includes official tracks, videos, and general search community creations
  const catalog = await service.searchCatalog('Blinding Lights mashup')
  assert.equal(catalog.songs.length, 5)
  const videoIds = catalog.songs.map((s) => s.videoId)
  assert.ok(videoIds.includes('official001'))
  assert.ok(videoIds.includes('mashup001'))
  assert.ok(videoIds.includes('slowed002'))
  assert.ok(videoIds.includes('cover003'))
  assert.ok(videoIds.includes('general004'))

  // Verify titles and artists of fan creations
  const mashup = catalog.songs.find((s) => s.videoId === 'mashup001')
  assert.equal(mashup?.title, 'The Weeknd - Starboy X Blinding Lights (Mashup)')
  assert.equal(mashup?.artist, 'Fallen One')

  const remix = catalog.songs.find((s) => s.videoId === 'general004')
  assert.equal(remix?.title, 'The Weeknd - Blinding Lights (Remix)')
  assert.equal(remix?.artist, 'DJ Remix')

  // searchSongs also returns fan creations from searchVideos and search
  const songsList = await service.searchSongs('Blinding Lights slowed')
  assert.equal(songsList.length, 5)
})

test('YouTubeMusicService closed-loop algorithm feedback dispatches stats beacon and receives recommendations', async () => {
  const service = new YouTubeMusicService()
  service.authenticateWithSessionCookie('sapisid_token_xyz123')

  let beaconDispatched = false
  let capturedBeaconUrl = ''
  let capturedHeaders: Record<string, string> = {}
  let capturedBody: any = null

  const originalFetch = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr = String(input)

    // Watch-time stats beacon
    if (urlStr.includes('/youtubei/v1/playback/stats')) {
      beaconDispatched = true
      capturedBeaconUrl = urlStr
      capturedHeaders = (init?.headers as Record<string, string>) || {}
      capturedBody = init?.body && typeof init.body === 'string' ? JSON.parse(init.body) : {}
      return new Response(null, { status: 204 })
    }

    // Recommendation feed endpoint
    if (urlStr.includes('/youtubei/v1/browse')) {
      return new Response(JSON.stringify({
        contents: {
          singleColumnBrowseResultsRenderer: {
            tabs: [{
              tabRenderer: {
                content: {
                  sectionListRenderer: {
                    contents: [{
                      musicCarouselShelfRenderer: {
                        header: {
                          musicCarouselShelfBasicHeaderRenderer: {
                            title: { runs: [{ text: 'Updated Recommendations' }] }
                          }
                        },
                        contents: [{
                          musicResponsiveListItemRenderer: {
                            flexColumns: [
                              {
                                musicResponsiveListItemFlexColumnRenderer: {
                                  title: { runs: [{ text: 'Recommended Track 1', navigationEndpoint: { watchEndpoint: { videoId: 'recVid11111' } } }] }
                                }
                              },
                              {
                                musicResponsiveListItemFlexColumnRenderer: {
                                  title: { runs: [{ text: 'Recommended Artist' }] }
                                }
                              }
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

    return new Response('Not Found', { status: 404 })
  }) as unknown as typeof fetch

  try {
    // 1. Playback scrobble after 30 seconds
    const scrobbleResult = await service.recordPlaybackStats('videoToScrobble1', 35, 200)
    assert.equal(scrobbleResult, true)
    assert.equal(beaconDispatched, true)

    // Verify beacon URL query parameters
    const urlObj = new URL(capturedBeaconUrl)
    assert.equal(urlObj.searchParams.get('docid'), 'videoToScrobble1')
    assert.equal(urlObj.searchParams.get('cmt'), '35.0')
    assert.equal(urlObj.searchParams.get('len'), '200.0')
    assert.ok(urlObj.searchParams.get('cpn'), 'Should include unique client playback nonce (cpn)')
    assert.equal(urlObj.searchParams.get('ns'), 'yt')
    assert.equal(urlObj.searchParams.get('ver'), '2')
    assert.equal(urlObj.searchParams.get('state'), 'playing')

    // Verify SAPISID authorization header
    assert.ok(capturedHeaders.Authorization?.startsWith('SAPISIDHASH '), 'Must send authentic SAPISIDHASH auth header')

    // Verify payload body
    assert.equal(capturedBody?.playbackContext?.contentPlaybackContext?.currentUrl, '/watch?v=videoToScrobble1')

    // 2. Algorithm feedback loop: verify getHomeFeed receives updated recommendations
    const feed = await service.getHomeFeed('All')
    assert.equal(feed.shelves.length, 1)
    assert.equal(feed.shelves[0].title, 'Updated Recommendations')
    assert.equal(feed.shelves[0].items[0].videoId, 'recVid11111')
    assert.equal(feed.shelves[0].items[0].title, 'Recommended Track 1')
  } finally {
    globalThis.fetch = originalFetch
  }
})

