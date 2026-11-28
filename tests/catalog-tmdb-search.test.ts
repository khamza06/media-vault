import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CatalogSearchCandidate } from '../lib/catalog-types'
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidateTag: vi.fn() }))

const mocks = vi.hoisted(() => ({
  localCandidate: { id: 'local:00000000-0000-4000-8000-000000000001', title: 'Arrival', alternativeTitles: ['Прибытие'], type: 'Movie', status: 'Planning', description: '', genres: 'Drama', imageUrl: '', provider: 'Local', score: 1, subtitle: null, totalProgress: '1', year: '2016' },
  local: vi.fn(), verified: vi.fn(), wiki: vi.fn(),
}))
const localCandidate = mocks.localCandidate as CatalogSearchCandidate
vi.mock('../lib/local-catalog', () => ({ searchLocalCatalog: (...args: unknown[]) => mocks.local(...args) }))
vi.mock('../lib/wikidata-search', () => ({ searchWikidataCatalog: (...args: unknown[]) => mocks.wiki(...args) }))
vi.mock('../lib/catalog-tmdb-identity', () => ({ verifiedLocalTmdbIds: (...args: unknown[]) => mocks.verified(...args) }))

import { searchCatalogPage } from '../lib/catalog-search'
const toUrl = (input: RequestInfo | URL) => new URL(input instanceof Request ? input.url : input)
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.clearAllMocks() })

describe('unified local and TMDB movie search', () => {
  it('keeps local identity when a verified TMDB ID matches and marks artwork as transient', async () => {
    mocks.local.mockResolvedValue({ data: [localCandidate], hasMore: false, page: 1, provider: 'Local' })
    mocks.verified.mockResolvedValue(new Map([[329865, localCandidate.id]]))
    vi.stubEnv('TMDB_READ_ACCESS_TOKEN', 'synthetic-token')
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async input => {
      const path = toUrl(input).pathname
      if (path === '/3/configuration') return Response.json({ images: { secure_base_url: 'https://image.tmdb.org/t/p/' } })
      if (path === '/3/genre/movie/list') return Response.json({ genres: [{ id: 18, name: 'Drama' }] })
      return Response.json({ page: 1, total_pages: 1, results: [{ id: 329865, title: 'Arrival', original_title: 'Прибытие', release_date: '2016-11-11', genre_ids: [18], poster_path: '/arrival.jpg', vote_average: 7.9 }] })
    }))
    const page = await searchCatalogPage('Arrival', 'movie', 'en', 'primary', 1, 'en', undefined, 'combined-user')
    expect(page.data).toHaveLength(1)
    expect(page.data[0]).toMatchObject({ id: localCandidate.id, provider: 'Local', artworkSource: 'TMDB', imageUrl: 'https://image.tmdb.org/t/p/w780/arrival.jpg', tmdb: { mediaType: 'movie' } })
    expect(mocks.verified).toHaveBeenCalledWith([localCandidate], 'movie')
  })

  it('keeps Local/Wikidata results when the TMDB transport is unavailable', async () => {
    mocks.local.mockResolvedValue({ data: [localCandidate], hasMore: false, page: 1, provider: 'Local' })
    mocks.verified.mockResolvedValue(new Map())
    vi.stubEnv('TMDB_READ_ACCESS_TOKEN', 'synthetic-token')
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async () => new Response('', { status: 503 })))
    const page = await searchCatalogPage('Arrival fallback', 'movie', 'en', 'primary', 1, 'en', undefined, 'fallback-user')
    expect(page.data.map(candidate => candidate.id)).toEqual([localCandidate.id])
    expect(page.data[0]?.provider).toBe('Local')
  })
  it('queries Wikidata after a filtered Local miss and applies the same year to fallback results', async () => {
    mocks.local.mockResolvedValue({ data: [{ ...localCandidate, year: null }], hasMore: false, page: 1, provider: 'Local' })
    const wiki = { ...localCandidate, provider: 'Wikidata', id: 'wikidata:Q123', year: '2016' }
    mocks.wiki.mockResolvedValue({ data: [wiki, { ...wiki, id: 'wikidata:Q456', year: '2020' }], hasMore: false, page: 1, provider: 'Wikidata' })
    vi.stubEnv('TMDB_READ_ACCESS_TOKEN', 'synthetic-token')
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async () => Response.json({ results: [], total_pages: 1 })))

    const result = await searchCatalogPage('Прибытие', 'movie', 'en', 'primary', 1, 'ru', 2016, 'wiki-fallback-user')
    expect(result.data).toEqual([wiki])
    expect(mocks.wiki).toHaveBeenCalledWith('Прибытие', 'movie', 'ru', 20, expect.any(Object))
  })

})
