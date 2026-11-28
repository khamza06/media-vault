import { afterEach, describe, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
import { getProviderReference, plainProviderDescription } from '../lib/provider-details'
import { findAniListImportMetadata, getAniListProviderDetails } from '../lib/anilist-import-enrichment'
import { getTmdbProviderDetails } from '../lib/catalog-search'

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })
describe('linked provider details', () => {
  it('denies AniList refresh and details before transport', async () => {
    const fetchMock = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetchMock)
    await expect(findAniListImportMetadata('Fixture', 'Anime', { anilistId: '20' })).rejects.toMatchObject({ code: 'provider-policy-disabled' })
    await expect(getAniListProviderDetails(20, 'Anime', false)).rejects.toMatchObject({ code: 'provider-policy-disabled' })
    expect(fetchMock).not.toHaveBeenCalled()
  })
  it('uses known IDs across supported sources and manga-family types', () => {
    expect(getProviderReference({ type: 'Manhwa', externalSource: 'anilist', externalId: 'anilist:20' }))
      .toEqual({ provider: 'anilist', type: 'Manga', id: 20, isMalId: false })
    expect(getProviderReference({ type: 'Anime', externalSource: 'myanimelist', externalId: '1' }))
      .toEqual({ provider: 'anilist', type: 'Anime', id: 1, isMalId: true })
    expect(getProviderReference({ type: 'Anime', externalSource: 'jikan', externalId: 'jikan:anime:1' })?.id).toBe(1)
    expect(getProviderReference({ type: 'Manga', externalSource: 'shikimori', externalId: 'shikimori:mangas:2' })).toBeNull()
    expect(getProviderReference({ type: 'Movie', externalSource: 'tmdb', externalId: 'tmdb:movie:27205' }))
      .toEqual({ provider: 'tmdb', type: 'movie', id: 27205 })
  })
  it('does not guess an identity from titles, arbitrary URLs or mismatched media', () => {
    for (const value of [null, 'https://example.com/1', 'tmdb:tv:1', '0']) {
      expect(getProviderReference({ type: 'Movie', externalSource: 'tmdb', externalId: value })).toBeNull()
    }
    expect(getProviderReference({ type: 'Anime', externalSource: null, externalId: '20' })).toBeNull()
  })
  it('returns plain bounded provider text, not raw HTML', () => {
    expect(plainProviderDescription('<b>A &amp; B</b><br>Next &quot;line&quot;')).toBe('A & B\nNext "line"')
    expect(plainProviderDescription('a'.repeat(15000))).toHaveLength(12000)
  })
  it('denies AniList relation and description lookup before transport', async () => {
    const fetchMock = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetchMock)
    await expect(getAniListProviderDetails(20, 'Anime', false)).rejects.toMatchObject({ code: 'provider-policy-disabled' })
    expect(fetchMock).not.toHaveBeenCalled()
  })
  it('loads linked TMDB details only with the server read token and a fixed media namespace', async () => {
    vi.stubEnv('NEXT_PUBLIC_TMDB_API_KEY', 'legacy-fixture')
    vi.stubEnv('TMDB_READ_ACCESS_TOKEN', '')
    const fetchMock = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetchMock)
    expect(await getTmdbProviderDetails(27205, 'movie')).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()

    vi.stubEnv('TMDB_READ_ACCESS_TOKEN', 'fixture-bearer')
    fetchMock.mockImplementation(async input => new URL(String(input)).pathname === '/3/movie/27205'
      ? Response.json({ id: 27205, title: 'Inception', overview: '<b>Fixture</b>', runtime: 148 })
      : Response.json({}))
    const result = await getTmdbProviderDetails(27205, 'movie')
    expect(result).toMatchObject({ provider: 'TMDB', title: 'Inception', description: 'Fixture', durationMinutes: 148 })
    const call = fetchMock.mock.calls.find(([target]) => new URL(String(target)).pathname === '/3/movie/27205')
    expect(new Headers(call?.[1]?.headers).get('Authorization')).toBe('Bearer fixture-bearer')
    expect(String(call?.[0])).not.toMatch(/api_key|fixture-bearer|legacy-fixture/)
  })
})
