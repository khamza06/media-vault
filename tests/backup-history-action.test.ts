import { beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
const mocks = vi.hoisted(() => ({ getCurrentUser: vi.fn(), readAllOwnedBackupItems: vi.fn(), rpc: vi.fn(), revalidatePath: vi.fn() }))
vi.mock('../lib/auth/dal', () => mocks)
vi.mock('../lib/data/backup-items', () => mocks)
vi.mock('../lib/supabase/server', () => ({ createSupabaseServerClient: () => ({ rpc: mocks.rpc }) }))
vi.mock('next/cache', () => mocks)
import { restoreBackupHistoryAction } from '../app/actions/backup-history'
import { restoreHistoryBatches } from '../lib/backup-restore-reporting'

const owner = '11111111-1111-4111-8111-111111111111'
const source = '22222222-2222-4222-8222-222222222222'
const original = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const target = original
const eventId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const timestamp = '2025-01-01T12:00:00.123456+02:00'
const item = { id: original, title: 'Old title', type: 'Anime', external_source: 'anilist', external_id: '20' }
const event = { id: eventId, user_id: source, item_id: original, media_type: 'TV Series', from_progress: 5, to_progress: 4, occurred_at: timestamp }
const input = () => ({ sourceUserId: source, items: [item], events: [event] })
beforeEach(() => {
  vi.resetAllMocks()
  mocks.getCurrentUser.mockResolvedValue({ id: owner, accessToken: 'fixture-only' })
  mocks.readAllOwnedBackupItems.mockResolvedValue({ data: [{ ...item, id: target, title: 'Renamed local title' }], error: null })
  mocks.rpc.mockResolvedValue({ data: { restored: 1, skipped: 0 }, error: null })
})

describe('owner-scoped history restoration', () => {
  it('maps identity and preserves event UUID/type/instant without passing source ownership or item writes', async () => {
    const before = JSON.stringify(input())
    expect(await restoreBackupHistoryAction(input())).toMatchObject({ success: true, restored: 1 })
    expect(mocks.readAllOwnedBackupItems).toHaveBeenCalledWith(expect.anything(), owner, 'id, title, type, external_source, external_id')
    expect(mocks.rpc).toHaveBeenCalledWith('restore_progress_events', { p_events: [{ id: eventId, item_id: target, media_type: 'TV Series', from_progress: 5, to_progress: 4, occurred_at: timestamp }] })
    expect(JSON.stringify(input())).toBe(before)
  })
  it('prefers an existing owned UUID after local title and type corrections', async () => {
    mocks.readAllOwnedBackupItems.mockResolvedValue({ data: [{ id: original, title: 'Completely renamed', type: 'Movie' }], error: null })
    expect((await restoreBackupHistoryAction(input())).success).toBe(true)
    expect(mocks.rpc.mock.calls[0][1].p_events[0].item_id).toBe(original)
  })
  it('reports an exact replay as skipped without replacing event identity', async () => {
    mocks.rpc.mockResolvedValue({ data: { restored: 0, skipped: 1 }, error: null })
    expect(await restoreBackupHistoryAction(input())).toMatchObject({ restored: 0, skipped: 1, success: true })
    expect(mocks.revalidatePath).not.toHaveBeenCalled()
  })
  it('blocks guests before any lookup or RPC', async () => {
    mocks.getCurrentUser.mockResolvedValue(null)
    expect((await restoreBackupHistoryAction(input())).success).toBe(false)
    expect(mocks.readAllOwnedBackupItems).not.toHaveBeenCalled()
    expect(mocks.rpc).not.toHaveBeenCalled()
  })
  it('rejects mixed owners and missing references before any write', async () => {
    expect((await restoreBackupHistoryAction({ ...input(), events: [{ ...event, user_id: owner }] })).success).toBe(false)
    expect((await restoreBackupHistoryAction({ ...input(), items: [] })).success).toBe(false)
    expect(mocks.rpc).not.toHaveBeenCalled()
  })
  it('rejects oversized batches before querying owned data', async () => {
    expect((await restoreBackupHistoryAction({ ...input(), events: Array(501).fill(event) })).success).toBe(false)
    expect(mocks.readAllOwnedBackupItems).not.toHaveBeenCalled()
  })
  it('does not guess when owner mapping is missing or ambiguous', async () => {
    for (const data of [[], [{ ...item, id: eventId }]]) {
      mocks.readAllOwnedBackupItems.mockResolvedValue({ data, error: null })
      expect(await restoreBackupHistoryAction(input())).toMatchObject({ success: false, failed: 0, notAttempted: 1 })
    }
    expect(mocks.rpc).not.toHaveBeenCalled()
  })
  it('does not expose database errors or claim success on conflicts/unconfirmed counts', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: 'OTHER OWNER PRIVATE DATA', code: '23505' } })
    const rejected = await restoreBackupHistoryAction(input())
    expect(rejected).toMatchObject({ success: false, failed: 1 })
    expect(JSON.stringify(rejected)).not.toContain('OTHER OWNER')
    mocks.rpc.mockResolvedValueOnce({ data: { restored: 99, skipped: 0 }, error: null })
    expect((await restoreBackupHistoryAction(input())).success).toBe(false)
    expect(mocks.revalidatePath).not.toHaveBeenCalled()
  })
  it('keeps committed counts when cache invalidation fails and makes uncertain writes retryable', async () => {
    mocks.revalidatePath.mockImplementationOnce(() => { throw new Error('Cache') })
    expect(await restoreBackupHistoryAction(input())).toMatchObject({ restored: 1, success: true })
    mocks.rpc.mockRejectedValueOnce(new Error('Response lost'))
    expect(await restoreBackupHistoryAction(input())).toMatchObject({ success: false, failed: 0, unresolved: 1, error: expect.stringContaining('Some events may have saved') })
  })
  it('reports malformed RPC acknowledgements and returned transport errors as unresolved, not database failures', async () => {
    for (const response of [
      { data: { restored: 2, skipped: 0 }, error: null },
      { data: null, error: { message: 'fetch unavailable' } },
      { data: null, error: { code: '08007' } },
      { data: null, error: { code: '40003' } },
    ]) {
      mocks.rpc.mockResolvedValueOnce(response)
      expect(await restoreBackupHistoryAction(input())).toMatchObject({ success: false, failed: 0, unresolved: 1 })
    }
  })
})

it.each(['returned error', 'thrown error'])('keeps all 501 history events not attempted on pre-RPC read %s', async mode => {
  if (mode === 'returned error') mocks.readAllOwnedBackupItems.mockResolvedValue({ data: null, error: { message: 'PRIVATE READ ERROR' } })
  else mocks.readAllOwnedBackupItems.mockRejectedValue(new Error('PRIVATE READ ERROR'))
  const events = Array.from({ length: 501 }, (_, i) => ({ ...event, id: `${(i + 1).toString(16).padStart(8, '0')}-cccc-4ccc-8ccc-cccccccccccc` }))
  const result = await restoreHistoryBatches(events, batch => restoreBackupHistoryAction({ ...input(), events: batch }))
  expect(result).toMatchObject({ selected: 501, attempted: 0, restored: 0, skipped: 0, failed: 0, unresolved: 0, notAttempted: 501, success: false })
  expect(mocks.rpc).not.toHaveBeenCalled()
  expect(mocks.readAllOwnedBackupItems).toHaveBeenCalledTimes(1)
  expect(result.error).not.toMatch(/may have saved|PRIVATE/)
})
