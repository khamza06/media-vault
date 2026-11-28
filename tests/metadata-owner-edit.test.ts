import { beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
const mocks = vi.hoisted(() => ({ eq: vi.fn(), select: vi.fn(), single: vi.fn(), from: vi.fn(), readAllOwnedBackupItems: vi.fn() }))
vi.mock('../lib/auth/dal', () => ({ requireCurrentUser: async () => ({ id: 'owner', accessToken: 'fixture' }) }))
vi.mock('../lib/supabase/server', () => ({ createSupabaseServerClient: () => ({ from: mocks.from }) }))
vi.mock('../lib/data/backup-items', () => ({ ...mocks, readAllOwnedBackupRows: vi.fn() }))
import { getItemById, getItems, getItemsForBackupExport } from '../lib/data/items'
const record = Object.freeze({ id: 'stable-id', title: 'My title', type: 'Movie', status: 'Planning', progress: 0, rating: 9, notes: 'PRIVATE', image_url: 'https://image.tmdb.org/t/p/w500/legacy.jpg', genres: ['Old genre'], external_rating_value: 8, external_source: 'tmdb', external_id: '1' })
beforeEach(() => {
  const query = { eq: mocks.eq, select: mocks.select, single: mocks.single }
  mocks.eq.mockReturnValue(query); mocks.select.mockReturnValue(query); mocks.from.mockReturnValue(query)
  mocks.single.mockResolvedValue({ data: record, error: null })
  mocks.readAllOwnedBackupItems.mockResolvedValue({ data: [record], error: null })
})
describe('owner display versus edit/backup boundaries', () => {
  it('hides display decoration while retaining raw edit values, using the same owner check', async () => {
    const before = JSON.stringify(record)
    expect((await getItemById(record.id)).data).toMatchObject({ image_url: null, genres: [], external_rating_value: null, notes: 'PRIVATE', title: 'My title' })
    expect((await getItems()).data?.[0].image_url).toBeNull()
    expect((await getItemById(record.id, 'edit')).data).toEqual(record)
    expect((await getItemsForBackupExport()).data?.[0]).toEqual(record)
    expect(mocks.eq).toHaveBeenCalledWith('user_id', 'owner')
    expect(JSON.stringify(record)).toBe(before)
  })
})
