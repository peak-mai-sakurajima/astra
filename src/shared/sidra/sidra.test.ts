import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildChromeUserAgent,
  buildServiceLaunchUrl,
  buildSongUrl,
  extractRelativeServicePath,
  extractStorefrontFromUrl,
  isAllowedArtworkUrl,
  isAllowedNavigationUrl,
  isAllowedServiceUrl,
  sanitizeCapabilitiesPayload,
  sanitizeNowPlayingPayload,
  sanitizeTimedMetadataPayload,
  validatePlaybackCommand
} from './musicService.ts'
import { normalizeSidraPrefs } from '../../main/services/sidraPrefs.ts'
import { detectSidraRuntimeCapabilities } from '../../main/services/sidraRuntime.ts'
import {
  buildSidraAuthFrameScript,
  buildSidraMusicKitHookScript,
  buildSidraNavBarScript,
  SIDRA_FAST_PLAYLIST_QUEUE_SCRIPT,
  SIDRA_PASSKEY_CONTAINER_SELECTORS
} from '../../main/services/sidraScripts.ts'
import { DEFAULT_SIDRA_PREFS } from '../../types/sidra.ts'

test('isAllowedNavigationUrl and isAllowedServiceUrl enforce strict Apple HTTPS hosts', () => {
  assert.equal(isAllowedNavigationUrl('https://music.apple.com/us/new'), true)
  assert.equal(isAllowedNavigationUrl('https://classical.music.apple.com/us'), true)
  assert.equal(isAllowedNavigationUrl('https://auth.music.apple.com/sign-in'), true)
  assert.equal(isAllowedNavigationUrl('https://idmsa.apple.com/appleauth'), true)
  assert.equal(isAllowedNavigationUrl('http://music.apple.com/us/new'), false)
  assert.equal(isAllowedNavigationUrl('https://evil.music.apple.com/us'), false)
  assert.equal(isAllowedNavigationUrl('https://music.apple.com.evil.com/us'), false)
  assert.equal(isAllowedNavigationUrl('javascript:alert(1)'), false)
  assert.equal(isAllowedNavigationUrl(''), false)

  assert.equal(isAllowedServiceUrl('https://music.apple.com/us/song/123'), true)
  assert.equal(isAllowedServiceUrl('https://auth.music.apple.com/sign-in'), false)
  assert.equal(isAllowedServiceUrl('https://user:pass@music.apple.com/us'), false)
})

test('buildChromeUserAgent produces platform-accurate Chrome UA without Electron token', () => {
  const winUa = buildChromeUserAgent('win32', '142.0.7444.100')
  assert.match(winUa, /Windows NT 10\.0; Win64; x64/)
  assert.match(winUa, /Chrome\/142\.0\.0\.0/)
  assert.doesNotMatch(winUa, /Electron/i)

  const macUa = buildChromeUserAgent('darwin', '140.0.1.2')
  assert.match(macUa, /Macintosh; Intel Mac OS X 10_15_7/)
  assert.match(macUa, /Chrome\/140\.0\.0\.0/)

  const linuxUa = buildChromeUserAgent('linux', '139.0.0.0')
  assert.match(linuxUa, /X11; Linux x86_64/)
  assert.match(linuxUa, /Chrome\/139\.0\.0\.0/)
})

test('storefront extraction, relative path tracking, and launch URL building work for music and classical', () => {
  assert.deepEqual(extractStorefrontFromUrl('https://music.apple.com/gb/home?l=en-GB'), {
    serviceId: 'music',
    storefront: 'gb',
    language: 'en-GB'
  })
  assert.equal(extractStorefrontFromUrl('https://music.apple.com/invalid/home'), null)
  assert.equal(extractStorefrontFromUrl('https://example.com/us/home'), null)

  assert.deepEqual(extractRelativeServicePath('https://classical.music.apple.com/us'), {
    serviceId: 'classical',
    path: ''
  })
  assert.equal(extractRelativeServicePath('https://music.apple.com/us'), null)
  assert.deepEqual(extractRelativeServicePath('https://music.apple.com/us/search?term=bach'), {
    serviceId: 'music',
    path: 'search?term=bach'
  })

  assert.equal(
    buildServiceLaunchUrl({ serviceId: 'music', storefront: 'jp', startPageId: 'radio', language: 'ja' }),
    'https://music.apple.com/jp/radio?l=ja'
  )
  assert.equal(
    buildServiceLaunchUrl({ serviceId: 'classical', storefront: 'us', startPageId: 'last', lastPath: '' }),
    'https://classical.music.apple.com/us'
  )
  assert.equal(buildSongUrl('apple_music://1544494493', 'gb'), 'https://music.apple.com/gb/song/1544494493')
  assert.equal(buildSongUrl('bad/id?x=1', 'us'), null)
  assert.equal(buildSongUrl('../../../etc/passwd', 'us'), null)
})

