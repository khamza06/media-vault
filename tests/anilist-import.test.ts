vi.mock('server-only', () => ({}))
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ getCurrentUser: vi.fn(), from: vi.fn(), insert: vi.fn(), eq: vi.fn(), revalidatePath: vi.fn(), findAniListImportMetadata: vi.fn() }))
vi.mock('../lib/auth/dal', () => mocks)
vi.mock('../lib/supabase/server', () => ({ createSupabaseServerClient: () => ({ from: mocks.from }) }))
vi.mock('../lib/anilist-import-enrichment', () => mocks)
vi.mock('../lib/data/backup-items', () => ({ readAllOwnedBackupItems: async (_client: unknown, userId: string) => { mocks.eq('user_id', userId); return mocks.from().in() } }))
vi.mock('../lib/data/storage', () => ({ deleteOwnedCoverByPublicUrl: vi.fn() }))
vi.mock('next/cache', () => mocks)

import { fetchAniListLibraryByUsername, importAniListItems, importCsvItems, importMyAnimeListItems, type AniListImportCandidate } from '../app/actions/import'

const notes = '  # Notes\n\n**Keep this**  \n> Exactly as written.\n'
const candidate: AniListImportCandidate = { title: 'Fixture Anime', type: 'anime', external_id: '20', external_source: 'anilist', external_score: 8.3, notes, progress: 5, rating: 8, status: 'Re-Watching', started_at: '2024-02-29', completed_at: '2024-03-01', total_progress: 12 }

beforeEach(() => {
  vi.resetAllMocks()
  mocks.getCurrentUser.mockResolvedValue({ id: 'fixture-owner', accessToken: 'test-access-token' })
  const query = { data: [], error: null, select: vi.fn(), eq: mocks.eq, in: vi.fn(), insert: mocks.insert }
  query.select.mockReturnValue(query)
  mocks.eq.mockReturnValue(query)
  query.in.mockResolvedValue({ data: [], error: null })
  mocks.insert.mockReturnValue({ select: async () => ({ data: [{ id: 'fixture-inserted' }], error: null }) })
  mocks.from.mockReturnValue(query)
})
afterEach(() => vi.unstubAllGlobals())

describe('AniList username import disabled', () => {
  it('returns policy denial without network or database access', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    expect(await fetchAniListLibraryByUsername('fixture-user')).toMatchObject({ candidates: [], error: expect.stringContaining('disabled by provider policy') })
    expect(fetch).not.toHaveBeenCalled()
    expect(mocks.from).not.toHaveBeenCalled()
  })
})

