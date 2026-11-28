vi.mock('server-only', () => ({}))
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ getCurrentUser: vi.fn(), searchLocalBooks: vi.fn(), searchCatalogPage: vi.fn(), searchCatalogByMediaType: vi.fn(), getTmdbCandidateById: vi.fn(), searchLocalCatalog: vi.fn(), searchCatalogDiscovery: vi.fn(), searchWikidataCatalog: vi.fn() }))
vi.mock('../lib/auth/dal', () => mocks)
vi.mock('../lib/supabase/server', () => ({ createSupabaseServerClient: vi.fn() }))
vi.mock('../lib/catalog-search', () => ({ ...mocks, isCatalogSearchProviderError: (error: unknown) => error instanceof Error && 'provider' in error }))
vi.mock('../lib/local-catalog', () => ({ searchLocalCatalog: mocks.searchLocalCatalog, LocalCatalogUnavailableError: class LocalCatalogUnavailableError extends Error { code = 'local-catalog-unavailable'; constructor() { super('Local catalog search is unavailable.') } } }))
vi.mock('../lib/book-catalog', async importOriginal => ({ ...await importOriginal<typeof import('../lib/book-catalog')>(), searchLocalBooks: mocks.searchLocalBooks }))
vi.mock('../lib/catalog-discovery', () => ({ searchCatalogDiscovery: mocks.searchCatalogDiscovery }))
vi.mock('../lib/wikidata-search', async () => ({...await import('../lib/catalog-errors'),searchWikidataCatalog:mocks.searchWikidataCatalog}))
vi.mock('../lib/metadata-language-server', () => ({ getRequestMetadataLanguage: async () => 'en' }))
import { POST as search } from '../app/api/catalog-search/route'
import { POST as details } from '../app/api/catalog-details/route'

function request(body: unknown) {
  const payload = body && typeof body === 'object' && !Array.isArray(body) ? { source: 'primary', ...body } : body
  return new Request('https://media-vault.app/api/catalog-search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  mocks.getCurrentUser.mockResolvedValue({ id: 'fixture-owner', accessToken: 'synthetic' })
  mocks.searchCatalogPage.mockResolvedValue({ data: [], page: 1, hasMore: false, provider: 'AniList' })
  mocks.searchCatalogByMediaType.mockResolvedValue([])
  mocks.searchLocalBooks.mockResolvedValue({ data: [], page: 1, hasMore: false, provider: 'Local' })
  mocks.searchLocalCatalog.mockResolvedValue({ data: [], page: 1, hasMore: false, provider: 'Local' })
  mocks.searchCatalogDiscovery.mockResolvedValue({ data: [], page: 1, hasMore: false, provider: 'Wikidata' })
  mocks.searchWikidataCatalog.mockResolvedValue({ data: [], page: 1, hasMore: false, provider: 'Wikidata' })
})

