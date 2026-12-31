import { requestJson, isTransientStatus } from './http'
import type { HttpOutcome } from './http'
import type { PoolFetch } from './types'

export type InnertubeClient = 'ANDROID' | 'WEB_REMIX'

const CLIENTS: Record<InnertubeClient, {
  origin: string
  host: string
  userAgent: string
  context: Record<string, unknown>
  clientId: string
}> = {
  ANDROID: {
    origin: 'https://www.youtube.com',
    host: 'https://www.youtube.com',
    userAgent: 'com.google.android.youtube/19.09.37 (Linux; U; Android 11) gzip',
    clientId: '3',
    context: {
      client: {
        clientName: 'ANDROID',
        clientVersion: '19.09.37',
        androidSdkVersion: 30,
        hl: 'en',
        gl: 'US'
      }
    }
  },
  WEB_REMIX: {
    origin: 'https://music.youtube.com',
    host: 'https://music.youtube.com',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    clientId: '67',
    context: {
      client: {
        clientName: 'WEB_REMIX',
        clientVersion: '1.20240724.01.00',
        hl: 'en',
        gl: 'US'
      }
    }
  }
}

export async function callInnertube(
  fetchImpl: PoolFetch,
  client: InnertubeClient,
  endpoint: 'player' | 'next' | 'browse' | 'search',
  payload: Record<string, unknown>,
  signal: AbortSignal
): Promise<HttpOutcome<unknown>> {
  const config = CLIENTS[client]
  return requestJson(fetchImpl, `${config.host}/youtubei/v1/${endpoint}?prettyPrint=false`, {
    method: 'POST',
    signal,
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Origin: config.origin,
      'User-Agent': config.userAgent,
      'X-YouTube-Client-Name': config.clientId
    },
    body: JSON.stringify({ context: config.context, ...payload })
  })
}

export function findNestedValue(root: unknown, key: string, depth = 0): unknown {
  if (depth > 24 || root === null || typeof root !== 'object') return undefined
  if (Array.isArray(root)) {
    for (const entry of root) {
      const found = findNestedValue(entry, key, depth + 1)
      if (found !== undefined) return found
    }
    return undefined
  }
  const record = root as Record<string, unknown>
  if (key in record) return record[key]
  for (const value of Object.values(record)) {
    const found = findNestedValue(value, key, depth + 1)
    if (found !== undefined) return found
  }
  return undefined
}

export function describeInnertubeFailure(outcome: HttpOutcome<unknown>): string | null {
  if (outcome.kind === 'network_error') return outcome.message
  if (outcome.kind === 'invalid_payload') return 'YouTube returned an unreadable response'
  if (outcome.kind === 'http_error' && isTransientStatus(outcome.status)) return `YouTube responded with ${outcome.status}`
  return null
}