test('payload sanitizers drop invalid fields and block unsafe URLs and prototype keys', () => {
  assert.equal(isAllowedArtworkUrl('https://is1-ssl.mzstatic.com/image/thumb/a.jpg'), true)
  assert.equal(isAllowedArtworkUrl('https://mzstatic.com/a.jpg'), true)
  assert.equal(isAllowedArtworkUrl('http://mzstatic.com/a.jpg'), false)
  assert.equal(isAllowedArtworkUrl('https://evil.com/a.jpg'), false)

  const parsed = JSON.parse(`{
    "occurrenceId": "d1_i1_o4",
    "name": "Track Name",
    "artistName": "Artist",
    "artworkUrl": "https://evil.com/x.jpg",
    "url": "https://evil.com/song",
    "durationInMillis": 180000,
    "sourceHost": "music.apple.com",
    "__proto__": { "polluted": true }
  }`)
  const clean = sanitizeNowPlayingPayload(parsed)
  assert.ok(clean)
  assert.equal(clean.name, 'Track Name')
  assert.equal(clean.artworkUrl, undefined)
  assert.equal(clean.url, undefined)
  assert.equal(Object.prototype.hasOwnProperty.call(clean, '__proto__'), false)

  assert.equal(
    sanitizeTimedMetadataPayload({
      name: 'Radio Song',
      artistName: 'Performer',
      trackId: '123',
      playParams: { catalogId: '123', kind: 'song' }
    })?.name,
    'Radio Song'
  )
  assert.equal(
    sanitizeTimedMetadataPayload({
      name: 'Bad\u0000Song',
      artistName: 'Performer'
    }),
    null
  )
  assert.equal(
    sanitizeTimedMetadataPayload({
      name: 'Song',
      artistName: 'Performer',
      trackId: '123',
      playParams: { catalogId: '999', kind: 'song' }
    }),
    null
  )

  assert.deepEqual(
    sanitizeCapabilitiesPayload({ canPlay: true, canPause: true, canSeek: null, durationUs: 1000 }),
    { canPlay: true, canPause: true, canSeek: null, durationUs: 1000 }
  )
  assert.equal(sanitizeCapabilitiesPayload({ canPlay: true }), null)
})

test('validatePlaybackCommand strictly enforces command channels and argument bounds', () => {
  assert.deepEqual(validatePlaybackCommand('player:playPause', []), { channel: 'player:playPause', args: [] })
  assert.deepEqual(validatePlaybackCommand('player:seek', [42.5]), { channel: 'player:seek', args: [42.5] })
  assert.equal(validatePlaybackCommand('player:seek', [-1]), null)
  assert.deepEqual(validatePlaybackCommand('player:setVolume', [0.75]), { channel: 'player:setVolume', args: [0.75] })
  assert.equal(validatePlaybackCommand('player:setVolume', [1.5]), null)
  assert.equal(validatePlaybackCommand('player:setRepeat', [3]), null)
  assert.equal(validatePlaybackCommand('player:setShuffle', [2]), null)
  assert.deepEqual(
    validatePlaybackCommand('player:openUri', ['https://music.apple.com/us/song/123']),
    { channel: 'player:openUri', args: ['https://music.apple.com/us/song/123'] }
  )
  assert.equal(validatePlaybackCommand('player:openUri', ['https://evil.com/song']), null)
  assert.equal(validatePlaybackCommand('player:unknown', []), null)
})

