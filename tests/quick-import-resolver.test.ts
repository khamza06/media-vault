import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
const mocks = vi.hoisted(() => ({ searchAniListCandidates: vi.fn(), searchJikanCandidates: vi.fn(), searchKitsuCandidates: vi.fn(), searchOpenLibraryCandidates: vi.fn(), searchShikimoriCandidates: vi.fn(), searchTmdbCandidatesByType: vi.fn(), fetchPublicPage: vi.fn(), resolveExactProviderUrl: vi.fn(), searchLocalCatalog: vi.fn(), searchWikidataCatalog: vi.fn() }))
vi.mock('../lib/catalog-search', () => mocks)
vi.mock('../lib/local-catalog', () => ({ searchLocalCatalog: mocks.searchLocalCatalog, LocalCatalogUnavailableError: class LocalCatalogUnavailableError extends Error { code = 'local-catalog-unavailable' } }))
vi.mock('../lib/wikidata-search', () => ({ searchWikidataCatalog: mocks.searchWikidataCatalog, WikidataDiscoveryError: class WikidataDiscoveryError extends Error { constructor(readonly code: string) { super('Wikidata discovery is temporarily unavailable. Manual entry remains available.') } } }))
vi.mock('../lib/safe-page-fetch', async importOriginal => ({ ...await importOriginal<typeof import('../lib/safe-page-fetch')>(), fetchPublicPage: mocks.fetchPublicPage }))
vi.mock('../lib/quick-import-exact', async importOriginal => ({ ...await importOriginal<typeof import('../lib/quick-import-exact')>(), resolveExactProviderUrl: mocks.resolveExactProviderUrl }))
import { resolveQuickImport } from '../lib/quick-import-resolver'
import type { CatalogSearchCandidate } from '../lib/catalog-types'
const candidate: CatalogSearchCandidate = { id: 'anilist:20', title: 'Naruto', alternativeTitles: ['ナルト', 'Наруто'], type: 'Anime', status: 'Planning', imageUrl: '', genres: '', description: 'Provider synopsis must never become private notes', provider: 'AniList', score: 1, year: '2002', subtitle: 'TV', totalProgress: '220' }
beforeEach(() => {
  vi.resetAllMocks()
  for (const key of ['searchAniListCandidates', 'searchJikanCandidates', 'searchKitsuCandidates', 'searchOpenLibraryCandidates', 'searchShikimoriCandidates', 'searchTmdbCandidatesByType'] as const) mocks[key].mockResolvedValue([])
  mocks.searchLocalCatalog.mockResolvedValue({ data: [], page: 1, hasMore: false, provider: 'Local' })
  mocks.searchWikidataCatalog.mockResolvedValue({ data: [], page: 1, hasMore: false, provider: 'Wikidata' })
})
afterEach(() => vi.unstubAllGlobals())
describe('smart Quick Import policy routing', () => {
  it.each([['Название','anime','ru'],['タイトル','anime','ja'],['進撃','anime','ja'],['가상 제목','manhwa','ko'],['虚构标题','manhua','zh'],['Fixture','anime','en']] as const)('uses catalog type and script as search-language hints for %s',async(title,type,language)=>{
    await resolveQuickImport(title,'en',type)
    expect(mocks.searchWikidataCatalog).toHaveBeenCalledWith(title,type,language,8)
    expect(mocks.searchAniListCandidates).not.toHaveBeenCalled()
  })
  it.each(['Fixture', 'Re:Zero'])('does not schedule denied anime providers for %s', async title => {
    const result = await resolveQuickImport(title, 'en', 'anime')
    expect(result).toMatchObject({ candidates: [], requiresSelection: true, warnings: ['provider-policy-disabled'] })
    expect(result.form.notes).toBe('')
    for (const operation of [mocks.searchAniListCandidates, mocks.searchJikanCandidates, mocks.searchKitsuCandidates, mocks.searchOpenLibraryCandidates, mocks.searchShikimoriCandidates, mocks.searchTmdbCandidatesByType, mocks.fetchPublicPage, mocks.resolveExactProviderUrl]) expect(operation).not.toHaveBeenCalled()
    expect(mocks.searchLocalCatalog).toHaveBeenCalledWith(title, 'anime', 1, 8)
    expect(mocks.searchWikidataCatalog).toHaveBeenCalledWith(title, 'anime', 'en', 8)
  })
  it.each(['https://anilist.co/anime/20/wrong-slug', 'https://myanimelist.net/anime/20/Fixture', 'https://shikimori.one/animes/20', 'https://unknown.example.org/manga/fixture'])('denies URL %s before adapter or page fetching', async url => {
    expect(await resolveQuickImport(url, 'en')).toMatchObject({ candidates: [], warnings: ['provider-policy-disabled'] })
    for (const operation of Object.values(mocks)) expect(operation).not.toHaveBeenCalled()
  })
  it('uses only an exact lookup for canonical TMDB links and never guesses a title', async () => {
    const match = { ...candidate, id: 'tmdb:movie:1', title: 'Fixture', type: 'Movie', provider: 'TMDB' as const }
    mocks.resolveExactProviderUrl.mockResolvedValueOnce([match]).mockResolvedValueOnce([])
    expect((await resolveQuickImport('https://www.themoviedb.org/movie/1', 'en')).candidates[0])
      .toMatchObject({ id: match.id, provider: 'TMDB' })
    expect(await resolveQuickImport('https://www.themoviedb.org/movie/2', 'en'))
      .toMatchObject({ candidates: [], warnings: ['exact-unavailable'] })
    expect(mocks.searchTmdbCandidatesByType).not.toHaveBeenCalled()
    expect(mocks.fetchPublicPage).not.toHaveBeenCalled()
  })
  it('retains unsafe URL rejection before transport', async () => {
    await expect(resolveQuickImport('http://127.0.0.1/private', 'en')).rejects.toThrow('unsafe-url')
    for (const operation of Object.values(mocks)) expect(operation).not.toHaveBeenCalled()
  })
  it('returns local matches without scheduling any external provider', async () => {
    mocks.searchLocalCatalog.mockResolvedValue({ data: [{ ...candidate, id: 'local:123e4567-e89b-42d3-a456-426614174000', provider: 'Local' }], page: 1, hasMore: false, provider: 'Local' })
    const result = await resolveQuickImport('Naruto', 'en', 'anime')
    expect(result.candidates[0]).toMatchObject({ provider: 'Local', id: 'local:123e4567-e89b-42d3-a456-426614174000' })
    expect(mocks.searchWikidataCatalog).not.toHaveBeenCalled()
    for (const operation of [mocks.searchAniListCandidates, mocks.searchJikanCandidates, mocks.searchKitsuCandidates, mocks.searchOpenLibraryCandidates, mocks.searchShikimoriCandidates, mocks.searchTmdbCandidatesByType]) expect(operation).not.toHaveBeenCalled()
  })
  it('fails closed when local search is unavailable', async () => {
    mocks.searchLocalCatalog.mockRejectedValue(new Error('Local catalog search is unavailable.'))
    await expect(resolveQuickImport('Naruto', 'en', 'anime')).rejects.toMatchObject({ code: 'local-catalog-unavailable' })
    expect(mocks.searchWikidataCatalog).not.toHaveBeenCalled()
    for (const operation of [mocks.searchAniListCandidates, mocks.searchJikanCandidates, mocks.searchKitsuCandidates, mocks.searchOpenLibraryCandidates, mocks.searchShikimoriCandidates, mocks.searchTmdbCandidatesByType]) expect(operation).not.toHaveBeenCalled()
  })

  it('uses a Wikidata match after local miss and stops before provider searches', async () => {
    mocks.searchWikidataCatalog.mockResolvedValue({ data: [{ ...candidate, id: 'wikidata:Q100', provider: 'Wikidata' }], page: 1, hasMore: false, provider: 'Wikidata' })
    const result = await resolveQuickImport('Naruto', 'en', 'anime')
    expect(result.candidates[0]).toMatchObject({ provider: 'Wikidata', id: 'wikidata:Q100' })
    expect(mocks.searchWikidataCatalog).toHaveBeenCalledWith('Naruto', 'anime', 'en', 8)
    expect(mocks.searchTmdbCandidatesByType).not.toHaveBeenCalled()
    expect(mocks.searchOpenLibraryCandidates).not.toHaveBeenCalled()
  })

  it('fails closed on Wikidata discovery errors without falling through to providers', async () => {
    mocks.searchWikidataCatalog.mockRejectedValue(new (await import('../lib/wikidata-search')).WikidataDiscoveryError('wikidata-unavailable'))
    await expect(resolveQuickImport('Naruto', 'en', 'anime')).rejects.toMatchObject({ code: 'wikidata-unavailable' })
    expect(mocks.searchTmdbCandidatesByType).not.toHaveBeenCalled()
    expect(mocks.searchOpenLibraryCandidates).not.toHaveBeenCalled()
  })
  it.each(['movie', 'series', 'book', 'manhwa', 'manhua'] as const)('routes %s without unauthorized fallbacks', async type => {
    const result = await resolveQuickImport('Fixture work', 'en', type)
    expect(mocks.searchOpenLibraryCandidates).not.toHaveBeenCalled()
    if (type === 'movie' || type === 'series') {
      expect(mocks.searchTmdbCandidatesByType).toHaveBeenCalledTimes(1)
      expect(mocks.searchTmdbCandidatesByType).toHaveBeenCalledWith(['Fixture work'], type === 'movie' ? 'movie' : 'tv', expect.objectContaining({ includeDetails: false }))
    } else {
      expect(mocks.searchTmdbCandidatesByType).not.toHaveBeenCalled()
    }
    if (type === 'manhwa' || type === 'manhua') expect(result.warnings).toContain('provider-policy-disabled')
    for (const operation of [mocks.searchAniListCandidates, mocks.searchJikanCandidates, mocks.searchKitsuCandidates, mocks.searchShikimoriCandidates]) expect(operation).not.toHaveBeenCalled()
  })
})
