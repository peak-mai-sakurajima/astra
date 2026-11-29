import { URL } from 'node:url'

export interface NetworkStreamOptions {
  rangeStart?: number
  rangeEnd?: number
  headers?: Record<string, string>
  signal?: AbortSignal
  timeoutMs?: number
}

export interface NetworkStreamResult {
  response: Response
  status: number
  contentLength: number | null
  acceptRanges: boolean
  mimeType: string
  url: string
}

export function isHttpUrl(candidate: unknown): boolean {
  if (typeof candidate !== 'string') return false
  const trimmed = candidate.trim().replace(/^network:\/\/+/, '')
  return trimmed.startsWith('http://') || trimmed.startsWith('https://')
}

export async function fetchNetworkAudioResponse(
  streamUrl: string,
  options: NetworkStreamOptions = {}
): Promise<NetworkStreamResult> {
  if (!streamUrl || typeof streamUrl !== 'string') {
    throw new Error('Invalid network stream URL provided.')
  }

  let normalizedUrl = streamUrl.trim()
  if (normalizedUrl.startsWith('network://')) {
    normalizedUrl = normalizedUrl.replace(/^network:\/\/+/, '')
  }
  new URL(normalizedUrl) // validates URL format

  const headers: Record<string, string> = {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    Accept: '*/*',
    ...(options.headers || {})
  }

  if (typeof options.rangeStart === 'number' && Number.isFinite(options.rangeStart)) {
    const start = Math.max(0, Math.floor(options.rangeStart))
    const end = typeof options.rangeEnd === 'number' && Number.isFinite(options.rangeEnd)
      ? Math.max(start, Math.floor(options.rangeEnd))
      : ''
    headers.Range = `bytes=${start}-${end}`
  }

  const response = await fetch(normalizedUrl, {
    method: 'GET',
    headers,
    signal: options.signal
  })

  if (!response.ok && response.status !== 206) {
    throw new Error(`Network audio stream request failed with HTTP ${response.status} (${response.statusText}).`)
  }

  const contentLengthHeader = response.headers.get('content-length')
  const parsedLength = contentLengthHeader ? Number.parseInt(contentLengthHeader, 10) : Number.NaN
  const contentLength = Number.isFinite(parsedLength) && parsedLength > 0 ? parsedLength : null

  const acceptRanges = response.headers.get('accept-ranges') === 'bytes' || response.status === 206
  const mimeType = response.headers.get('content-type') || 'audio/mpeg'

  return {
    response,
    status: response.status,
    contentLength,
    acceptRanges,
    mimeType,
    url: normalizedUrl
  }
}