describe('AniList selected import', () => {
  it('inserts only current-owner data, preserving notes, progress and dates', async () => {
    const result = await importAniListItems([candidate])
    expect(result.imported).toBe(1)
    expect(mocks.eq).toHaveBeenCalledWith('user_id', 'fixture-owner')
    expect(mocks.insert).toHaveBeenCalledWith([expect.objectContaining({ user_id: 'fixture-owner', external_source: 'anilist', external_id: '20', external_rating_value: 8.3, notes, progress: 5, started_at: '2024-02-29', completed_at: '2024-03-01', status: 'Re-Watching' })])
    expect(mocks.findAniListImportMetadata).not.toHaveBeenCalled()
  })

  it('skips matching identities but preserves distinct IDs with the same title', async () => {
    mocks.insert.mockReturnValueOnce({ select: async () => ({ data: [{ id: 'one' }, { id: 'two' }], error: null }) })
    const result = await importAniListItems([candidate, { ...candidate, title: 'Alternate title' }, { ...candidate, external_id: '99', title: '  FIXTURE ANIME  ' }])
    expect(result).toMatchObject({ imported: 2, skipped: 1, failed: 0 })
    expect(mocks.insert.mock.calls[0][0]).toHaveLength(2)
  })

  it('skips items already in the owner vault instead of overwriting them', async () => {
    const query = mocks.from()
    query.in.mockResolvedValue({ data: [{ title: candidate.title, type: 'Anime', external_source: 'anilist', external_id: '20' }], error: null })
    expect(await importAniListItems([candidate])).toMatchObject({ imported: 0, skipped: 1 })
    expect(mocks.insert).not.toHaveBeenCalled()
  })

  it('ignores invalid entries and invalid serialized dates safely', async () => {
    const invalid = null as unknown as AniListImportCandidate
    await expect(importAniListItems([invalid, { ...candidate, started_at: '2024-04-31' }])).resolves.toMatchObject({ imported: 1, skipped: 1 })
    expect(mocks.insert.mock.calls[0][0][0].started_at).toBeNull()
  })

  it('blocks guests without contacting the database or providers', async () => {
    mocks.getCurrentUser.mockResolvedValue(null)
    expect((await importAniListItems([candidate])).imported).toBe(0)
    expect((await fetchAniListLibraryByUsername('fixture-user')).error).toContain('sign in')
    expect(mocks.from).not.toHaveBeenCalled()
  })

  it('preserves separate MAL source tags, URLs and notes without enrichment', async () => {
    const result = await importMyAnimeListItems([{ title: 'MAL fixture', type: 'anime', external_source: 'myanimelist', external_id: '1', notes, progress: 3 }])
    expect(result.imported).toBe(1)
    expect(mocks.findAniListImportMetadata).not.toHaveBeenCalled()
    expect(mocks.insert).toHaveBeenCalledWith([expect.objectContaining({ external_source: 'myanimelist', external_id: '1', external_url: 'https://myanimelist.net/anime/1', notes, progress: 3 })])
  })
  it('keeps distinct same-title MAL works and distinguishes anime/manga IDs', async () => {
    mocks.insert.mockReturnValueOnce({ select: async () => ({ data: [{ id: 'one' }, { id: 'two' }, { id: 'three' }], error: null }) })
    const base = { title: 'Same', external_source: 'myanimelist' as const, notes }
    expect(await importMyAnimeListItems([
      { ...base, type: 'anime', external_id: '1' },
      { ...base, type: 'anime', external_id: '2' },
      { ...base, type: 'manga', external_id: '1' },
    ])).toMatchObject({ imported: 3, skipped: 0 })
    expect(mocks.insert.mock.calls[0][0]).toHaveLength(3)
  })
  it('keeps distinct same-title CSV identities but still skips manual duplicates', async () => {
    mocks.insert.mockReturnValueOnce({ select: async () => ({ data: [{ id: 'one' }, { id: 'two' }], error: null }) })
    const base = { title: 'Same', type: 'movie' as const, external_source: 'tmdb', notes }
    expect(await importCsvItems([
      { ...base, external_id: '1' }, { ...base, external_id: '2' }, { ...base, external_id: null, external_source: null },
    ])).toMatchObject({ imported: 2, skipped: 1 })
  })

  it('does not tag a generic CSV row as an AniList or MAL import', async () => {
    const result = await importCsvItems([{ title: 'CSV fixture', type: 'manga', notes, progress: 7 }])
    expect(result.imported).toBe(1)
    const row = mocks.insert.mock.calls[0][0][0] as Record<string, unknown>
    expect(row).toMatchObject({ notes, progress: 7, type: 'Manga', user_id: 'fixture-owner' })
    expect(row).not.toHaveProperty('external_source')
  })

  it('rejects invalid nonempty CSV numbers at the server boundary while retaining valid and empty rows', async () => {
    mocks.insert.mockReturnValue({ select: async () => ({ data: [{ id: 'one' }, { id: 'two' }], error: null }) })
    const result = await importCsvItems([
      { title: 'Invalid rating', type: 'book', rating: 'oops' } as never,
      { title: 'Invalid progress', type: 'book', progress: 'three' } as never,
      { title: 'Overflow', type: 'book', progress: 2147483648, notes: '' },
      { title: 'Valid', type: 'book', rating: 10, progress: 0, notes },
      { title: 'Empty', type: 'book', rating: null, progress: null, notes: '' },
    ])
    expect(result).toMatchObject({ imported: 2, invalid: 3, skipped: 3, failed: 0 })
    const rows = mocks.insert.mock.calls[0][0]
    expect(rows).toHaveLength(2)
    expect(rows).toEqual([
      expect.objectContaining({ title: 'Valid', rating: 10, progress: 0, notes, user_id: 'fixture-owner' }),
      expect.objectContaining({ title: 'Empty', rating: null, progress: 0, user_id: 'fixture-owner' }),
    ])
  })
})

