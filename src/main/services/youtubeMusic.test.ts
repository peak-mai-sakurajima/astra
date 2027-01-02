import assert from 'node:assert/strict'
import test from 'node:test'
import {
  YouTubeMusicService,
  YTM_GOOGLE_BLOCKED_ERROR,
  extractCleanVideoId,
  extractYouTubeAuthCookiesFromList,
  isAllowedYouTubeAuthPopupUrl,
  isGoogleBlockedSignInText,
  isGoogleBlockedSignInUrl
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

test('parseRetryAfterMs and normalizeDataSyncId handle Convx edge cases', async () => {
  const { parseRetryAfterMs, normalizeDataSyncId } = await import('./youtubeMusic.ts')
  assert.equal(parseRetryAfterMs('5'), 5000)
  assert.equal(parseRetryAfterMs('0'), 0)
  assert.equal(parseRetryAfterMs('-3'), null)
  assert.equal(parseRetryAfterMs('not-a-date'), null)
  const futureDate = new Date(Date.now() + 10_000).toUTCString()
  const delta = parseRetryAfterMs(futureDate)
  assert.ok(delta !== null && delta >= 0 && delta <= 12_000)

  assert.equal(normalizeDataSyncId('123456789||987654321'), '123456789')
  assert.equal(normalizeDataSyncId('  abc  '), 'abc')
  assert.equal(normalizeDataSyncId('null'), null)
  assert.equal(normalizeDataSyncId(''), null)
  assert.equal(normalizeDataSyncId(null), null)
})

test('YouTubeMusicService parses Convx card shelf, multi-row items, continuation tokens, and prevents continuation loops', async () => {
  const service = new YouTubeMusicService()
  service.authenticateWithSessionCookie('test_sapisid_convx')
  const originalFetch = globalThis.fetch

  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = init?.body && typeof init.body === 'string' ? JSON.parse(init.body) : {}
    if (!body.continuation) {
      return new Response(JSON.stringify({
        background: {
          musicThumbnailRenderer: {
            thumbnail: { thumbnails: [{ url: '//example.com/bg.jpg' }] }
          }
        },
        contents: {
          singleColumnBrowseResultsRenderer: {
            tabs: [{
              tabRenderer: {
                content: {
                  sectionListRenderer: {
                    continuations: [{ nextContinuationData: { continuation: 'CONT_TOKEN_1' } }],
                    header: {
                      chipCloudRenderer: {
                        chips: [{
                          chipCloudChipRenderer: {
                            text: { runs: [{ text: 'Focus' }] },
                            navigationEndpoint: { browseEndpoint: { browseId: 'FEmusic_home', params: 'FOCUS_PARAMS' } }
                          }
                        }]
                      }
                    },
                    contents: [
                      {
                        musicCardShelfRenderer: {
                          header: { musicCardShelfHeaderBasicRenderer: { title: { runs: [{ text: 'Spotlight Pick' }] } } },
                          subtitle: { runs: [{ text: 'Featured' }] },
                          contents: [{
                            musicResponsiveListItemRenderer: {
                              videoId: 'cardVid0001',
                              flexColumns: [
                                { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'Card Song' }] } } },
                                { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'Card Artist' }] } } }
                              ],
                              badges: [{ musicInlineBadgeRenderer: { icon: { iconType: 'MUSIC_EXPLICIT_BADGE' } } }],
                              fixedColumns: [{ musicResponsiveListItemFixedColumnRenderer: { text: { runs: [{ text: '4:05' }] } } }]
                            }
                          }]
                        }
                      },
                      {
                        itemSectionRenderer: {
                          contents: [{
                            musicShelfRenderer: {
                              title: { runs: [{ text: 'Nested Shelf' }] },
                              contents: [{
                                musicMultiRowListItemRenderer: {
                                  navigationEndpoint: { watchEndpoint: { videoId: 'multiVid002' } },
                                  title: { runs: [{ text: 'Nested Song' }] },
                                  subtitle: { runs: [{ text: 'Nested Artist' }] }
                                }
                              }]
                            }
                          }]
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

    // Echo same continuation token to verify loop protection clears it
    return new Response(JSON.stringify({
      continuationContents: {
        sectionListContinuation: {
          continuations: [{ nextContinuationData: { continuation: 'CONT_TOKEN_1' } }],
          contents: [{
            musicCarouselShelfRenderer: {
              header: { musicCarouselShelfBasicHeaderRenderer: { title: { runs: [{ text: 'Page 2 Shelf' }] } } },
              contents: [{
                musicTwoRowItemRenderer: {
                  title: { runs: [{ text: 'My Playlist' }] },
                  subtitle: { runs: [{ text: 'User' }] },
                  navigationEndpoint: { browseEndpoint: { browseId: 'VLPLabc123' } }
                }
              }]
            }
          }]
        }
      }
    }), { status: 200 })
  }) as unknown as typeof fetch

  try {
    const first = await service.getHomeFeed({ mood: 'All' })
    assert.equal(first.backgroundUrl, 'https://example.com/bg.jpg')
    assert.equal(first.continuation, 'CONT_TOKEN_1')
    assert.equal(first.chips?.[0]?.endpoint?.params, 'FOCUS_PARAMS')
    assert.equal(first.shelves.length, 2)
    assert.equal(first.shelves[0].title, 'Spotlight Pick')
    assert.equal(first.shelves[0].items[0].explicit, true)
    assert.equal(first.shelves[0].items[0].duration, 245)
    assert.equal(first.shelves[1].title, 'Nested Shelf')
    assert.equal(first.shelves[1].items[0].videoId, 'multiVid002')

    const second = await service.getHomeFeed({ continuation: 'CONT_TOKEN_1' })
    assert.equal(second.shelves.length, 1)
    assert.equal(second.shelves[0].items[0].itemType, 'playlist')
    assert.equal(second.shelves[0].items[0].playlistId, 'PLabc123')
    assert.equal(second.continuation, null, 'Echoed continuation token must be cleared to prevent infinite loops')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('YouTubeMusicService syncFeed merges new releases, fetches account/history/playlists/liked/explore, persists, respects cooldown, and clears on disconnect', async () => {
  const service = new YouTubeMusicService()
  service.authenticateWithSessionCookie('test_sapisid_sync')
  let persistedCount = 0
  let savedSnapshot: any = null
  let homeCalls = 0
  const originalFetch = globalThis.fetch

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const body = init?.body && typeof init.body === 'string' ? JSON.parse(init.body) : {}

    if (url.includes('/sw.js_data')) {
      return new Response(")]}'\n[[null,null,[\"CgtVISITOR123\"]]]", { status: 200 })
    }
    if (url.includes('/account/account_menu')) {
      return new Response(JSON.stringify({
        actions: [{
          openPopupAction: {
            popup: {
              multiPageMenuRenderer: {
                header: {
                  activeAccountHeaderRenderer: {
                    accountName: { runs: [{ text: 'Astra Listener' }] },
                    channelHandle: { simpleText: '@astra' },
                    accountPhoto: { thumbnails: [{ url: 'https://example.com/avatar.jpg' }] }
                  }
                }
              }
            }
          }
        }]
      }), { status: 200 })
    }
    if (url.includes('/getAccountSwitcherEndpoint')) {
      return new Response(")]}'\n" + JSON.stringify({
        code: 'SUCCESS',
        data: {
          contents: [{
            accountSectionListRenderer: {
              contents: [{
                accountItemSectionRenderer: {
                  contents: [{
                    accountItem: {
                      accountName: { simpleText: 'Astra Listener' },
                      serviceEndpoint: {
                        selectActiveIdentityEndpoint: {
                          supportedTokens: [{ datasyncIdToken: { datasyncIdToken: 'SYNC_USER_99||SECOND_ID' } }]
                        }
                      }
                    }
                  }]
                }
              }]
            }
          }]
        }
      }), { status: 200 })
    }
    if (body.browseId === 'FEmusic_home') {
      homeCalls++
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
                          header: { musicCarouselShelfBasicHeaderRenderer: { title: { runs: [{ text: 'Listen again' }] } } },
                          contents: [{
                            musicResponsiveListItemRenderer: {
                              playlistItemData: { videoId: 'laTrack0001' },
                              flexColumns: [
                                { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'Replay Hit' }] } } },
                                { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'Replay Artist' }] } } }
                              ]
                            }
                          }]
                        }
                      },
                      {
                        musicCarouselShelfRenderer: {
                          header: { musicCarouselShelfBasicHeaderRenderer: { title: { runs: [{ text: 'Quick picks' }] } } },
                          contents: [{
                            musicResponsiveListItemRenderer: {
                              playlistItemData: { videoId: 'qpTrack0001' },
                              flexColumns: [
                                { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'Quick Hit' }] } } },
                                { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'Quick Artist' }] } } }
                              ]
                            }
                          }]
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
    if (body.browseId === 'FEmusic_new_releases') {
      return new Response(JSON.stringify({
        contents: {
          singleColumnBrowseResultsRenderer: {
            tabs: [{
              tabRenderer: {
                content: {
                  sectionListRenderer: {
                    contents: [
                      // Duplicate title (case-insensitive) should be deduped
                      {
                        musicCarouselShelfRenderer: {
                          header: { musicCarouselShelfBasicHeaderRenderer: { title: { runs: [{ text: 'QUICK PICKS' }] } } },
                          contents: [{
                            musicResponsiveListItemRenderer: {
                              playlistItemData: { videoId: 'dupTrack001' },
                              flexColumns: [{ musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'Dup' }] } } }]
                            }
                          }]
                        }
                      },
                      {
                        musicCarouselShelfRenderer: {
                          header: { musicCarouselShelfBasicHeaderRenderer: { title: { runs: [{ text: 'New Albums' }] } } },
                          contents: [{
                            musicTwoRowItemRenderer: {
                              title: { runs: [{ text: 'Fresh LP' }] },
                              subtitle: { runs: [{ text: 'Album' }, { text: ' • ' }, { text: 'Fresh Artist' }] },
                              navigationEndpoint: { browseEndpoint: { browseId: 'MPREb_fresh' } }
                            }
                          }]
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
    if (body.browseId === 'FEmusic_history') {
      return new Response(JSON.stringify({
        contents: {
          singleColumnBrowseResultsRenderer: {
            tabs: [{
              tabRenderer: {
                content: {
                  sectionListRenderer: {
                    contents: [{
                      musicShelfRenderer: {
                        title: { runs: [{ text: 'Today' }] },
                        contents: [{
                          musicResponsiveListItemRenderer: {
                            videoId: 'histTrack01',
                            flexColumns: [
                              { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'History Song' }] } } },
                              { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'History Artist' }] } } }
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
    if (body.browseId === 'FEmusic_liked_playlists') {
      return new Response(JSON.stringify({
        contents: {
          singleColumnBrowseResultsRenderer: {
            tabs: [{
              tabRenderer: {
                content: {
                  sectionListRenderer: {
                    contents: [{
                      gridRenderer: {
                        items: [
                          {
                            musicTwoRowItemRenderer: {
                              title: { runs: [{ text: 'Episodes for Later' }] },
                              navigationEndpoint: { browseEndpoint: { browseId: 'VLSE' } }
                            }
                          },
                          {
                            musicTwoRowItemRenderer: {
                              title: { runs: [{ text: 'Late Night Drives' }] },
                              subtitle: { runs: [{ text: 'Astra Listener' }] },
                              navigationEndpoint: { browseEndpoint: { browseId: 'VLPL_DRIVE_1' } }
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
    if (body.browseId === 'VLLM') {
      return new Response(JSON.stringify({
        contents: {
          twoColumnBrowseResultsRenderer: {
            secondaryContents: {
              sectionListRenderer: {
                contents: [{
                  musicPlaylistShelfRenderer: {
                    contents: [{
                      musicResponsiveListItemRenderer: {
                        playlistItemData: { videoId: 'likedVid001' },
                        flexColumns: [
                          { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'Liked Song' }] } } },
                          { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'Liked Artist' }] } } }
                        ]
                      }
                    }]
                  }
                }]
              }
            }
          }
        }
      }), { status: 200 })
    }
    if (body.browseId === 'FEmusic_explore') {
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
                            moreContentButton: { buttonRenderer: { navigationEndpoint: { browseEndpoint: { browseId: 'FEmusic_moods_and_genres' } } } }
                          }
                        },
                        contents: [{
                          musicNavigationButtonRenderer: {
                            buttonText: { runs: [{ text: 'Synthwave' }] },
                            solid: { leftStripeColor: 0xff00aa },
                            clickCommand: { browseEndpoint: { browseId: 'FEmusic_moods_and_genres_category', params: 'SYNTH_P' } }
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
    const snapshot = await service.syncFeed({
      force: true,
      onPersist: async (snap) => {
        persistedCount++
        savedSnapshot = snap
      }
    })

    assert.equal(service.visitorData, 'CgtVISITOR123')
    assert.equal(service.dataSyncId, 'SYNC_USER_99')
    assert.equal(snapshot.account?.name, 'Astra Listener')
    assert.equal(snapshot.listenAgain?.title, 'Listen again')
    assert.equal(snapshot.homeFeed.shelves.length, 2, 'Duplicate QUICK PICKS must be deduped, leaving Quick picks + New Albums')
    assert.equal(snapshot.homeFeed.shelves[1].title, 'New Albums')
    assert.equal(snapshot.history.length, 1)
    assert.equal(snapshot.history[0].songs[0].videoId, 'histTrack01')
    assert.equal(snapshot.accountPlaylists.length, 1, 'SE system playlist must be excluded')
    assert.equal(snapshot.accountPlaylists[0].playlistId, 'PL_DRIVE_1')
    assert.equal(snapshot.likedSongs.length, 1)
    assert.equal(snapshot.likedSongs[0].videoId, 'likedVid001')
    assert.equal(snapshot.exploreMoods.length, 1)
    assert.equal(snapshot.exploreMoods[0].title, 'Synthwave')
    assert.equal(persistedCount, 1)
    assert.ok(savedSnapshot)

    // Non-forced auto-sync within cooldown must return cached snapshot without re-fetching
    const cached = await service.syncFeed({ force: false })
    assert.equal(homeCalls, 1)
    assert.equal(cached.syncedAt, snapshot.syncedAt)

    // Disconnect wipes auth + cached feed + account info
    service.disconnect()
    assert.equal(service.connected, false)
    assert.equal(service.visitorData, null)
    assert.equal(service.dataSyncId, null)
    assert.equal(service.getCachedFeed(), null)

    // Hydrate restores persisted snapshot cleanly
    service.hydrateFeedCache(savedSnapshot)
    assert.equal(service.getCachedFeed()?.account?.name, 'Astra Listener')
    assert.equal(service.getSyncState().playlistsCount, 0, 'Disconnected hydrate must not leak account library counts')
    assert.equal(service.getSyncState().account, null, 'Disconnected hydrate must not leak stale account info')
    assert.equal(service.dataSyncId, null, 'Disconnected hydrate must not restore stale dataSyncId')

    service.authenticateWithSessionCookie('test_sapisid_sync')
    service.hydrateFeedCache(savedSnapshot)
    assert.equal(service.getCachedFeed()?.account?.name, 'Astra Listener')
    assert.equal(service.getSyncState().playlistsCount, 1)
    assert.equal(service.dataSyncId, 'SYNC_USER_99')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('YouTubeMusicService preserves multiple nested shelves, handles params-only/failed chips, orders dataSyncId before account_menu, preserves cache on empty sync, skips AbortError retry, and parses albums', async () => {
  const service = new YouTubeMusicService()
  service.authenticateWithSessionCookie('test_sapisid_regression')
  const originalFetch = globalThis.fetch
  const callOrder: string[] = []
  let accountMenuUser: string | undefined
  let failSyncFeeds = false
  let abortCalls = 0
  let browseCalls = 0

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const body = init?.body && typeof init.body === 'string' ? JSON.parse(init.body) : {}

    if (url.includes('/sw.js_data')) {
      return new Response(")]}'\r\n[[null,null,[\"CgsCRLFVISITOR\"]]]", { status: 200 })
    }
    if (url.includes('/getAccountSwitcherEndpoint')) {
      callOrder.push('channels')
      return new Response(")]}'\r\n" + JSON.stringify({
        code: 'SUCCESS',
        data: {
          contents: [{
            accountSectionListRenderer: {
              contents: [{
                accountItemSectionRenderer: {
                  contents: [{
                    accountItem: {
                      accountName: { simpleText: 'Brand Channel' },
                      serviceEndpoint: {
                        selectActiveIdentityEndpoint: {
                          supportedTokens: [{ datasyncIdToken: { datasyncIdToken: 'BRAND_SYNC_42||ALT' } }]
                        }
                      }
                    }
                  }]
                }
              }]
            }
          }]
        }
      }), { status: 200 })
    }
    if (url.includes('/account/account_menu')) {
      callOrder.push('account_menu')
      accountMenuUser = body?.context?.user?.onBehalfOfUser
      return new Response(JSON.stringify({
        actions: [{
          openPopupAction: {
            popup: {
              multiPageMenuRenderer: {
                header: {
                  activeAccountHeaderRenderer: {
                    accountName: { simpleText: 'Brand Channel' }
                  }
                }
              }
            }
          }
        }]
      }), { status: 200 })
    }
    if (body.browseId === 'FEmusic_home' && body.params === 'FAIL_PARAMS') {
      browseCalls++
      return new Response('Server Error', { status: 500 })
    }
    if (body.browseId === 'FEmusic_home' && body.params === 'ONLY_PARAMS') {
      return new Response(JSON.stringify({
        contents: {
          singleColumnBrowseResultsRenderer: {
            tabs: [{
              tabRenderer: {
                content: {
                  sectionListRenderer: {
                    contents: [{
                      musicShelfRenderer: {
                        title: { runs: [{ text: 'Params Only Shelf' }] },
                        contents: [{
                          musicResponsiveListItemRenderer: {
                            videoId: 'paramVid001',
                            flexColumns: [
                              { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'Param Song' }] } } },
                              { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'Param Artist' }] } } }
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
    if (body.browseId === 'MPREb_test_album') {
      return new Response(JSON.stringify({
        header: {
          musicResponsiveHeaderRenderer: {
            title: { runs: [{ text: 'Test LP' }] },
            straplineTextOne: { runs: [{ text: 'LP Artist' }] }
          }
        },
        contents: {
          twoColumnBrowseResultsRenderer: {
            secondaryContents: {
              sectionListRenderer: {
                contents: [{
                  musicShelfRenderer: {
                    contents: [{
                      musicResponsiveListItemRenderer: {
                        videoId: 'albTrack001',
                        flexColumns: [
                          { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'Opening Cut' }] } } }
                        ],
                        fixedColumns: [{ musicResponsiveListItemFixedColumnRenderer: { text: { runs: [{ text: '3:12' }] } } }]
                      }
                    }]
                  }
                }]
              }
            }
          }
        }
      }), { status: 200 })
    }
    if (body.browseId === 'ABORT_TEST') {
      abortCalls++
      const err = new Error('aborted')
      err.name = 'AbortError'
      throw err
    }
    if (body.browseId === 'FEmusic_home') {
      if (failSyncFeeds) return new Response('Offline', { status: 503 })
      return new Response(JSON.stringify({
        contents: {
          singleColumnBrowseResultsRenderer: {
            tabs: [{
              tabRenderer: {
                content: {
                  sectionListRenderer: {
                    contents: [{
                      itemSectionRenderer: {
                        contents: [
                          {
                            musicShelfRenderer: {
                              title: { runs: [{ text: 'Nested One' }] },
                              contents: [{
                                musicResponsiveListItemRenderer: {
                                  videoId: 'nestOne0001',
                                  flexColumns: [{ musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'Song One' }] } } }]
                                }
                              }]
                            }
                          },
                          {
                            musicShelfRenderer: {
                              title: { runs: [{ text: 'Nested Two' }] },
                              contents: [{
                                musicResponsiveListItemRenderer: {
                                  videoId: 'nestTwo0002',
                                  flexColumns: [{ musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'Song Two' }] } } }]
                                }
                              }]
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
    return new Response(JSON.stringify({ contents: {} }), { status: 200 })
  }) as unknown as typeof fetch

  try {
    // 1. Multiple nested shelves inside itemSectionRenderer are preserved
    const nested = await service.getHomeFeed({ mood: 'All' })
    assert.equal(nested.shelves.length, 2)
    assert.equal(nested.shelves[0].title, 'Nested One')
    assert.equal(nested.shelves[1].title, 'Nested Two')

    // 2. params-only chip request targets FEmusic_home with params
    const paramFeed = await service.getHomeFeed({ params: 'ONLY_PARAMS' })
    assert.equal(paramFeed.shelves.length, 1)
    assert.equal(paramFeed.shelves[0].title, 'Params Only Shelf')

    // 3. Failed explicit chip request returns empty instead of falling through to FEmusic_home
    const failedChip = await service.getHomeFeed({ browseId: 'FEmusic_home', params: 'FAIL_PARAMS' })
    assert.equal(failedChip.shelves.length, 0)
    assert.equal(browseCalls, 2)

    // 4. getAlbumSongs parses MPREb album tracklist
    const albumSongs = await service.getAlbumSongs('MPREb_test_album')
    assert.equal(albumSongs.length, 1)
    assert.equal(albumSongs[0].videoId, 'albTrack001')
    assert.equal(albumSongs[0].artist, 'LP Artist')
    assert.equal(albumSongs[0].album, 'Test LP')
    assert.equal(albumSongs[0].duration, 192)

    // 5. syncFeed resolves dataSyncId before calling account_menu and strips CRLF sw.js_data prefix
    const synced = await service.syncFeed({ force: true })
    assert.equal(service.visitorData, 'CgsCRLFVISITOR')
    assert.deepEqual(callOrder, ['channels', 'account_menu'])
    assert.equal(accountMenuUser, 'BRAND_SYNC_42')
    assert.equal(synced.homeFeed.shelves.length, 2)

    // 6. Failed/empty refresh preserves prior cached feed instead of wiping it
    failSyncFeeds = true
    let persistedAfterFail = false
    const kept = await service.syncFeed({
      force: true,
      onPersist: () => { persistedAfterFail = true }
    })
    assert.equal(persistedAfterFail, false)
    assert.equal(kept.homeFeed.shelves.length, 2)
    assert.equal(kept.syncState.overallStatus, 'error')
    assert.ok(kept.syncState.error)
    assert.equal(service.getSyncState().overallStatus, 'error')

    // 7. AbortError is not retried
    await assert.rejects(() => (service as any).fetchWithRetry('https://music.youtube.com/youtubei/v1/browse', {
      method: 'POST',
      body: JSON.stringify({ browseId: 'ABORT_TEST' })
    }, { maxAttempts: 3 }), { name: 'AbortError' })
    assert.equal(abortCalls, 1)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('YouTubeMusicService syncFeed reports error on first-run swallowed HTTP 503 without persisting empty snapshot', async () => {
  const service = new YouTubeMusicService()
  const originalFetch = globalThis.fetch

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('/sw.js_data')) {
      return new Response(")]}'\n[[null,null,[\"CgtVISITOR503\"]]]", { status: 200 })
    }
    return new Response('Service Unavailable', { status: 503 })
  }) as unknown as typeof fetch

  try {
    let persisted = false
    const snapshot = await service.syncFeed({
      force: true,
      onPersist: () => {
        persisted = true
      }
    })

    assert.equal(snapshot.homeFeed.shelves.length, 0)
    assert.equal(snapshot.syncState.overallStatus, 'error')
    assert.ok(snapshot.syncState.error)
    assert.equal(snapshot.syncState.lastSyncedAt, null)
    assert.equal(service.getSyncState().overallStatus, 'error')
    assert.equal(service.getSyncState().lastSyncedAt, null)
    assert.equal(service.getCachedFeed(), null)
    assert.equal(persisted, false)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('YouTubeMusicService getHomeFeed groups comma-separated artists and strips view-count album artifacts', async () => {
  const service = new YouTubeMusicService()
  const originalFetch = globalThis.fetch

  globalThis.fetch = (async () => {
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
                          title: { runs: [{ text: 'Real Shape Shelf' }] }
                        }
                      },
                      contents: [
                        {
                          musicTwoRowItemRenderer: {
                            navigationEndpoint: {
                              browseEndpoint: { browseId: 'VLRDCLAK5uy_multiartist' }
                            },
                            title: { runs: [{ text: 'Uncut Bollywood' }] },
                            subtitle: {
                              runs: [
                                { text: 'Alka Yagnik' },
                                { text: ', ' },
                                { text: 'Udit Narayan' },
                                { text: ', ' },
                                { text: 'Abhijeet Bhattacharya' }
                              ]
                            }
                          }
                        },
                        {
                          musicTwoRowItemRenderer: {
                            navigationEndpoint: {
                              browseEndpoint: { browseId: 'VLPL_community_123' }
                            },
                            title: { runs: [{ text: 'Old is gold' }] },
                            subtitle: {
                              runs: [
                                { text: 'Kewal Thakur' },
                                { text: ' • ' },
                                { text: '7.1M views' }
                              ]
                            }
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
  }) as unknown as typeof fetch

  try {
    const feed = await service.getHomeFeed({ mood: 'All' })
    assert.equal(feed.shelves.length, 1)
    assert.equal(feed.shelves[0].items.length, 2)
    assert.equal(feed.shelves[0].items[0].artist, 'Alka Yagnik, Udit Narayan, Abhijeet Bhattacharya')
    assert.equal(feed.shelves[0].items[0].album, undefined)
    assert.equal(feed.shelves[0].items[1].artist, 'Kewal Thakur')
    assert.equal(feed.shelves[0].items[1].album, undefined)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('YouTubeMusicService parses leading duration subtitles, inline bullets, multi-artist playlists, and radio bylines', async () => {
  const service = new YouTubeMusicService()
  const originalFetch = globalThis.fetch

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const body = init?.body && typeof init.body === 'string' ? JSON.parse(init.body) : {}

    if (url.includes('/browse') && body.browseId === 'FEmusic_home') {
      return new Response(JSON.stringify({
        contents: {
          singleColumnBrowseResultsRenderer: {
            tabs: [{
              tabRenderer: {
                content: {
                  sectionListRenderer: {
                    contents: [{
                      musicCarouselShelfRenderer: {
                        header: { musicCarouselShelfBasicHeaderRenderer: { title: { runs: [{ text: 'Music videos' }] } } },
                        contents: [
                          {
                            musicTwoRowItemRenderer: {
                              navigationEndpoint: { watchEndpoint: { videoId: 'durVid00001' } },
                              title: { runs: [{ text: 'Purple Rain Ballad' }] },
                              subtitle: { runs: [{ text: '6 min 30 sec' }, { text: ' • ' }, { text: 'Golden irish Memories' }] }
                            }
                          },
                          {
                            musicTwoRowItemRenderer: {
                              navigationEndpoint: { watchEndpoint: { videoId: 'inlVid00002' } },
                              title: { runs: [{ text: 'Inline Track' }] },
                              subtitle: { runs: [{ text: 'Inline Artist • 1.2M monthly listeners' }] }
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

    if (url.includes('/browse') && body.browseId === 'VLPL_MULTI') {
      return new Response(JSON.stringify({
        contents: {
          twoColumnBrowseResultsRenderer: {
            secondaryContents: {
              sectionListRenderer: {
                contents: [{
                  musicPlaylistShelfRenderer: {
                    contents: [{
                      musicResponsiveListItemRenderer: {
                        playlistItemData: { videoId: 'plVid000001' },
                        flexColumns: [
                          { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'Yeshanagula' }] } } },
                          {
                            musicResponsiveListItemFlexColumnRenderer: {
                              text: {
                                runs: [
                                  { text: 'Anirudh Ravichander' },
                                  { text: ', ' },
                                  { text: 'Singer Prabha' },
                                  { text: ' & ' },
                                  { text: 'Kasarla Shyam' }
                                ]
                              }
                            }
                          },
                          { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: 'The Paradise' }] } } }
                        ],
                        fixedColumns: [
                          { musicResponsiveListItemFixedColumnRenderer: { text: { runs: [{ text: '3:09' }] } } }
                        ]
                      }
                    }]
                  }
                }]
              }
            }
          }
        }
      }), { status: 200 })
    }

    if (url.includes('/next')) {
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
                            contents: [{
                              playlistPanelVideoRenderer: {
                                videoId: 'radVid00001',
                                title: { runs: [{ text: 'Pachtaoge' }] },
                                shortBylineText: { runs: [{ text: 'Arijit Singh' }, { text: ' & ' }, { text: 'B Praak' }] },
                                longBylineText: {
                                  runs: [
                                    { text: 'Arijit Singh' },
                                    { text: ' & ' },
                                    { text: 'B Praak' },
                                    { text: ' • ' },
                                    { text: 'Jaani Ve' },
                                    { text: ' • ' },
                                    { text: '2019' }
                                  ]
                                },
                                lengthText: { runs: [{ text: '3:47' }] }
                              }
                            }]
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

    return new Response(JSON.stringify({ contents: {} }), { status: 200 })
  }) as unknown as typeof fetch

  ;(service as any).ytmusicInstance = { searchSongs: async () => [] }

  try {
    const feed = await service.getHomeFeed({ mood: 'All' })
    assert.equal(feed.shelves[0].items[0].artist, 'Golden irish Memories')
    assert.equal(feed.shelves[0].items[0].album, undefined)
    assert.equal(feed.shelves[0].items[0].duration, 390)
    assert.equal(feed.shelves[0].items[1].artist, 'Inline Artist')
    assert.equal(feed.shelves[0].items[1].album, undefined)

    const plSongs = await service.getPlaylistSongs('PL_MULTI')
    assert.equal(plSongs.length, 1)
    assert.equal(plSongs[0].artist, 'Anirudh Ravichander, Singer Prabha & Kasarla Shyam')
    assert.equal(plSongs[0].album, 'The Paradise')
    assert.equal(plSongs[0].duration, 189)

    const radio = await service.getRadioTracks('seedVid0000')
    assert.equal(radio.length, 1)
    assert.equal(radio[0].artist, 'Arijit Singh & B Praak')
    assert.equal(radio[0].album, 'Jaani Ve')
    assert.equal(radio[0].duration, 227)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('extractYouTubeAuthCookiesFromList rejects partial or missing session cookies and accepts full music.youtube.com sessions', () => {
  // Partial cookie set without YouTube session cookies (e.g., SAPISID alone)
  assert.equal(extractYouTubeAuthCookiesFromList([{ name: 'SAPISID', value: 'only-sapisid' }]), null)
  // Session cookie present without SAPISID / PAPISID
  assert.equal(extractYouTubeAuthCookiesFromList([{ name: 'SID', value: 'only-sid' }, { name: 'HSID', value: 'abc' }]), null)
  // Valid music.youtube.com cookie set
  const result = extractYouTubeAuthCookiesFromList([
    { name: 'SID', value: 'sid-1' },
    { name: 'HSID', value: 'hsid-1' },
    { name: '__Secure-3PAPISID', value: 'papisid-3' },
    { name: 'HSID', value: 'hsid-2' }
  ])
  assert.ok(result)
  assert.equal(result.sapisid, 'papisid-3')
  assert.equal(result.cookieHeader, 'SID=sid-1; HSID=hsid-2; __Secure-3PAPISID=papisid-3')

  // Malformed percent sequence in pasted cookie does not crash authenticateWithFullCookie
  const svc = new YouTubeMusicService()
  assert.equal(svc.authenticateWithFullCookie('SAPISID=abc%ZZ123; SID=s1'), true)
  assert.equal(svc.sapisid, 'abc%ZZ123')
})

test('isAllowedYouTubeAuthPopupUrl allows only HTTPS Google/YouTube auth hosts', () => {
  assert.equal(isAllowedYouTubeAuthPopupUrl('https://accounts.google.com/v3/signin/challenge'), true)
  assert.equal(isAllowedYouTubeAuthPopupUrl('https://music.youtube.com/'), true)
  assert.equal(isAllowedYouTubeAuthPopupUrl('http://accounts.google.com/signin'), false)
  assert.equal(isAllowedYouTubeAuthPopupUrl('https://evil.google.com/phish'), false)
  assert.equal(isAllowedYouTubeAuthPopupUrl('https://sites.google.com/view/foo'), false)
  assert.equal(isAllowedYouTubeAuthPopupUrl('https://accounts.google.com.evil.com/'), false)
})

test('isGoogleBlockedSignInUrl and isGoogleBlockedSignInText identify embedded-browser rejections cleanly', () => {
  assert.equal(isGoogleBlockedSignInUrl('https://accounts.google.com/v3/signin/rejected?continue=x'), true)
  assert.equal(isGoogleBlockedSignInUrl('https://accounts.youtube.com/signin/rejected'), true)
  assert.equal(isGoogleBlockedSignInUrl('https://accounts.google.com/o/oauth2/auth?error=disallowed_useragent'), true)
  assert.equal(isGoogleBlockedSignInUrl('https://accounts.google.com/v3/signin/identifier'), false)
  assert.equal(isGoogleBlockedSignInUrl('https://evil.com/signin/rejected'), false)
  assert.equal(isGoogleBlockedSignInUrl('http://accounts.google.com/v3/signin/rejected'), false)

  assert.equal(isGoogleBlockedSignInText("Couldn't sign you in. This browser or app may not be secure."), true)
  assert.equal(isGoogleBlockedSignInText('Try using a different browser.'), true)
  assert.equal(isGoogleBlockedSignInText('Enter your email or phone'), false)
  assert.ok(YTM_GOOGLE_BLOCKED_ERROR.includes('Use Cookie / SAPISID'))
})

test('openInteractiveLoginWindow locks titles, catches in-page/popup blocks, and resolves before close()', async () => {
  const { EventEmitter } = await import('node:events')
  const { YTM_SIGN_IN_WINDOW_TITLE } = await import('./youtubeMusic.ts')

  type MockWin = {
    title: string
    destroyed: boolean
    url: string
    bodyText: string
    events: InstanceType<typeof EventEmitter>
    wcEvents: InstanceType<typeof EventEmitter>
    windowOpenHandler: ((details: { url: string }) => unknown) | null
    setTitle: (next: string) => void
    isDestroyed: () => boolean
    isMinimized: () => boolean
    restore: () => void
    show: () => void
    focus: () => void
    close: () => void
    loadURL: (url: string) => Promise<void>
    on: (ev: string, fn: (...args: unknown[]) => void) => void
    webContents: {
      on: (ev: string, fn: (...args: unknown[]) => void) => void
      setWindowOpenHandler: (fn: (details: { url: string }) => unknown) => void
      getURL: () => string
      executeJavaScript: (code: string, userGesture?: boolean) => Promise<string>
    }
  }

  const createMockWin = (initialTitle = ''): MockWin => {
    const events = new EventEmitter()
    const wcEvents = new EventEmitter()
    const win: MockWin = {
      title: initialTitle,
      destroyed: false,
      url: 'https://accounts.google.com/ServiceLogin',
      bodyText: '',
      events,
      wcEvents,
      windowOpenHandler: null,
      setTitle(next) { win.title = next },
      isDestroyed() { return win.destroyed },
      isMinimized() { return false },
      restore() {},
      show() {},
      focus() {},
      close() {
        if (win.destroyed) return
        win.destroyed = true
        events.emit('closed')
      },
      async loadURL(url) { win.url = url },
      on(ev, fn) { events.on(ev, fn) },
      webContents: {
        on(ev, fn) { wcEvents.on(ev, fn) },
        setWindowOpenHandler(fn) { win.windowOpenHandler = fn },
        getURL() { return win.url },
        async executeJavaScript() { return win.bodyText },
      },
    }
    return win
  }

  const createElectronMock = (cookies: Array<{ name: string; value: string }>) => {
    const windows: MockWin[] = []
    class MockBrowserWindow {
      constructor(opts: { title?: string }) {
        const w = createMockWin(opts?.title ?? '')
        windows.push(w)
        return w as unknown as MockBrowserWindow
      }
    }
    return {
      windows,
      module: {
        BrowserWindow: MockBrowserWindow,
        session: {
          fromPartition: () => ({
            setUserAgent: () => undefined,
            cookies: { get: async () => cookies },
          }),
        },
        shell: { openExternal: async () => undefined },
      } as unknown as typeof import('electron'),
    }
  }

  // 1) Main window title lock + SPA in-page /signin/rejected detection.
  {
    const mock = createElectronMock([])
    const svc = new YouTubeMusicService()
    const promise = svc.openInteractiveLoginWindow(null, mock.module)
    await new Promise((r) => setTimeout(r, 0))
    const win = mock.windows[0]
    let prevented = false
    win.events.emit('page-title-updated', { preventDefault: () => { prevented = true } }, 'Google Sign In')
    assert.equal(prevented, true)
    assert.equal(win.title, YTM_SIGN_IN_WINDOW_TITLE)

    const popupDecision = win.windowOpenHandler?.({ url: 'https://accounts.google.com/v3/signin/identifier' }) as {
      action: string
      overrideBrowserWindowOptions?: { title?: string }
    }
    assert.equal(popupDecision.action, 'allow')
    assert.equal(popupDecision.overrideBrowserWindowOptions?.title, YTM_SIGN_IN_WINDOW_TITLE)

    win.url = 'https://accounts.google.com/v3/signin/rejected?continue=https://music.youtube.com/'
    win.wcEvents.emit('did-navigate-in-page')
    const result = await promise
    assert.equal(result.authenticated, false)
    assert.equal(result.error, YTM_GOOGLE_BLOCKED_ERROR)
    assert.equal(win.isDestroyed(), true)
  }

  // 2) Child popup body text rejection detection + title lock.
  {
    const mock = createElectronMock([])
    const svc = new YouTubeMusicService()
    const promise = svc.openInteractiveLoginWindow(null, mock.module)
    await new Promise((r) => setTimeout(r, 0))
    const win = mock.windows[0]
    const child = createMockWin('Popup')
    win.wcEvents.emit('did-create-window', child)
    assert.equal(child.title, YTM_SIGN_IN_WINDOW_TITLE)
    let childPrevented = false
    child.events.emit('page-title-updated', { preventDefault: () => { childPrevented = true } }, 'Evil Title')
    assert.equal(childPrevented, true)
    assert.equal(child.title, YTM_SIGN_IN_WINDOW_TITLE)

    child.url = 'https://accounts.google.com/v3/signin/identifier'
    child.bodyText = 'This browser or app may not be secure. Try using a different browser.'
    child.wcEvents.emit('did-finish-load')
    const result = await promise
    assert.equal(result.authenticated, false)
    assert.equal(result.error, YTM_GOOGLE_BLOCKED_ERROR)
    assert.equal(child.isDestroyed(), true)
    assert.equal(win.isDestroyed(), true)
  }

  // 3) Successful login resolves before synchronous 'closed' fires even if cookies disappear on close.
  {
    let reads = 0
    const windows: MockWin[] = []
    class MockBrowserWindow {
      constructor(opts: { title?: string }) {
        const w = createMockWin(opts?.title ?? '')
        windows.push(w)
        return w as unknown as MockBrowserWindow
      }
    }
    const flakyElectron = {
      BrowserWindow: MockBrowserWindow,
      session: {
        fromPartition: () => ({
          setUserAgent: () => undefined,
          cookies: {
            get: async () => {
              reads += 1
              return reads === 1 ? [{ name: 'SID', value: 's1' }, { name: 'SAPISID', value: 'p1' }] : []
            },
          },
        }),
      },
      shell: { openExternal: async () => undefined },
    } as unknown as typeof import('electron')
    const svc = new YouTubeMusicService()
    const promise = svc.openInteractiveLoginWindow(null, flakyElectron)
    await new Promise((r) => setTimeout(r, 0))
    const win = windows[0]
    win.url = 'https://music.youtube.com/'
    win.wcEvents.emit('did-finish-load')
    const result = await promise
    assert.equal(result.authenticated, true)
    assert.equal(result.sapisid, 'p1')
    assert.equal(result.error, undefined)
  }
})

