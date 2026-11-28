import 'server-only'
import { wikidataRequestInScope, wikidataUserAgent } from './wikidata-request-policy'
import { normalizeProvider, providerAccessAllowed, type Provider, type ProviderOperation } from './provider-capabilities'
export { normalizeProvider, providerAccessAllowed, type Provider, type ProviderOperation } from './provider-capabilities'

export class ProviderPolicyError extends Error {
  readonly code = 'provider-policy-disabled'
  readonly provider: Provider
  constructor(provider: string, readonly operation: ProviderOperation) {
    const normalized = normalizeProvider(provider)
    super(`${normalized === 'unknown' ? 'This provider' : normalized === 'jikan' ? 'Jikan (discontinued)' : normalized} access is disabled by provider policy. You can still add and track media manually.`)
    this.name = 'ProviderPolicyError'
    this.provider = normalized
  }
}

export function assertProviderAccess(provider: string, operation: ProviderOperation) {
  if (!providerAccessAllowed(provider, operation)) throw new ProviderPolicyError(provider, operation)
}

export function providerForUrl(input: string | URL): Provider {
  let url: URL
  try { url = new URL(input) } catch { return 'unknown' }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return 'unknown'
  switch (url.hostname) {
    case 'api.themoviedb.org': return url.pathname.startsWith('/3/') ? 'tmdb' : 'unknown'
    case 'openlibrary.org': return 'openlibrary'
    case 'www.wikidata.org': return 'wikidata'
    case 'graphql.anilist.co': case 'anilist.co': case 'www.anilist.co': return 'anilist'
    case 'api.jikan.moe': case 'myanimelist.net': case 'www.myanimelist.net': return 'jikan'
    case 'shikimori.one': case 'shikimori.me': case 'shikimori.io': return 'shikimori'
    case 'kitsu.io': case 'kitsu.app': return 'kitsu'
    default: return 'unknown'
  }
}

// This must remain outside fetch/unstable_cache/use-cache: checks precede Next's fetch cache lookup.
// Redirects cannot escape the approved origin. The existing scope is read-only (GET/HEAD).
export async function providerRequest(input: string | URL, init?: RequestInit, operation: ProviderOperation = 'search') {
  const provider = providerForUrl(input)
  assertProviderAccess(provider, operation)
  const path = new URL(input).pathname
  const inScope = provider === 'tmdb'
    ? /^\/3\/(?:configuration|collection\/[1-9]\d*|search\/(?:movie|tv)|genre\/(?:movie|tv)\/list|discover\/(?:movie|tv)|(?:movie|tv)\/(?:popular|top_rated|upcoming|now_playing|on_the_air|airing_today|[1-9]\d*(?:\/(?:similar|recommendations|credits|videos|images|external_ids|season\/[0-9]{1,3}))?)|trending\/(?:movie|tv)\/week|find\/tt\d+)$/.test(path)
    : provider === 'wikidata' ? wikidataRequestInScope(new URL(input), operation)
    : provider === 'openlibrary' && /^(?:\/search\.json|\/works\/OL[1-9]\d*W\.json)$/.test(path)
  if (!inScope) throw new ProviderPolicyError(provider, operation)
  if (init?.method && !['GET', 'HEAD'].includes(init.method.toUpperCase())) throw new ProviderPolicyError(provider, operation)
  if (provider === 'wikidata') {
    if (init?.body) throw new ProviderPolicyError(provider, operation)
    return globalThis.fetch(input, { method: 'GET', signal: init?.signal, redirect: 'error', cache: 'no-store', credentials: 'omit',
      headers: { 'User-Agent': wikidataUserAgent(), Accept: 'application/json', 'Accept-Encoding': 'gzip, deflate' } })
  }
  if (provider === 'tmdb') {
    const token = process.env.TMDB_READ_ACCESS_TOKEN?.trim()
    if (!token) throw new Error('TMDB_READ_ACCESS_TOKEN is not configured.')
    const target = new URL(input)
    if (target.searchParams.has('api_key')) throw new ProviderPolicyError(provider, operation)
    const headers = new Headers(init?.headers)
    headers.set('Authorization', `Bearer ${token}`)
    headers.set('Accept', 'application/json')
    return globalThis.fetch(target, { ...init, headers, redirect: 'error', cache: 'no-store', credentials: 'omit' })
  }
  return globalThis.fetch(input, { ...init, redirect: 'error' })
}
