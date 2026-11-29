import { strict as assert } from 'node:assert'
import test from 'node:test'

const storageValues = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (key: string) => storageValues.get(key) ?? null,
    setItem: (key: string, value: string) => storageValues.set(key, value),
    removeItem: (key: string) => storageValues.delete(key),
    clear: () => storageValues.clear()
  }
})

let mockAppleMusicAuthResult = { authenticated: true, mediaUserToken: 'test-mut-token-1234567890', developerToken: 'test-dev-jwt-9876543210' }
let mockMatchResult = { matched: true, appleMusicId: '12345', audioTraits: ['lossless', 'atmos'], hasLossless: true, hasHires: false, hasAtmos: true }
let mockYtmAuthResult = { authenticated: true, sapisid: 'test-sapisid-val', oauthToken: 'test-oauth' }

Object.defineProperty(globalThis, 'window', {
  configurable: true,
  value: {
    electronAPI: {
      appleMusicAuth: async (_params: any) => mockAppleMusicAuthResult,
      appleMusicStatus: async () => mockAppleMusicAuthResult,
      appleMusicDisconnect: async () => ({ authenticated: false, mediaUserToken: null, developerToken: null }),
      appleMusicLoginWindow: async () => mockAppleMusicAuthResult,
      appleMusicMatch: async (_track: any) => mockMatchResult,
      youtubeMusicAuth: async (_params: any) => mockYtmAuthResult,
      youtubeMusicStatus: async () => mockYtmAuthResult,
      youtubeMusicDisconnect: async () => ({ authenticated: false, sapisid: null }),
      library: {
        getTracks: async () => [
          { id: 1, title: 'Track 1', artist: 'Artist A', album: 'Album A' },
          { id: 2, title: 'Track 2', artist: 'Artist B', album: 'Album B' }
        ]
      }
    }
  }
})

const {
  summarizeToken,
  parseTokenExpiry,
  useStreamingAccountsStore
} = await import('./streamingAccountsStore.ts')

test('summarizeToken shortens long tokens and preserves short ones', () => {
  assert.equal(summarizeToken(null), 'None')
  assert.equal(summarizeToken(''), 'None')
  assert.equal(summarizeToken('short'), 'short')
  assert.equal(summarizeToken('abcdefghijklmnop'), 'abcdefghijklmnop')
  assert.equal(summarizeToken('1234567890abcdef1234567890'), '12345678...567890')
})

test('parseTokenExpiry extracts expiry date from JWT tokens', () => {
  assert.equal(parseTokenExpiry(null), null)
  assert.equal(parseTokenExpiry('not-a-jwt'), null)
  const payload = Buffer.from(JSON.stringify({ exp: 1893456000 })).toString('base64url')
  const mockJwt = `header.${payload}.sig`
  const result = parseTokenExpiry(mockJwt)
  assert.ok(result)
})

test('useStreamingAccountsStore connects, summarizes, and disconnects Apple Music', async () => {
  storageValues.clear()
  const store = useStreamingAccountsStore.getState()
  await store.disconnectAppleMusic()

  assert.equal(useStreamingAccountsStore.getState().appleMusicConnected, false)
  assert.equal(useStreamingAccountsStore.getState().appleMusicMut, null)

  const success = await store.connectAppleMusic()
  assert.equal(success, true)
  assert.equal(useStreamingAccountsStore.getState().appleMusicConnected, true)
  assert.equal(useStreamingAccountsStore.getState().appleMusicMut, 'test-mut-token-1234567890')
  assert.equal(storageValues.get('astra-apple-music-mut-v1'), 'test-mut-token-1234567890')

  await store.disconnectAppleMusic()
  assert.equal(useStreamingAccountsStore.getState().appleMusicConnected, false)
  assert.equal(useStreamingAccountsStore.getState().appleMusicMut, null)
  assert.equal(storageValues.has('astra-apple-music-mut-v1'), false)
})

test('useStreamingAccountsStore matches library tracks and tallies audio tiers', async () => {
  const store = useStreamingAccountsStore.getState()
  await store.matchLibrary()

  const matchState = useStreamingAccountsStore.getState().matchState
  assert.equal(matchState.status, 'complete')
  assert.equal(matchState.total, 2)
  assert.equal(matchState.matched, 2)
  assert.equal(matchState.losslessCount, 2)
  assert.equal(matchState.atmosCount, 2)
})

test('useStreamingAccountsStore connects and disconnects YouTube Music', async () => {
  storageValues.clear()
  const store = useStreamingAccountsStore.getState()
  await store.disconnectYouTubeMusic()

  assert.equal(useStreamingAccountsStore.getState().youtubeMusicConnected, false)

  const success = await store.connectYouTubeMusic('SAPISID=mock-session-cookie')
  assert.equal(success, true)
  assert.equal(useStreamingAccountsStore.getState().youtubeMusicConnected, true)
  assert.equal(useStreamingAccountsStore.getState().youtubeMusicSapisid, 'test-sapisid-val')

  await store.disconnectYouTubeMusic()
  assert.equal(useStreamingAccountsStore.getState().youtubeMusicConnected, false)
  assert.equal(useStreamingAccountsStore.getState().youtubeMusicSapisid, null)
})
