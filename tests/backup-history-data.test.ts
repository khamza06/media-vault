import { beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
const mocks = vi.hoisted(() => ({ getCurrentUser: vi.fn(), readAllOwnedBackupRows: vi.fn() }))
vi.mock('../lib/auth/dal', () => mocks)
vi.mock('../lib/data/backup-items', () => mocks)
vi.mock('../lib/supabase/server', () => ({ createSupabaseServerClient: () => ({}) }))
import { getHistoryForBackupExport } from '../lib/data/backup-history'
const owner = '11111111-1111-4111-8111-111111111111'
const item = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', type: 'Anime' }
const event = { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', user_id: owner, item_id: item.id, media_type: 'Manga', from_progress: 1, to_progress: 2, occurred_at: '2025-01-01T00:00:00.123456Z' }
beforeEach(() => {
  mocks.getCurrentUser.mockResolvedValue({ id: owner, accessToken: 'fixture' })
  mocks.readAllOwnedBackupRows.mockResolvedValue({ data: [event], error: null })
})
describe('private history export', () => {
  it('reads the entire owner-only journal with explicit fields and retains timestamps/identity', async () => {
    expect(await getHistoryForBackupExport([item])).toEqual({ history: { source_user_id: owner, progress_events: [event] }, error: null })
    expect(mocks.readAllOwnedBackupRows).toHaveBeenCalledWith(expect.anything(), owner, 'id, user_id, item_id, media_type, from_progress, to_progress, occurred_at', 'progress_events')
  })
  it('blocks guests without data reads', async () => {
    mocks.getCurrentUser.mockResolvedValue(null)
    expect((await getHistoryForBackupExport([item])).error).toBeTruthy()
    expect(mocks.readAllOwnedBackupRows).not.toHaveBeenCalled()
  })
  it('fails closed on a partial read or missing history table rather than exporting no events', async () => {
    mocks.readAllOwnedBackupRows.mockResolvedValue({ data: null, error: { code: '42P01', message: 'PRIVATE DETAIL' } })
    const result = await getHistoryForBackupExport([item])
    expect(result.history).toBeUndefined()
    expect(result.error).toContain('incomplete backup')
    expect(result.error).not.toContain('PRIVATE DETAIL')
  })
  it('rejects unexpected owners or unavailable item references instead of silently dropping rows', async () => {
    expect((await getHistoryForBackupExport([])).error).toBeTruthy()
    mocks.readAllOwnedBackupRows.mockResolvedValue({ data: [{ ...event, user_id: item.id }], error: null })
    expect((await getHistoryForBackupExport([item])).history).toBeUndefined()
  })
})
