vi.mock('server-only', () => ({}))
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), client: vi.fn() }))
vi.mock('../lib/supabase/server', () => ({ createSupabaseServerClient: mocks.client }))
import { LocalCatalogUnavailableError, searchLocalCatalog } from '../lib/local-catalog'

const row = {
  id: '123e4567-e89b-42d3-a456-426614174000', title: 'Canonical title', media_type: 'Anime',
  work_kind: 'work', alternative_titles: ['Alt title'],
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.client.mockReturnValue({ rpc: mocks.rpc })
  mocks.rpc.mockResolvedValue({ data: [row], error: null })
})

describe('searchLocalCatalog', () => {
  it('uses the bounded RPC and maps only safe local candidate fields', async () => {
    const result = await searchLocalCatalog('  Example  ', 'anime', 2, 5)
    expect(mocks.rpc).toHaveBeenCalledWith('search_local_catalog', { p_query: 'Example', p_type: 'Anime', p_limit: 6, p_offset: 5 })
    expect(result).toEqual({ provider: 'Local', page: 2, hasMore: false, data: [{
      id: `local:${row.id}`, provider: 'Local', type: 'Anime', title: row.title, alternativeTitles: ['Alt title'], subtitle: 'work',
      score: 1, status: expect.any(String), description: '', imageUrl: '', genres: '', totalProgress: '', year: null,
    }] })
  })

  it.each([
    ['', undefined, 1, 20], ['x', undefined, 1, 20], ['x'.repeat(201), undefined, 1, 20],
    ['ok', 'invalid' as never, 1, 20], ['ok', undefined, 0, 20], ['ok', undefined, 101, 20],
    ['ok', undefined, 1.5, 20], ['ok', undefined, 1, 0], ['ok', undefined, 1, 21], ['ok', undefined, 1, 1.2],
  ])('rejects invalid args without RPC', async (...args) => {
    await expect(searchLocalCatalog(...args)).rejects.toBeInstanceOf(LocalCatalogUnavailableError)
    expect(mocks.rpc).not.toHaveBeenCalled()
  })

  it.each([
    ['anime', 'Anime'], ['manga', 'Manga'], ['manhwa', 'Manhwa'], ['manhua', 'Manhua'],
    ['movie', 'Movie'], ['series', 'TV Series'], ['book', 'Book'],
  ] as const)('maps %s to %s', async (type, mediaType) => {
    await searchLocalCatalog('ok', type)
    expect(mocks.rpc).toHaveBeenCalledWith('search_local_catalog', expect.objectContaining({ p_type: mediaType }))
  })

  it('supports unfiltered searches, empty rights-filtered results and bounded pagination', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: [], error: null })
    expect(await searchLocalCatalog('ok')).toMatchObject({ data: [], hasMore: false, provider: 'Local' })
    mocks.rpc.mockResolvedValueOnce({ data: Array.from({ length: 3 }, (_, i) => ({ ...row, id: `123e4567-e89b-42d3-a456-42661417400${i}` })), error: null })
    const result = await searchLocalCatalog('ok', undefined, 1, 2)
    expect(result.data).toHaveLength(2)
    expect(result.hasMore).toBe(true)
  })

  it('fails closed on RPC errors, malformed rows and excessive results without exposing backend details', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: 'private backend detail' } })
    mocks.rpc.mockResolvedValueOnce({ data: [{ ...row, alternative_titles: ['ok', 4] }], error: null })
    mocks.rpc.mockResolvedValueOnce({ data: Array.from({ length: 22 }, () => row), error: null })
    for (let i = 0; i < 3; i++) {
      await expect(searchLocalCatalog('ok')).rejects.toMatchObject({ code: 'local-catalog-unavailable', message: 'Local catalog search is unavailable.' })
    }
  })
})
