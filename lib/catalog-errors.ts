export type WikidataErrorCode = 'wikidata-unavailable' | 'wikidata-unconfigured' | 'wikidata-rate-limited' | 'wikidata-busy' | 'wikidata-invalid-query' | 'wikidata-worker-auth' | 'wikidata-rpc' | 'wikidata-timeout' | 'wikidata-upstream' | 'wikidata-network' | 'wikidata-cancelled' | 'catalog-unauthorized'
const messages: Record<WikidataErrorCode, string> = {
  'wikidata-unavailable': 'Catalog search is temporarily unavailable. Try again or add a title manually.',
  'wikidata-unconfigured': 'Catalog access is not configured. You can still add titles manually.',
  'wikidata-rate-limited': 'The search limit has been reached. Wait before searching again.',
  'wikidata-busy': 'Another search is still running. Please wait before trying again.',
  'wikidata-invalid-query': 'Enter a media title without URLs, email addresses or private details.',
  'wikidata-worker-auth': 'Catalog access could not be verified. Please try later or add a title manually.',
  'wikidata-rpc': 'Catalog access could not be checked. Please try again later.',
  'wikidata-timeout': 'Wikidata took too long to respond. Try again or add a title manually.',
  'wikidata-upstream': 'Wikidata could not complete the search. Try again later or add a title manually.',
  'wikidata-network': 'Could not connect to Wikidata. Please try again later.',
  'wikidata-cancelled': 'Search cancelled.',
  'catalog-unauthorized': 'Your session has expired. Sign in again to search.',
}
export class WikidataDiscoveryError extends Error {
  constructor(readonly code: WikidataErrorCode, readonly retryAfter = 0) {
    super(messages[code]); this.name = 'WikidataDiscoveryError'
  }
}
export function wikidataErrorStatus(code: WikidataErrorCode) {
  if (code === 'catalog-unauthorized') return 401
  if (code === 'wikidata-invalid-query') return 400
  if (code === 'wikidata-rate-limited') return 429
  if (code === 'wikidata-timeout') return 504
  if (code === 'wikidata-upstream' || code === 'wikidata-network') return 502
  if (code === 'wikidata-cancelled') return 499
  return 503
}
