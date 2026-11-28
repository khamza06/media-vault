// Shared product capability policy. Safe for UI imports: no credentials or transport.
export type Provider = 'anilist' | 'jikan' | 'shikimori' | 'kitsu' | 'tmdb' | 'openlibrary' | 'wikidata' | 'unknown'
export type ProviderOperation = 'search' | 'details' | 'exact-lookup' | 'enrichment' | 'refresh' | 'relations' | 'recommendations' | 'schedule' | 'user-import' | 'page-identification'

// No environment flag can enable a denied provider. Server transport enforces this
// same policy independently of whether a control is shown in the browser.
const permittedOperations: Readonly<Record<Provider, readonly ProviderOperation[]>> = {
  anilist: [], jikan: [], shikimori: [], kitsu: [], unknown: [],
  tmdb: ['search', 'details', 'exact-lookup', 'recommendations'], openlibrary: [], wikidata: ['search', 'details'],
}

export function normalizeProvider(value: string): Provider {
  const source = value.trim().toLowerCase()
  if (source === 'myanimelist') return 'jikan'
  if (source === 'anilist-mal') return 'anilist'
  return Object.hasOwn(permittedOperations, source) ? source as Provider : 'unknown'
}

export function providerAccessAllowed(provider: string, operation: ProviderOperation): boolean {
  return permittedOperations[normalizeProvider(provider)].includes(operation)
}

export function providerOperationAvailable(operation: ProviderOperation): boolean {
  return Object.keys(permittedOperations).some(provider => providerAccessAllowed(provider, operation))
}

export function primaryCatalogProvider(type: string): Provider {
  return type === 'book' ? 'openlibrary' : type === 'movie' || type === 'series' ? 'tmdb' : 'anilist'
}
