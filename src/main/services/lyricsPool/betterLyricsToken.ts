import { requestText } from './http'
import { defaultPoolFetch } from './types'
import type { PoolFetch } from './types'

export const BETTER_LYRICS_API_BASE_URL = 'https://lyrics-api.boidu.dev'
export const BETTER_LYRICS_TOKEN_PATH = '/token'
export const BETTER_LYRICS_TOKEN_DEFAULT_TTL_MS = 10 * 60_000

export interface BetterLyricsTokenManagerOptions {
  endpoint?: string
  staticToken?: string | null
  fetch?: PoolFetch
  now?: () => number
  timeoutMs?: number
}

export type BetterLyricsTokenResult =
  | { kind: 'token'; value: string }
  | { kind: 'none' }
  | { kind: 'failed'; message: string }

function parseTokenBody(body: string): { value: string; ttlMs: number } | null {
  const trimmed = body.trim()
  if (!trimmed) return null
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>
      const value = [parsed.token, parsed.access_token, parsed.cf_token].find(
        (candidate): candidate is string => typeof candidate === 'string' && candidate.length > 0
      )
      if (!value) return null
      const seconds = typeof parsed.expires_in === 'number' && parsed.expires_in > 0 ? parsed.expires_in : null
      return { value, ttlMs: seconds ? seconds * 1_000 : BETTER_LYRICS_TOKEN_DEFAULT_TTL_MS }
    } catch {
      return null
    }
  }
  return { value: trimmed, ttlMs: BETTER_LYRICS_TOKEN_DEFAULT_TTL_MS }
}

export class BetterLyricsTokenManager {
  private readonly endpoint: string
  private readonly staticToken: string | null
  private readonly fetchImpl: PoolFetch
  private readonly now: () => number
  private readonly timeoutMs: number
  private cached: { value: string; expiresAt: number } | null = null
  private noneExpiresAt = 0
  private pending: Promise<BetterLyricsTokenResult> | null = null

  constructor(options: BetterLyricsTokenManagerOptions = {}) {
    this.endpoint = options.endpoint ?? `${BETTER_LYRICS_API_BASE_URL}${BETTER_LYRICS_TOKEN_PATH}`
    this.staticToken = options.staticToken?.trim() || null
    this.fetchImpl = options.fetch ?? defaultPoolFetch
    this.now = options.now ?? Date.now
    this.timeoutMs = options.timeoutMs ?? 3_000
  }

  invalidate(): void {
    this.cached = null
    this.noneExpiresAt = 0
  }

  peek(): BetterLyricsTokenResult | null {
    if (this.staticToken) return { kind: 'token', value: this.staticToken }
    const currentNow = this.now()
    if (this.cached && this.cached.expiresAt > currentNow) {
      return { kind: 'token', value: this.cached.value }
    }
    if (this.noneExpiresAt > currentNow) {
      return { kind: 'none' }
    }
    return null
  }

  async get(forceRefresh = false): Promise<BetterLyricsTokenResult> {
    if (this.staticToken) return { kind: 'token', value: this.staticToken }
    if (!forceRefresh) {
      const cached = this.peek()
      if (cached) return cached
    }
    this.pending ??= this.refresh().finally(() => {
      this.pending = null
    })
    return this.pending
  }

  private async refresh(): Promise<BetterLyricsTokenResult> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.timeoutMs)
    try {
      const response = await requestText(this.fetchImpl, this.endpoint, {
        signal: controller.signal,
        headers: { Accept: 'application/json, text/plain' }
      })
      if (response.kind === 'http_error') {
        if (response.status === 404) {
          this.noneExpiresAt = this.now() + BETTER_LYRICS_TOKEN_DEFAULT_TTL_MS
          return { kind: 'none' }
        }
        return { kind: 'failed', message: `Token endpoint responded with ${response.status}` }
      }
      if (response.kind === 'aborted') return { kind: 'failed', message: 'Token request timed out' }
      if (response.kind === 'network_error') return { kind: 'failed', message: response.message }
      if (response.kind === 'invalid_payload') return { kind: 'failed', message: 'Token response was unreadable' }
      const parsed = parseTokenBody(response.body)
      if (!parsed) return { kind: 'failed', message: 'Token response did not contain a token' }
      this.noneExpiresAt = 0
      this.cached = { value: parsed.value, expiresAt: this.now() + parsed.ttlMs }
      return { kind: 'token', value: parsed.value }
    } finally {
      clearTimeout(timer)
    }
  }
}
