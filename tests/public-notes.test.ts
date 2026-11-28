import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ from: vi.fn(), select: vi.fn(), eq: vi.fn(), or: vi.fn(), ilike: vi.fn(),
  result: { data: [{ id: 'item', user_id: 'owner', title: 'Public title', type: 'Anime', status: 'Planning', notes: 'PRIVATE SENTINEL' }], error: null, count: 1 } as { data: unknown[] | null; error: { message: string } | null; count: number } }))
vi.mock('server-only', () => ({}))
vi.mock('../lib/supabase/server', () => ({ createSupabaseServerClient: () => ({ from: mocks.from }) }))
vi.mock('../lib/auth/dal', () => ({ requireCurrentUser: vi.fn() }))
import { getPublicItemsByUserId, publicItemRecords } from '../lib/data/public-items'
import { getDiscoveryHubItemsByUserId, getDiscoveryHubGenresByUserId, getSharedItemsByUserId, type DiscoveryHubFilters } from '../lib/data/items'

const filters: DiscoveryHubFilters = { dateAdded: 'all', genres: [], preset: 'all', query: 'PRIVATE SENTINEL', ratingMax: null, ratingMin: null, sortBy: 'recent', status: null, types: [] }
const query = {
  select: mocks.select, eq: mocks.eq, or: mocks.or, ilike: mocks.ilike,
  order: () => query, contains: () => query, in: () => query, gte: () => query, lte: () => query,
  limit: () => query, gt: () => ({ ...query, overrideTypes: async () => ({ data: [], error: null }) }),
  overrideTypes: async () => mocks.result,
  range: async (offset: number) => offset ? { ...mocks.result, data: [] } : mocks.result,
  then: (resolve: (value: typeof mocks.result) => unknown) => Promise.resolve(mocks.result).then(resolve),
}
beforeEach(() => {
  vi.clearAllMocks()
  mocks.result = { data: [{ id: 'item', user_id: 'owner', title: 'Public title', type: 'Anime', status: 'Planning', notes: 'PRIVATE SENTINEL' }], error: null, count: 1 }
  for (const fn of [mocks.from, mocks.select, mocks.eq, mocks.or, mocks.ilike]) fn.mockReturnValue(query)
})

describe('public notes boundary', () => {
  it('uses the public projection and never serializes unexpected private fields', async () => {
    const result = await getPublicItemsByUserId('owner')
    expect(mocks.from).toHaveBeenCalledWith('public_items')
    expect(mocks.eq).toHaveBeenCalledWith('user_id', 'owner')
    expect(mocks.select.mock.calls[0][0].split(', ')).not.toContain('notes')
    expect(JSON.stringify(result.data)).not.toContain('PRIVATE SENTINEL')
    expect(result.data?.[0]).not.toHaveProperty('notes')
    expect(result.data?.[0]).toMatchObject({ title: 'Saved Anime', genres: [], image_url: null, total_progress: null, external_rating_label: null, external_rating_value: null, external_source: null, external_id: null })
  })
  it('fails closed instead of falling back to a note-bearing table on schema errors', async () => {
    mocks.result = { data: null, error: { message: 'public_items missing' }, count: 0 }
    expect((await getPublicItemsByUserId('owner')).data).toBeNull()
    expect(mocks.from.mock.calls.map(([table]) => table)).toEqual(['public_items'])
  })
  it('keeps the old shared helper on the safe projection', async () => {
    expect(JSON.stringify((await getSharedItemsByUserId('owner')).data)).not.toContain('PRIVATE SENTINEL')
    expect(mocks.from).toHaveBeenCalledWith('public_items')
  })
  it.each([undefined, { id: 'visitor', accessToken: 'synthetic' }])('filters sanitized titles and never searches notes for a non-owner', async (viewer) => {
    const result = await getDiscoveryHubItemsByUserId('owner', { ...filters, query: 'Saved Anime' }, viewer)
    expect(mocks.from.mock.calls.every(([table]) => table === 'public_items')).toBe(true)
    expect(mocks.ilike).not.toHaveBeenCalled()
    expect(mocks.or).not.toHaveBeenCalled()
    expect(JSON.stringify(result.data)).not.toContain('PRIVATE SENTINEL')
    expect(result.data?.[0].title).toBe('Saved Anime')
  })
  it('retains owner notes and private title/notes search', async () => {
    const result = await getDiscoveryHubItemsByUserId('owner', filters, { id: 'owner', accessToken: 'synthetic' })
    expect(mocks.from.mock.calls.every(([table]) => table === 'items')).toBe(true)
    expect(mocks.or).toHaveBeenCalledWith('title.ilike.*PRIVATE SENTINEL*,notes.ilike.*PRIVATE SENTINEL*')
    expect(result.data?.[0].notes).toBe('PRIVATE SENTINEL')
  })
  it('loads public genre options from the safe view too', async () => {
    expect(await getDiscoveryHubGenresByUserId('owner')).toEqual([])
    expect(mocks.from).not.toHaveBeenCalled()
  })
  it('retains only explicitly public columns', () => {
    const result = publicItemRecords([{ id: 'x', title: 'Title', notes: 'secret', future_private_field: 'secret' }])
    expect(result[0]).toMatchObject({ id: 'x', title: 'Saved item', genres: [], image_url: null, total_progress: null, external_source: null, external_id: null })
    expect(result[0]).not.toHaveProperty('notes')
    expect(result[0]).not.toHaveProperty('future_private_field')
  })
})
