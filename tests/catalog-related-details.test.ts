import { beforeEach, describe, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ auth: vi.fn(), season: vi.fn(), collection: vi.fn() }))
vi.mock('../lib/auth/dal', () => ({ getCurrentUser: mocks.auth }))
vi.mock('../lib/metadata-language-server', () => ({ getRequestMetadataLanguage: async () => 'en' }))
vi.mock('../lib/tmdb', () => ({ getTmdbSeasonEpisodes: mocks.season, getTmdbCollectionParts: mocks.collection }))

import { GET } from '../app/api/catalog-related-details/route'

const run = (query: string) => GET(new Request(`http://fixture.test/api/catalog-related-details?${query}`))

beforeEach(() => {
  vi.resetAllMocks()
  mocks.auth.mockResolvedValue({ id: 'fixture-owner' })
})

describe('lazy TMDB episode and collection details', () => {
  it('requires authentication before requesting titles', async () => {
    mocks.auth.mockResolvedValue(null)
    expect((await run('kind=season&id=12&season=1')).status).toBe(401)
    expect(mocks.season).not.toHaveBeenCalled()
  })

  it.each(['kind=season&id=tmdb:movie:12&season=1', 'kind=season&id=12&season=-1', 'kind=collection&id=12&season=0', 'kind=collection&id=12&language=invalid'])('rejects an invalid request %s', async query => {
    expect((await run(query)).status).toBe(400)
    expect(mocks.season).not.toHaveBeenCalled()
    expect(mocks.collection).not.toHaveBeenCalled()
  })

  it('allows a verified TV namespace and the specials season', async () => {
    mocks.season.mockResolvedValue({ id: 12, seasonNumber: 0, episodes: [] })
    const result = await run('kind=season&id=tmdb:tv:12&season=0&language=ru')
    expect(result.status).toBe(200)
    expect(result.headers.get('Cache-Control')).toBe('private, no-store')
    expect(mocks.season).toHaveBeenCalledWith(12, 0, 'ru', expect.any(AbortSignal), 'fixture-owner')
  })

  it('loads an explicitly requested collection in the default language', async () => {
    mocks.collection.mockResolvedValue({ id: 14, name: 'Fixture collection', parts: [] })
    expect((await run('kind=collection&id=14')).status).toBe(200)
    expect(mocks.collection).toHaveBeenCalledWith(14, 'en', expect.any(AbortSignal), 'fixture-owner')
    expect(mocks.season).not.toHaveBeenCalled()
  })
})
