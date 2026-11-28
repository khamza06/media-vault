import { beforeEach, describe, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ getCurrentUser: vi.fn(), getItemsForBackupExport: vi.fn(), getCollectionsForBackupExport: vi.fn(), getHistoryForBackupExport: vi.fn() }))
vi.mock('../lib/auth/dal', () => mocks)
vi.mock('../lib/data/items', () => mocks)
vi.mock('../lib/data/backup-collections', () => mocks)
vi.mock('../lib/data/backup-history', () => mocks)
import { GET } from '../app/api/backup/route'
const ownerId = '550e8400-e29b-41d4-a716-446655440000'
const itemId = '550e8400-e29b-41d4-a716-446655440001'
const record = { id: itemId, title: 'Fixture', type: 'Anime', status: 'Watching', progress: 5, notes: '  **Keep**\n', external_source: 'anilist', external_id: '20' }
const exportedHistory = { source_user_id: ownerId, progress_events: [{ id: '550e8400-e29b-41d4-a716-446655440002', user_id: ownerId, item_id: itemId, media_type: 'Anime', from_progress: 4, to_progress: 5, occurred_at: '2025-02-28T12:00:00.123456Z' }] }
beforeEach(() => { mocks.getCurrentUser.mockResolvedValue({ id: ownerId }); mocks.getItemsForBackupExport.mockResolvedValue({ data: [record], error: null }); mocks.getCollectionsForBackupExport.mockResolvedValue({ lists: [], error: null, warning: null }); mocks.getHistoryForBackupExport.mockResolvedValue({ history: exportedHistory, error: null }) })
describe('private backup downloads', () => {
  it.each(['json', 'csv'])('omits notes and unknown metadata in explicit %s share exports', async format => {
    mocks.getItemsForBackupExport.mockResolvedValue({ data: [{ ...record, genres: ['UNCERTAIN GENRE'], image_url: 'https://image.tmdb.org/t/p/w500/legacy.jpg', external_rating_label: 'UNCERTAIN SCORE', external_rating_value: 8 }], error: null })
    const response = await GET(new Request(`https://media-vault.app/api/backup?format=${format}&scope=share-export`))
    const body = await response.text()
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    for (const value of ['Keep', 'UNCERTAIN GENRE', 'UNCERTAIN SCORE', 'legacy.jpg', '"title": "Fixture"']) expect(body).not.toContain(value)
    expect(body).toContain('Saved Anime')
    expect(mocks.getHistoryForBackupExport).not.toHaveBeenCalled()
  })
  it('rejects a forged export scope before reading any private records', async () => {
    expect((await GET(new Request('https://media-vault.app/api/backup?scope=licensed'))).status).toBe(400)
    expect(mocks.getItemsForBackupExport).not.toHaveBeenCalled()
    expect(mocks.getHistoryForBackupExport).not.toHaveBeenCalled()
  })
  it('blocks guests without querying private data', async () => {
    mocks.getCurrentUser.mockResolvedValue(null)
    expect((await GET(new Request('https://media-vault.app/api/backup'))).status).toBe(401)
    expect(mocks.getItemsForBackupExport).not.toHaveBeenCalled()
    expect(mocks.getHistoryForBackupExport).not.toHaveBeenCalled()
  })
  it('keeps JSON private/no-store and preserves notes/progress/provider identity', async () => {
    const response = await GET(new Request('https://media-vault.app/api/backup'))
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    const body = await response.json()
    expect(body.items[0]).toMatchObject({ notes: record.notes, progress: 5, external_source: 'anilist', external_id: '20' })
    expect(body.version).toBe(3)
    expect(body.history).toEqual(exportedHistory)
    expect(mocks.getHistoryForBackupExport).toHaveBeenCalled()
    expect(mocks.getCollectionsForBackupExport).toHaveBeenCalledWith([record.id])
  })
  it('keeps CSV available with private caching and does not leak database errors', async () => {
    const response = await GET(new Request('https://media-vault.app/api/backup?format=csv'))
    expect(response.headers.get('content-type')).toContain('text/csv')
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(mocks.getCollectionsForBackupExport).not.toHaveBeenCalled()
    expect(mocks.getHistoryForBackupExport).not.toHaveBeenCalled()
    mocks.getItemsForBackupExport.mockResolvedValue({ data: null, error: { message: 'Private database detail' } })
    expect(await (await GET(new Request('https://media-vault.app/api/backup'))).text()).not.toContain('Private database detail')
  })
  it('does not emit a partial JSON export when lists cannot be read', async () => {
    mocks.getCollectionsForBackupExport.mockResolvedValue({ lists: undefined, error: 'Could not read all lists.', warning: null })
    expect((await GET(new Request('https://media-vault.app/api/backup'))).status).toBe(500)
  })
  it('fails the whole private export when history cannot be read', async () => {
    mocks.getHistoryForBackupExport.mockResolvedValue({ history: undefined, error: 'Could not read complete history.' })
    const response = await GET(new Request('https://media-vault.app/api/backup'))
    expect(response.status).toBe(500)
    expect(await response.text()).toContain('Could not read complete history.')
  })
})
