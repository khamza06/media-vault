import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
const discoveryMock = vi.hoisted(() => vi.fn())
vi.mock('../lib/catalog-discovery', () => ({ searchCatalogDiscovery: discoveryMock }))
import { searchAniListCandidates, searchCatalogPage } from '../lib/catalog-search'
const toUrl = (input: RequestInfo | URL) => new URL(input instanceof Request ? input.url : input)

beforeEach(() => {
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })

describe('catalog pagination', () => {
  it('routes explicit local pages without calling a provider or network transport', async () => {
    const fetchMock = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetchMock)
    const page = { data: [], provider: 'Local', page: 2, hasMore: false }
    discoveryMock.mockResolvedValueOnce(page)
    expect(await searchCatalogPage('Fixture', 'anime', 'en', 'local', 2)).toEqual(page)
    expect(discoveryMock).toHaveBeenCalledWith('Fixture', 'anime', 2, 20, 'en')
    expect(fetchMock).not.toHaveBeenCalled()
  })
  it('denies AniList full search before transport or cache lookup', async () => {
    const fetchMock = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetchMock)
    await expect(searchCatalogPage('Fixture', 'anime', 'en')).rejects.toMatchObject({ code: 'provider-policy-disabled', provider: 'anilist' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('denies small AniList resolver searches before transport', async () => {
    const fetchMock = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetchMock)
    await expect(searchAniListCandidates(['Fixture'], 'ANIME')).rejects.toMatchObject({ code: 'provider-policy-disabled' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('searches a TMDB page through the server bearer transport', async () => {
    vi.stubEnv('TMDB_READ_ACCESS_TOKEN', 'fixture-token')
    const fetchMock = vi.fn<typeof fetch>(async input => {
      const path = toUrl(input).pathname
      if (path === '/3/configuration') return Response.json({ images: { secure_base_url: 'https://image.tmdb.org/t/p/' } })
      return Response.json(path.startsWith('/3/genre/') ? { genres: [] } : { page: 2, total_pages: 3, results: [] })
    })
    vi.stubGlobal('fetch', fetchMock)
    const result = await searchCatalogPage('Fixture', 'movie', 'en', 'tmdb', 2)
    expect(result).toMatchObject({ data: [], page: 2, hasMore: true, provider: 'TMDB' })
    expect(fetchMock).toHaveBeenCalled()
  })

  it.each(['jikan', 'kitsu', 'shikimori'] as const)('denies %s full search before transport', async provider => {
    const fetchMock = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetchMock)
    await expect(searchCatalogPage('Fixture', 'manga', 'en', provider, 3)).rejects.toMatchObject({ code: 'provider-policy-disabled' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('denies Open Library search before transport', async () => {
    const fetchMock = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetchMock)
    await expect(searchCatalogPage('Fixture', 'book', 'en', 'primary', 3)).rejects.toMatchObject({ code: 'provider-policy-disabled', provider: 'openlibrary' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('denies the former AniList default before inspecting any response', async () => {
    const fetchMock = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetchMock)
    await expect(searchCatalogPage('Fixture', 'anime', 'en')).rejects.toMatchObject({ code: 'provider-policy-disabled' })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
