import { describeError, isAbortError } from './types'
import type { PoolFetch, PoolFetchInit } from './types'

export type HttpOutcome<T> =
  | { kind: 'ok'; status: number; body: T }
  | { kind: 'http_error'; status: number }
  | { kind: 'invalid_payload' }
  | { kind: 'aborted' }
  | { kind: 'network_error'; message: string }

export async function requestJson(
  fetchImpl: PoolFetch,
  url: string,
  init: PoolFetchInit
): Promise<HttpOutcome<unknown>> {
  try {
    const response = await fetchImpl(url, init)
    if (!response.ok) return { kind: 'http_error', status: response.status }
    try {
      return { kind: 'ok', status: response.status, body: await response.json() }
    } catch {
      return { kind: 'invalid_payload' }
    }
  } catch (error) {
    if (isAbortError(error) || init.signal?.aborted) return { kind: 'aborted' }
    return { kind: 'network_error', message: describeError(error) }
  }
}

export async function requestText(
  fetchImpl: PoolFetch,
  url: string,
  init: PoolFetchInit
): Promise<HttpOutcome<string>> {
  try {
    const response = await fetchImpl(url, init)
    if (!response.ok) return { kind: 'http_error', status: response.status }
    try {
      return { kind: 'ok', status: response.status, body: await response.text() }
    } catch {
      return { kind: 'invalid_payload' }
    }
  } catch (error) {
    if (isAbortError(error) || init.signal?.aborted) return { kind: 'aborted' }
    return { kind: 'network_error', message: describeError(error) }
  }
}

export function isTransientStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500
}