describe('MAL runtime validation', () => {
  it.each([null, { title: 'Invalid', type: 'anime', external_source: 'myanimelist', status: 42 }])('rejects malformed candidate %j without throwing', async value => {
    await expect(importMyAnimeListItems([value] as never)).resolves.toMatchObject({ imported: 0, failed: 1, skipped: 0, error: expect.stringContaining('No valid') })
    expect(mocks.insert).not.toHaveBeenCalled()
  })
})

describe('MAL bounded import regressions', () => {
  const mal = { title: 'Fixture', type: 'anime' as const, external_source: 'myanimelist' as const, external_id: '20', notes }

  it('accounts for mixed malformed selections and only inserts valid rows', async () => {
    const invalid = [null, [], 'bad', 42, { ...mal, status: 42 }, { ...mal, progress: {} }, { ...mal, notes: [] }]
    await expect(importMyAnimeListItems([...invalid, mal] as never)).resolves.toMatchObject({ imported: 1, skipped: invalid.length, failed: 0, error: null })
    expect(mocks.insert).toHaveBeenCalledWith([expect.objectContaining({ user_id: 'fixture-owner', notes })])
    expect(mocks.findAniListImportMetadata).not.toHaveBeenCalled()
  })

  it.each(['anime', 'manga'] as const)('preserves %s notes, URL and normalization', async type => {
    const url = `https://myanimelist.net/${type}/20/Fixture`
    expect(await importMyAnimeListItems([{ ...mal, type, external_url: url, status: type === 'anime' ? 'WATCHING' : 'reading', rating: 8, progress: 3 }])).toMatchObject({ imported: 1, failed: 0 })
    expect(mocks.insert).toHaveBeenCalledWith([expect.objectContaining({ notes, external_url: url, rating: 8, progress: 3, status: type === 'anime' ? 'Watching' : 'Reading' })])
  })

  it('retains optional defaults and invalid numeric range normalization', async () => {
    expect(await importMyAnimeListItems([{ ...mal, status: undefined, rating: 11, progress: -1, external_id: null }])).toMatchObject({ imported: 1 })
    expect(mocks.insert).toHaveBeenCalledWith([expect.objectContaining({ rating: null, progress: 0, status: 'Planning', external_id: 'anime::fixture' })])
  })

  it('skips a duplicate retry only within the current owner vault', async () => {
    const query = mocks.from()
    query.in.mockResolvedValueOnce({ data: [], error: null })
      .mockResolvedValueOnce({ data: [{ title: 'Fixture', type: 'Anime', external_source: 'myanimelist', external_id: '20' }], error: null })
      .mockResolvedValueOnce({ data: [], error: null })
    expect(await importMyAnimeListItems([mal, mal])).toMatchObject({ imported: 1, skipped: 1 })
    expect(await importMyAnimeListItems([mal])).toMatchObject({ imported: 0, skipped: 1 })
    expect(mocks.insert).toHaveBeenCalledTimes(1)
    mocks.getCurrentUser.mockResolvedValue({ id: 'second-fixture-owner', accessToken: 'synthetic' })
    expect(await importMyAnimeListItems([mal])).toMatchObject({ imported: 1, skipped: 0 })
    expect(mocks.eq.mock.calls).toEqual([['user_id', 'fixture-owner'], ['user_id', 'fixture-owner'], ['user_id', 'second-fixture-owner']])
    expect(mocks.insert.mock.calls[1][0]).toEqual([expect.objectContaining({ user_id: 'second-fixture-owner' })])
  })

  it('blocks anonymous MAL imports before reads or writes', async () => {
    mocks.getCurrentUser.mockResolvedValue(null)
    expect(await importMyAnimeListItems([mal])).toMatchObject({ imported: 0, error: expect.stringContaining('sign in') })
    expect(mocks.from).not.toHaveBeenCalled()
    expect(mocks.insert).not.toHaveBeenCalled()
  })
})
