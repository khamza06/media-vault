import { beforeEach, describe, expect, it, vi } from 'vitest'
const state = vi.hoisted(() => ({ from: vi.fn(), select: vi.fn(), range: vi.fn(), eq: vi.fn(), or: vi.fn(), ilike: vi.fn(), order: vi.fn(), gte: vi.fn(), lte: vi.fn(), in: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('../lib/auth/dal', () => ({ requireCurrentUser: vi.fn() }))
vi.mock('../lib/supabase/server', () => ({ createSupabaseServerClient: () => ({ from: state.from }) }))
import { getDiscoveryHubItemsByUserId, type DiscoveryHubFilters } from '../lib/data/items'
const rows = Array.from({ length: 1251 }, (_, index) => ({
  id: String(index),
  title: 'Fixture',
  type: index === 0 ? 'Manga' : 'Anime',
  status: index === 0 ? 'Reading' : 'Planning',
  notes: 'OWNER ONLY',
  rating: 8,
  external_rating_label: 'PRIVATE SOURCE',
  external_rating_value: 9,
  ...(index === 0 ? { volume_progress: 12 } : {}),
}))
const query = { select: state.select, eq: state.eq, or: state.or, ilike: state.ilike,
  contains: () => query, in: state.in, gte: state.gte, lte: state.lte, order: state.order, range: state.range,
  then: (resolve: (value: unknown) => void) => Promise.resolve({ data: [], error: null, count: rows.length }).then(resolve),
}
const filters = (queryText: string): DiscoveryHubFilters => ({ dateAdded: 'all', genres: [], preset: 'all', query: queryText, ratingMax: null, ratingMin: null, sortBy: 'recent', status: null, types: [] })
beforeEach(() => {
  vi.clearAllMocks()
  state.from.mockReturnValue(query); state.select.mockReturnValue(query)
  for (const fn of [state.eq, state.or, state.ilike, state.order, state.gte, state.lte, state.in]) {
    fn.mockReturnValue(query)
  }
  state.range.mockImplementation(async (offset: number) => ({ data: rows.slice(offset, offset + 200), error: null, count: rows.length }))
})
describe('filtered library transport pagination', () => {
  it.each([undefined, { id: 'owner', accessToken: 'synthetic' }])('reads all filtered pages under a lower API cap without exposing notes to a visitor', async viewer => {
    const result = await getDiscoveryHubItemsByUserId('owner', filters(viewer ? 'Fixture' : 'Saved'), viewer)
    expect(result.data).toHaveLength(1251)
    expect(result.filteredCount).toBe(1251)
    expect(state.range).toHaveBeenCalledTimes(8)
    expect(JSON.stringify(result.data).includes('OWNER ONLY')).toBe(Boolean(viewer))
    if (viewer) {
      expect(state.from.mock.calls.every(([table]) => table === 'items')).toBe(true)
      expect(state.select.mock.calls[1][0].split(', ')).toContain('volume_progress')
      expect(result.data?.[0].volume_progress).toBe(12)
    } else {
      expect(state.from.mock.calls.every(([table]) => table === 'public_items')).toBe(true)
      expect(state.select.mock.calls.every(([fields]) => !String(fields).includes('notes'))).toBe(true)
      expect(result.data?.[0].title).toBe('Saved Manga')
      expect(result.data?.[1].title).toBe('Saved Anime')
    }
  })
  it.each([undefined, { id: 'visitor', accessToken: 'synthetic' }])('ignores public rating URL filters, preset, and sorting through every page', async viewer => {
    const result = await getDiscoveryHubItemsByUserId('owner', {
      ...filters('Saved'), ratingMin: 7, ratingMax: 9, sortBy: 'rating', preset: 'masters',
    }, viewer)
    expect(result.error).toBeNull()
    expect(result.filteredCount).toBe(1251)
    expect(result.totalCount).toBe(1251)
    expect(new Set(result.data?.map(row => row.id)).size).toBe(1251)
    expect(state.range).toHaveBeenCalledTimes(8)
    expect(state.from.mock.calls.every(([table]) => table === 'public_items')).toBe(true)
    expect(state.select.mock.calls.every(([fields]) => !String(fields).includes('rating'))).toBe(true)
    expect(state.gte).not.toHaveBeenCalled()
    expect(state.lte).not.toHaveBeenCalled()
    expect(state.order.mock.calls.map(([column]) => column)).toEqual(['last_progress_at', 'created_at', 'id'])
    expect(result.data?.every(row => row.rating === null && row.external_rating_value === null)).toBe(true)
    expect(result.data?.[0]).not.toHaveProperty('volume_progress')
  })

  it('keeps public non-rating predicates and ordering', async () => {
    await getDiscoveryHubItemsByUserId('owner', {
      ...filters('Saved'), dateAdded: '7d', preset: 'consuming', sortBy: 'title', status: 'Reading', types: ['Manga'],
    })
    expect(state.eq).toHaveBeenCalledWith('status', 'Reading')
    expect(state.in).toHaveBeenCalledWith('type', ['Manga', 'Manhwa', 'Manhua'])
    expect(state.in).toHaveBeenCalledWith('status', ['Watching', 'Reading'])
    expect(state.gte).toHaveBeenCalledWith('created_at', expect.any(String))
    expect(state.order.mock.calls.map(([column]) => column)).toEqual(['title', 'id'])
  })

  it('keeps owner rating bounds, sort, preset and result', async () => {
    const result = await getDiscoveryHubItemsByUserId('owner', {
      ...filters('Fixture'), ratingMin: 7, ratingMax: 10, sortBy: 'rating', preset: 'masters',
    }, { id: 'owner', accessToken: 'synthetic' })
    expect(state.gte).toHaveBeenCalledWith('rating', 7)
    expect(state.lte).toHaveBeenCalledWith('rating', 10)
    expect(state.gte).toHaveBeenCalledWith('rating', 10)
    expect(state.order.mock.calls.map(([column]) => column)).toEqual(['rating', 'title', 'id'])
    expect(result.data?.[0].rating).toBe(8)
  })

  it('falls back cleanly when volume_progress column is missing on pre-V1.3 schemas without losing owner notes or pagination', async () => {
    let sawVolumeSelect = false
    state.select.mockImplementation((fields: string) => {
      sawVolumeSelect = String(fields).split(', ').includes('volume_progress')
      return query
    })
    state.range.mockImplementation(async (offset: number) => {
      if (sawVolumeSelect) return { data: null, error: { message: 'column items.volume_progress does not exist' }, count: null }
      const page = rows.slice(offset, offset + 200).map((row) => {
        const legacy = { ...row }
        delete legacy.volume_progress
        return legacy
      })
      return { data: page, error: null, count: rows.length }
    })
    const result = await getDiscoveryHubItemsByUserId('owner', filters('Fixture'), { id: 'owner', accessToken: 'synthetic' })
    expect(result.error).toBeNull()
    expect(result.data).toHaveLength(1251)
    expect(result.filteredCount).toBe(1251)
    expect(result.data?.[0].notes).toBe('OWNER ONLY')
    const dataSelects = state.select.mock.calls.map(([fields]) => String(fields)).filter((fields) => fields !== 'id')
    expect(dataSelects).toHaveLength(2)
    expect(dataSelects[0].split(', ')).toContain('volume_progress')
    expect(dataSelects[1].split(', ')).not.toContain('volume_progress')
  })
  it('does not return truncated data when a later page fails', async () => {
    state.range.mockImplementation(async (offset: number) => offset ? { data: null, error: { message: 'offline' }, count: null } : { data: rows.slice(0, 200), error: null, count: rows.length })
    expect((await getDiscoveryHubItemsByUserId('owner', filters('Fixture'))).data).toBeNull()
  })
})