describe('catalog API validation', () => {
  it.each([
    [new Error('SYNTHETIC_PRIVATE_PROVIDER_DETAIL'), 503, null],
    [Object.assign(new Error('SYNTHETIC_PRIVATE_PROVIDER_DETAIL'), { status: 429, retryAfter: '17' }), 429, '17'],
    [Object.assign(new Error('SYNTHETIC_PRIVATE_PROVIDER_DETAIL'), { status: 429, retryAfter: 'bad\r\nheader' }), 429, null],
  ] as const)('handles details failure %# without leaking provider diagnostics', async (failure, status, retryAfter) => {
    mocks.getTmdbCandidateById.mockRejectedValue(failure)
    const response = await details(request({ id: 'tmdb:movie:123', type: 'movie' }))
    expect(response.status).toBe(status)
    expect(response.headers.get('Cache-Control')).toBe('private, no-store')
    expect(response.headers.get('Retry-After')).toBe(retryAfter)
    expect(JSON.stringify(await response.json())).not.toContain('SYNTHETIC_PRIVATE')
    expect(mocks.getTmdbCandidateById).toHaveBeenCalledTimes(1)
  })
  it.each([['Атака титанов','anime','ru'],['進撃','anime','ja'],['蟲師','manga','ja'],['나 혼자만 레벨업','manhwa','ko'],['長歌行','manhua','zh'],['Inception','movie','en']])('uses query script and catalog type for %s',async(query,type,language)=>{
    const response=await search(request({source:'wikidata',query,type,mode:'full'}))
    expect(response.status).toBe(200)
    expect(mocks.searchWikidataCatalog).toHaveBeenCalledWith(query,type,language,20, expect.objectContaining({signal:expect.any(AbortSignal),diagnostics:expect.any(Function)}))
  })
  it('keeps an explicit discovery language over the Cyrillic hint',async()=>{
    await search(request({source:'wikidata',query:'Атака титанов',type:'anime',mode:'full',discoveryLanguage:'en'}))
    expect(mocks.searchWikidataCatalog).toHaveBeenCalledWith('Атака титанов','anime','en',20, expect.objectContaining({signal:expect.any(AbortSignal),diagnostics:expect.any(Function)}))
  })

  it.each([['wikidata-rate-limited', 429, 12], ['wikidata-timeout', 504, 0], ['wikidata-upstream', 502, 0]] as const)(
    '%s leaves the same Anime query available locally', async (code, status, seconds) => {
      const { WikidataDiscoveryError } = await import('../lib/catalog-errors')
      const body = { query: '進撃', type: 'anime', mode: 'full' }
      mocks.searchWikidataCatalog.mockRejectedValueOnce(new WikidataDiscoveryError(code, seconds))
      const error = await search(request({ ...body, source: 'wikidata' }))
      expect(error.status).toBe(status)
      expect(error.headers.get('Retry-After')).toBe(seconds ? String(seconds) : null)
      expect(await error.json()).toMatchObject({ code })
      expect((await search(request({ ...body, source: 'local-only' }))).status).toBe(200)
      expect(mocks.searchWikidataCatalog).toHaveBeenCalledTimes(1)
      expect(mocks.searchLocalCatalog).toHaveBeenCalledWith('進撃', 'anime', 1, 20)
    },
  )

  it('keeps explicit local-only searches independent of Wikidata and the selected language',async()=>{
    const response=await search(request({source:'local-only',query:'Fixture',type:'book',mode:'full',discoveryLanguage:'ja'}))
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({provider:'Local',discovery:{mode:'local-only',language:'all',limited:false}})
    expect(mocks.searchLocalBooks).toHaveBeenCalledWith('synthetic','Fixture',1,20,'en',null,null)
    expect(mocks.searchLocalCatalog).toHaveBeenCalledWith('Fixture','book',1,20)
    expect(mocks.searchWikidataCatalog).not.toHaveBeenCalled()
    expect(mocks.searchCatalogDiscovery).not.toHaveBeenCalled()
  })
  it('checks normalized ISBNs locally, with no provider fallback even on a miss', async () => {
    const response = await search(request({ source: 'local', query: 'ISBN 0-306-40615-2', type: 'book', mode: 'full' }))
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ data: [], provider: 'Local' })
    expect(mocks.searchLocalBooks).toHaveBeenCalledWith('synthetic', 'ISBN 0-306-40615-2', 1, 20, 'en',
      { isbn10: '0306406152', isbn13: '9780306406157' }, null)
    expect(mocks.searchCatalogDiscovery).not.toHaveBeenCalled()
    expect(mocks.searchWikidataCatalog).not.toHaveBeenCalled()
  })
  it('keeps edition pagination on the authenticated local path', async () => {
    const bookWorkId = '8c702014-0a77-4409-9f92-077a3d793701'
    expect((await search(request({ source: 'local-only', type: 'book', mode: 'full', page: 2, bookWorkId }))).status).toBe(200)
    expect(mocks.searchLocalBooks).toHaveBeenCalledWith('synthetic', '', 2, 20, 'en', null, bookWorkId)
    expect((await search(request({ source: 'wikidata', type: 'book', mode: 'full', page: 1, bookWorkId }))).status).toBe(400)
  })
  it('rejects invalid ISBN checksums without requesting a catalog', async () => {
    const response = await search(request({ source: 'local', query: '9780306406150', type: 'book', mode: 'full' }))
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ code: 'invalid-isbn' })
    expect(mocks.searchLocalBooks).not.toHaveBeenCalled()
    expect(mocks.searchCatalogDiscovery).not.toHaveBeenCalled()
  })
  it('uses the existing work fallback for a title or author miss and reports provider failure', async () => {
    const query = 'Fixture Author'
    const valid = { source: 'local', query, type: 'book', mode: 'full' }
    expect((await search(request(valid))).status).toBe(200)
    expect(mocks.searchCatalogDiscovery).toHaveBeenCalledWith(query, 'book', 1, 20, 'en', expect.anything())
    const { WikidataDiscoveryError } = await import('../lib/catalog-errors')
    mocks.searchCatalogDiscovery.mockRejectedValueOnce(new WikidataDiscoveryError('wikidata-upstream'))
    expect((await search(request(valid))).status).toBe(502)
  })
  it('defaults omitted source to local suggestions and never contacts providers', async () => {
    const response = await search(new Request('http://localhost/api/catalog-search', { method: 'POST', body: JSON.stringify({ query: 'Fixture', type: 'anime' }) }))
    expect(response.status).toBe(200)
    expect(mocks.searchLocalCatalog).toHaveBeenCalledWith('Fixture', 'anime', 1, 5)
    expect(mocks.searchCatalogDiscovery).not.toHaveBeenCalled()
    expect(mocks.searchCatalogByMediaType).not.toHaveBeenCalled()
    expect(mocks.searchCatalogPage).not.toHaveBeenCalled()
  })
  it('uses local search for the default source, including empty results', async () => {
    const result = { data: [], page: 1, hasMore: false, provider: 'Local' }
    mocks.searchCatalogDiscovery.mockResolvedValue(result)
    const response = await search(request({ source: 'local', query: 'Fixture', type: 'movie', mode: 'full' }))
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({...result,discovery:{mode:'local-fallback',language:'en',limited:false}})
    expect(mocks.searchCatalogDiscovery).toHaveBeenCalledWith('Fixture', 'movie', 1, 20, 'en', expect.objectContaining({signal:expect.any(AbortSignal),diagnostics:expect.any(Function)}))
    expect(mocks.searchCatalogPage).not.toHaveBeenCalled()
  })
  it('returns 503 for local catalog failure without scheduling a provider fallback', async () => {
    mocks.searchCatalogDiscovery.mockRejectedValue(new (await import('../lib/local-catalog')).LocalCatalogUnavailableError())
    const response = await search(request({ source: 'local', query: 'Fixture', type: 'movie', mode: 'full' }))
    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({ code: 'local-catalog-unavailable', error: 'Local catalog search is unavailable.' })
    expect(mocks.searchCatalogByMediaType).not.toHaveBeenCalled()
    expect(mocks.searchCatalogPage).not.toHaveBeenCalled()
  })
  it.each(['anime', 'manga', 'manhwa', 'manhua'])('denies %s before routing or fallback scheduling', async type => {
    for (const mode of [undefined, 'full']) {
      const response = await search(request({ query: 'Fixture', type, mode }))
      expect(response.status).toBe(403)
      expect(await response.json()).toMatchObject({ code: 'provider-policy-disabled' })
    }
    expect(mocks.searchCatalogByMediaType).not.toHaveBeenCalled()
    expect(mocks.searchCatalogPage).not.toHaveBeenCalled()
  })
  it.each(['jikan', 'kitsu', 'shikimori'])('denies selected source %s even when the adapter is mocked to succeed', async source => {
    const response = await search(request({ query: 'Fixture', type: 'manga', mode: 'full', page: 2, source }))
    expect(response.status).toBe(403)
    expect(mocks.searchCatalogPage).not.toHaveBeenCalled()
    expect(mocks.searchWikidataCatalog).not.toHaveBeenCalled()
  })
  it('routes movie/TV primary search while keeping Open Library denied',async()=>{
    for(const type of ['movie','series']) {
      expect((await search(request({query:'Fixture',type}))).status).toBe(200)
      expect((await search(request({query:'Fixture',type,mode:'full',page:2}))).status).toBe(200)
    }
    expect((await search(request({query:'Fixture',type:'book'}))).status).toBe(403)
    expect(mocks.searchCatalogPage).toHaveBeenCalledTimes(2)
    expect(mocks.searchCatalogByMediaType).toHaveBeenCalledTimes(2)
  })
  it.each([null, [], 'bad'])('rejects malformed JSON shapes: %j', async (body) => {
    expect((await search(request(body))).status).toBe(400)
  })
  it.each([{ source: ['primary'] }, { source: 'unknown' }, { page: -1 }, { page: 1.5 }, { page: 501 }])('rejects invalid pagination/source: %j', async (extra) => {
    expect((await search(request({ query: 'naruto', type: 'anime', mode: 'full', ...extra }))).status).toBe(400)
    expect(mocks.searchCatalogPage).not.toHaveBeenCalled()
  })
  it('does not let a movie request target anime-only sources', async () => {
    expect((await search(request({ query: 'inception', type: 'movie', mode: 'full', source: 'jikan' }))).status).toBe(400)
  })
  it('returns helpful short-query copy without calling providers', async () => {
    const response = await search(request({ query: 'n', type: 'anime' }))
    expect(await response.json()).toMatchObject({ data: [], message: expect.stringContaining('2 characters') })
    expect(mocks.searchCatalogByMediaType).not.toHaveBeenCalled()
  })
  it('blocks guests for search and details', async () => {
    mocks.getCurrentUser.mockResolvedValue(null)
    expect((await search(request({ query: 'naruto', type: 'anime' }))).status).toBe(401)
    expect((await details(request({ id: 'tmdb:movie:1', type: 'movie' }))).status).toBe(401)
    expect(mocks.getTmdbCandidateById).not.toHaveBeenCalled()
  })
  it('returns a successful empty TMDB page independently from provider policy',async()=>{
    const response=await search(request({query:'Fixture',type:'movie',mode:'full'}))
    expect(response.status).toBe(200)
    expect(mocks.searchCatalogPage).toHaveBeenCalled()
  })
  it('does not accept an arbitrary URL as a detail lookup ID', async () => {
    expect((await details(request({ id: 'https://example.com/private', type: 'movie' }))).status).toBe(400)
    expect(mocks.getTmdbCandidateById).not.toHaveBeenCalled()
  })

  it('passes only safe discovery fields to Wikidata and accepts the five supported languages', async () => {
    const response = await search(request({ source: 'wikidata', query: 'Fixture', type: 'movie', mode: 'full', discoveryLanguage: 'ja', notes: 'private', email: 'operator@example.com', rating: 9, progress: 7 }))
    expect(response.status).toBe(200)
    expect(mocks.searchWikidataCatalog).toHaveBeenCalledWith('Fixture', 'movie', 'ja', 20, expect.objectContaining({signal:expect.any(AbortSignal),diagnostics:expect.any(Function)}))
    for (const language of ['ru', 'en', 'ja', 'ko', 'zh']) {
      const accepted = await search(request({ source: 'wikidata', mode: 'full', query: 'Fixture', type: 'movie', discoveryLanguage: language }))
      expect(accepted.status).toBe(200)
    }
    expect((await search(request({ source: 'wikidata', query: 'Fixture', type: 'movie', discoveryLanguage: 'de' }))).status).toBe(400)
    expect(mocks.searchWikidataCatalog).toHaveBeenCalledTimes(6)
  })

  it('returns a bounded retry response for Wikidata rate limits', async () => {
    mocks.searchWikidataCatalog.mockRejectedValue(new (await import('../lib/wikidata-search')).WikidataDiscoveryError('wikidata-rate-limited', 12))
    const response = await search(request({ source: 'wikidata', query: 'Fixture', type: 'movie', mode: 'full' }))
    expect(response.status).toBe(429)
    expect(response.headers.get('Retry-After')).toBe('12')
  })
})

it.each([['wikidata-worker-auth',503],['wikidata-rpc',503],['wikidata-busy',503],['wikidata-timeout',504],['wikidata-upstream',502],['wikidata-network',502],['catalog-unauthorized',401]] as const)('returns safe distinct %s status without inventing Retry-After',async(code,status)=>{
  const {WikidataDiscoveryError}=await import('../lib/catalog-errors')
  mocks.searchWikidataCatalog.mockRejectedValueOnce(new WikidataDiscoveryError(code))
  const response=await search(request({source:'wikidata',query:'Fixture',type:'movie',mode:'full'}))
  expect(response.status).toBe(status)
  expect(await response.json()).toMatchObject({code})
  expect(response.headers.get('Retry-After')).toBeNull()
  expect(response.headers.get('X-Catalog-Request-Id')).toMatch(/^[a-f0-9-]{36}$/)
})
