import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
const mocks = vi.hoisted(() => ({
  getCurrentUser: vi.fn(), from: vi.fn(), insert: vi.fn(), read: vi.fn(), revalidatePath: vi.fn(),
}))
vi.mock('../lib/auth/dal', () => ({ getCurrentUser: mocks.getCurrentUser }))
vi.mock('../lib/supabase/server', () => ({ createSupabaseServerClient: () => ({ from: mocks.from }) }))
vi.mock('../lib/data/backup-items', () => ({ readAllOwnedBackupItems: mocks.read }))
vi.mock('next/cache', () => ({ revalidatePath: mocks.revalidatePath }))

import { importAniListItems, importCsvItems, importMyAnimeListItems } from '../app/actions/import'

const notes = '  **Synthetic notes**\r\nDo not rewrite.  '
const imports = [
  { name: 'CSV', source: 'myanimelist', run: () => importCsvItems([{ title: 'Synthetic', type: 'manga', external_source: 'myanimelist', external_id: '20', notes, progress: 3, volume_progress: 2, rating: 8 }]) },
  { name: 'MAL', source: 'myanimelist', run: () => importMyAnimeListItems([{ title: 'Synthetic', type: 'manga', external_source: 'myanimelist', external_id: '20', notes, progress: 3, volume_progress: 2, rating: 8 }]) },
  { name: 'AniList', source: 'anilist', run: () => importAniListItems([{ title: 'Synthetic', type: 'anime', external_source: 'anilist', external_id: '20', notes, progress: 3, rating: 8 }]) },
]

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Unexpected network access') }))
  mocks.getCurrentUser.mockResolvedValue({ id: 'synthetic-owner', accessToken: 'synthetic-token' })
  mocks.read.mockResolvedValue({ data: [], error: null })
  mocks.from.mockReturnValue({ insert: mocks.insert })
  mocks.insert.mockReturnValue({ select: async () => ({ data: [{ id: 'synthetic-item' }], error: null }) })
})
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe.each(imports)('$name confirmed-write reliability', ({ source, run }) => {
  it('returns the confirmed import when cache invalidation throws, without repeating the write', async () => {
    mocks.revalidatePath.mockImplementationOnce(() => { throw new Error('synthetic-sensitive-cache-error') })
    await expect(run()).resolves.toMatchObject({ imported: 1, failed: 0, skipped: 0, error: null })
    expect(mocks.insert).toHaveBeenCalledTimes(1)
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/import')
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/summary')
    expect(console.warn).toHaveBeenCalledTimes(1)
    expect(console.warn).toHaveBeenCalledWith('Import saved, but view invalidation was unavailable.')
  })

  it('preserves IDs, owner and exact notes through both older-schema fallback levels', async () => {
    mocks.insert
      .mockReturnValueOnce({ select: async () => ({ data: null, error: { message: "Could not find the 'last_progress_at' column in the schema cache" } }) })
      .mockReturnValueOnce({ select: async () => ({ data: null, error: { message: 'column external_rating_label does not exist' } }) })
    await expect(run()).resolves.toMatchObject({ imported: 1, failed: 0, skipped: 0, error: null, usedExternalIdColumns: true })
    expect(mocks.insert).toHaveBeenCalledTimes(3)
    for (const [rows] of mocks.insert.mock.calls) {
      expect(rows).toEqual([expect.objectContaining({ user_id: 'synthetic-owner', external_source: source, external_id: '20', notes, rating: 8, progress: 3 })])
      if (source === 'myanimelist') expect(rows).toEqual([expect.objectContaining({ volume_progress: 2 })])
    }
    expect(mocks.insert.mock.calls[1][0][0]).not.toHaveProperty('last_progress_at')
    expect(mocks.insert.mock.calls[2][0][0]).not.toHaveProperty('external_rating_label')
    expect(mocks.read).toHaveBeenCalledWith(expect.anything(), 'synthetic-owner', expect.any(String))
  })

  it('does not retry a permission failure as an older schema or invalidate unsuccessful writes', async () => {
    mocks.insert.mockReturnValueOnce({ select: async () => ({ data: null, error: { message: 'permission denied for table items', code: '42501' } }) })
    await expect(run()).resolves.toMatchObject({ imported: 0, failed: 1, error: 'permission denied for table items' })
    expect(mocks.insert).toHaveBeenCalledTimes(1)
    expect(mocks.revalidatePath).not.toHaveBeenCalled()
  })

  it('rejects guests before database access', async () => {
    mocks.getCurrentUser.mockResolvedValue(null)
    await expect(run()).resolves.toMatchObject({ imported: 0, error: expect.stringContaining('sign in') })
    expect(mocks.read).not.toHaveBeenCalled()
    expect(mocks.from).not.toHaveBeenCalled()
  })
})
