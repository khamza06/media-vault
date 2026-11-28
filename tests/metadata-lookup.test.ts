import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
import { findAniListImportMetadata } from '../lib/anilist-import-enrichment'
import { getTmdbCandidateById } from '../lib/catalog-search'
const toUrl = (input: RequestInfo | URL) => new URL(input instanceof Request ? input.url : input)

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})
beforeEach(() => vi.stubEnv('TMDB_READ_ACCESS_TOKEN', 'fixture-token-not-real'))

describe('AniList metadata access policy', () => {
  it.each([
    ['stored ID', { anilistId: '20', strictTitleMatch: true }],
    ['MAL bridge', { malId: '1', strictTitleMatch: true }],
    ['title search', { strictTitleMatch: true }],
  ])('denies %s metadata lookup before transport', async (_label, options) => {
    const fetchMock = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetchMock)
    await expect(findAniListImportMetadata('Fixture', 'Anime', options)).rejects.toMatchObject({ code: 'provider-policy-disabled', provider: 'anilist' })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('TMDB metadata identity', () => {
  it('loads a TMDB ID using the server bearer token', async () => {
    const fetchMock = vi.fn<typeof fetch>(async input => toUrl(input).pathname === '/3/configuration'
      ? Response.json({ images: { secure_base_url: 'https://image.tmdb.org/t/p/' } })
      : Response.json({ id: 27205, title: 'Inception', original_title: 'Inception', vote_average: 8.4, release_date: '2010-07-16' }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(getTmdbCandidateById(27205, 'movie')).resolves.toMatchObject({ id: 'tmdb:movie:27205', title: 'Inception' })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    const [, init] = fetchMock.mock.calls[1]
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer fixture-token-not-real')
  })
})
