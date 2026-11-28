import type { CatalogSearchPage, CatalogSearchSource } from './catalog-types'
import type { CatalogSearchType } from './search-safety'

export type CatalogPageRequest = {
  query: string
  type: CatalogSearchType
  source: CatalogSearchSource
  metadataLanguage?: import('./metadata-language').MetadataLanguage
  discoveryLanguage?: import('./wikidata-facts').WikidataLanguage
  page: number
  bookWorkId?: string
}

export class CatalogSearchError extends Error {
  constructor(message: string, readonly code?: string, readonly retryAfter?: number, readonly requestId?: string) {
    super(message)
    this.name = 'CatalogSearchError'
  }
}

export function parseRetryAfter(value: string | null, now = Date.now()): number | undefined {
  if (!value) return undefined
  const seconds = /^\s*(\d+)\s*$/.exec(value)
  const milliseconds = seconds ? Number(seconds[1]) * 1000 : Date.parse(value) - now
  if (!Number.isFinite(milliseconds) || milliseconds <= 0) return undefined
  return Math.min(86_400, Math.ceil(milliseconds / 1000))
}

export async function fetchCatalogPage(input: CatalogPageRequest, signal: AbortSignal): Promise<CatalogSearchPage> {
  let response: Response
  try {
    response = await fetch('/api/catalog-search', {
      method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...input, mode: 'full' }),
    })
  } catch (cause) {
    if (signal.aborted) throw cause
    throw new CatalogSearchError('Your connection was interrupted. Check your connection and try again.', 'catalog-network')
  }

  if (!response.ok) {
    const failure: unknown = await response.json().catch(() => null)
    const payload = failure && typeof failure === 'object' ? failure as {error?:unknown;code?:unknown} : null
    throw new CatalogSearchError(typeof payload?.error === 'string' ? payload.error : 'Search is unavailable. Try again or choose another source.', typeof payload?.code === 'string' ? payload.code : undefined, parseRetryAfter(response.headers.get('Retry-After')), response.headers.get('X-Catalog-Request-Id') ?? undefined)
  }
  try {
    const payload = await response.json() as CatalogSearchPage
    if (!Array.isArray(payload?.data)) throw new Error('Invalid response')
    return payload
  } catch { throw new CatalogSearchError('The search response could not be read. Please try again.', 'catalog-response') }
}
