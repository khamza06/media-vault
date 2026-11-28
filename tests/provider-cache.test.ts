import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ revalidateTag: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => mocks)
import { discardInvalidProviderCache, publicProviderCacheOptions, publicProviderCacheTag } from '../lib/provider-cache'
import { findAniListImportMetadata, getAniListProviderDetails } from '../lib/anilist-import-enrichment'
import { getTmdbCandidateById, getTmdbProviderDetails, searchTmdbCandidatesByType } from '../lib/catalog-search'
const toUrl = (input: RequestInfo | URL) => new URL(input instanceof Request ? input.url : input)

beforeEach(() => vi.stubEnv('TMDB_READ_ACCESS_TOKEN', 'fixture-token-not-real'))
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })
describe('public metadata-only upstream caching', () => {
  it('keys by provider namespace, media type and ID with finite TTLs, never vault/account data', () => {
    expect(publicProviderCacheOptions('anilist', 'ANIME', 20)).toEqual({ cache: 'force-cache', next: { revalidate: 3600, tags: ['mv-provider:v1:anilist:ANIME:20'] } })
    expect(publicProviderCacheOptions('tmdb', 'movie', 'genres').next.revalidate).toBe(21600)
    expect(publicProviderCacheTag('tmdb', 'movie', 1)).not.toBe(publicProviderCacheTag('tmdb', 'tv', 1))
    expect(publicProviderCacheTag('anilist', 'ANIME', 1)).not.toBe(publicProviderCacheTag('anilist-mal', 'ANIME', 1))
  })
  it('denies AniList details and refresh before transport or cache lookup', async () => {
    const fetchMock = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetchMock)
    await expect(getAniListProviderDetails(20, 'Anime', false)).rejects.toMatchObject({ code: 'provider-policy-disabled' })
    await expect(findAniListImportMetadata('Fixture', 'Anime', { anilistId: '20' })).rejects.toMatchObject({ code: 'provider-policy-disabled' })
    expect(fetchMock).not.toHaveBeenCalled()
  })
  it('does not inspect responses or invalidate provider cache when AniList is denied', async () => {
    const fetchMock = vi.fn(async () => new Response('not JSON'))
    vi.stubGlobal('fetch', fetchMock)
    await expect(getAniListProviderDetails(20, 'Anime', false)).rejects.toMatchObject({ code: 'provider-policy-disabled' })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(mocks.revalidateTag).not.toHaveBeenCalled()
  })
  it('loads TMDB details and ID lookup without persistent cache access', async () => {
    const fetchMock = vi.fn<typeof fetch>(async input => toUrl(input).pathname === '/3/configuration'
      ? Response.json({ images: { secure_base_url: 'https://image.tmdb.org/t/p/' } })
      : Response.json({ id: 1, title: 'Fixture', release_date: '2020-01-01', genres: [] }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(getTmdbProviderDetails(1, 'movie')).resolves.toMatchObject({ provider: 'TMDB' })
    await expect(getTmdbCandidateById(1, 'movie')).resolves.toMatchObject({ id: 'tmdb:movie:1' })
    expect(fetchMock).toHaveBeenCalled()
    expect(mocks.revalidateTag).not.toHaveBeenCalled()
  })
  it('allows TMDB title search with the read access token', async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => Response.json({ page: 1, total_pages: 1, results: [] }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(searchTmdbCandidatesByType(['Fixture'], 'movie', { includeDetails: false })).resolves.toEqual([])
    expect(fetchMock).toHaveBeenCalled()
  })
  it('tolerates standalone cache invalidation probes without a Next cache context', () => {
    mocks.revalidateTag.mockImplementationOnce(() => { throw new Error('No cache context') })
    expect(() => discardInvalidProviderCache('tmdb', 'tv', 1)).not.toThrow()
  })
})
