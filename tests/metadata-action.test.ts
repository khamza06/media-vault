vi.mock('server-only', () => ({}))
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ getCurrentUser: vi.fn(), from: vi.fn(), update: vi.fn(), eq: vi.fn(), findAniListImportMetadata: vi.fn(), getTmdbCandidateById: vi.fn(), searchTmdbCandidatesByType: vi.fn(), revalidatePath: vi.fn() }))
vi.mock('../lib/auth/dal', () => mocks)
vi.mock('../lib/supabase/server', () => ({ createSupabaseServerClient: () => ({ from: mocks.from }) }))
vi.mock('../lib/anilist-import-enrichment', () => mocks)
vi.mock('../lib/catalog-search', () => ({ ...mocks, isCatalogSearchProviderError: () => false }))
vi.mock('next/cache', () => mocks)
import { refreshCurrentUserItemMetadata } from '../app/actions/metadata'

const ownedItem = { id: 'fixture-item', title: 'Local title', type: 'Anime', external_source: 'anilist', external_id: '20', image_url: 'https://example.com/my-cover.png', genres: ['Drama'], total_progress: 12, notes: '  **My notes**\n', progress: 5, rating: 9, status: 'Watching', favorite: true }
const metadata = { externalRatingLabel: 'AniList', externalRatingValue: 8.3, imageUrl: 'https://example.com/provider-cover.png', genres: ['Action'], totalProgress: 24 }

beforeEach(() => {
  vi.resetAllMocks()
  mocks.getCurrentUser.mockResolvedValue({ id: 'fixture-owner', accessToken: 'test-access-token' })
  const query = { select: vi.fn(), eq: mocks.eq, order: vi.fn(), update: mocks.update, maybeSingle: vi.fn() }
  query.select.mockReturnValue(query)
  mocks.eq.mockReturnValue(query)
  mocks.update.mockReturnValue(query)
  query.order.mockResolvedValue({ data: [ownedItem], error: null })
  query.maybeSingle.mockResolvedValue({ data: { id: ownedItem.id }, error: null })
  mocks.from.mockReturnValue(query)
  mocks.findAniListImportMetadata.mockResolvedValue(metadata)
})

describe('metadata refresh writes', () => {
  it('preserves all local anime tracking and metadata without lookup or writes', async () => {
    const before = JSON.stringify(ownedItem)
    expect(await refreshCurrentUserItemMetadata()).toMatchObject({ checked: 1, updated: 0, skipped: 1, error: expect.stringContaining('disabled by policy') })
    expect(mocks.findAniListImportMetadata).not.toHaveBeenCalled()
    expect(mocks.update).not.toHaveBeenCalled()
    expect(JSON.stringify(ownedItem)).toBe(before)
  })

  it('does not refresh TMDB data or overwrite any personal fields while rights are unresolved',async()=>{
    mocks.from().order.mockResolvedValue({data:[{...ownedItem,type:'Movie',external_source:'tmdb',external_id:'1'}],error:null})
    expect(await refreshCurrentUserItemMetadata()).toMatchObject({skipped:1,updated:0})
    expect(mocks.getTmdbCandidateById).not.toHaveBeenCalled()
    expect(mocks.searchTmdbCandidatesByType).not.toHaveBeenCalled()
    expect(mocks.update).not.toHaveBeenCalled()
  })
  it('does not update when the provider cannot identify an item', async () => {
    mocks.findAniListImportMetadata.mockResolvedValue(null)
    expect(await refreshCurrentUserItemMetadata()).toMatchObject({ skipped: 1, updated: 0 })
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it('never routes a legacy Jikan identity through AniList enrichment', async () => {
    mocks.from().order.mockResolvedValue({ data: [{ ...ownedItem, external_source: 'jikan', external_id: 'jikan:anime:1' }], error: null })
    expect(await refreshCurrentUserItemMetadata()).toMatchObject({ skipped: 1, updated: 0 })
    expect(mocks.findAniListImportMetadata).not.toHaveBeenCalled()
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it.each(['anilist', 'jikan', 'myanimelist', 'shikimori', 'kitsu', 'unknown'])('does not substitute TMDB refresh for a movie linked to %s', async external_source => {
    mocks.from().order.mockResolvedValue({ data: [{ ...ownedItem, type: 'Movie', external_source }], error: null })
    expect(await refreshCurrentUserItemMetadata()).toMatchObject({ skipped: 1, updated: 0 })
    expect(mocks.getTmdbCandidateById).not.toHaveBeenCalled()
    expect(mocks.searchTmdbCandidatesByType).not.toHaveBeenCalled()
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it('does not access items for guests', async () => {
    mocks.getCurrentUser.mockResolvedValue(null)
    expect(await refreshCurrentUserItemMetadata()).toMatchObject({ checked: 0, updated: 0 })
    expect(mocks.from).not.toHaveBeenCalled()
  })
})