test('normalizeSidraPrefs validates service, storefront, start page, and zoom factor', () => {
  assert.deepEqual(normalizeSidraPrefs(null), DEFAULT_SIDRA_PREFS)
  const prefs = normalizeSidraPrefs({
    service: 'classical',
    storefront: 'de',
    startPageClassical: 'browse',
    startPageMusic: 'invalid',
    zoomFactor: 3,
    fastPlaylistQueue: false
  })
  assert.equal(prefs.service, 'classical')
  assert.equal(prefs.storefront, 'de')
  assert.equal(prefs.startPageClassical, 'browse')
  assert.equal(prefs.startPageMusic, 'new')
  assert.equal(prefs.zoomFactor, 1.5)
  assert.equal(prefs.fastPlaylistQueue, false)
})

test('detectSidraRuntimeCapabilities honestly distinguishes stock Electron from signed CastLabs Electron', () => {
  const stock = detectSidraRuntimeCapabilities({
    electronVersion: '43.7.0',
    chromeVersion: '146.0.0.0',
    platform: 'win32',
    components: null,
    vmpStatus: { signed: true }
  })
  assert.equal(stock.isCastLabsElectron, false)
  assert.equal(stock.widevineAvailable, false)
  assert.equal(stock.vmpSigned, false)
  assert.equal(stock.webPlayerLosslessEligible, false)
  assert.equal(stock.dolbyAtmosSupported, false)
  assert.equal(stock.losslessFormatLabel, 'ALAC 16-bit/44.1-48 kHz')

  const unsignedCastLabs = detectSidraRuntimeCapabilities({
    electronVersion: '45.5.0+wvcus',
    chromeVersion: '148.0.0.0',
    platform: 'win32',
    components: {
      whenReady: async () => {},
      status: () => ({
        widevine: { title: 'Widevine Content Decryption Module', version: '4.10.2891.0', status: 'ready' }
      })
    },
    vmpStatus: null
  })
  assert.equal(unsignedCastLabs.isCastLabsElectron, true)
  assert.equal(unsignedCastLabs.widevineAvailable, true)
  assert.equal(unsignedCastLabs.vmpSigned, false)
  assert.equal(unsignedCastLabs.webPlayerLosslessEligible, false)
  assert.equal(unsignedCastLabs.dolbyAtmosSupported, false)

  const signedCastLabs = detectSidraRuntimeCapabilities({
    electronVersion: '45.5.0+wvcus',
    chromeVersion: '148.0.0.0',
    platform: 'win32',
    components: {
      whenReady: async () => {},
      status: () => ({
        widevine: { title: 'Widevine Content Decryption Module', version: '4.10.2891.0', status: 'ready' }
      })
    },
    vmpStatus: { signed: true }
  })
  assert.equal(signedCastLabs.webPlayerLosslessEligible, true)
  assert.equal(signedCastLabs.dolbyAtmosSupported, false)
  assert.match(signedCastLabs.audioQualitySummary, /Dolby Atmos is not supported/i)
})

test('Sidra injected scripts use safe auth selectors, enforce postMessage origin, support queue disable, and parse cleanly', () => {
  assert.ok(SIDRA_PASSKEY_CONTAINER_SELECTORS.includes('[class*="passkey-option" i]'))
  assert.ok(SIDRA_PASSKEY_CONTAINER_SELECTORS.includes('[class*="iphone-signin" i]'))
  assert.ok(SIDRA_PASSKEY_CONTAINER_SELECTORS.includes('[data-testid*="passkey" i][role="group"]'))

  const authScript = buildSidraAuthFrameScript()
  assert.match(authScript, /button\[data-component-name\*=\\"iphone\\" i\]/)
  assert.match(authScript, /button\[aria-label\*=\\"passkey\\" i\]/)
  assert.doesNotMatch(authScript, /"css":"[^"]*\[data-test\*=\\"passkey\\" i\]/)
  assert.doesNotMatch(authScript, /"css":"[^"]*\[data-testid\*=\\"passkey\\" i\]\s*\{/)

  const hookScript = buildSidraMusicKitHookScript(3, ['music.apple.com', 'classical.music.apple.com'])
  assert.match(hookScript, /event\.origin !== window\.location\.origin/)

  const navScript = buildSidraNavBarScript()
  assert.match(SIDRA_FAST_PLAYLIST_QUEUE_SCRIPT, /window\.__sidraFastQueueDisabled/)

  for (const script of [authScript, hookScript, navScript, SIDRA_FAST_PLAYLIST_QUEUE_SCRIPT]) {
    assert.doesNotThrow(() => new Function(script))
  }
})
