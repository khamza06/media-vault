import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
import { searchAniListCandidates, searchCatalogPage } from '../lib/catalog-search'
import { catalogCandidateToInput, getOwnedCatalogItem } from '../lib/catalog-view'
import type { CatalogSearchCandidate } from '../lib/catalog-types'

beforeEach(() => {
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => vi.unstubAllGlobals())

describe('anime-family provider access policy', () => {
  it.each([
    () => searchCatalogPage('Fixture', 'anime', 'ru', 'primary', 1, 'ru'),
    () => searchCatalogPage('Fixture', 'manga', 'en', 'primary', 1),
    () => searchAniListCandidates(['Fixture'], 'ANIME', { anilistId: 20 }),
  ])('rejects AniList catalog operations before transport or cache lookup', async operation => {
    const request = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', request)
    await expect(operation()).rejects.toMatchObject({ code: 'provider-policy-disabled', provider: 'anilist' })
    expect(request).not.toHaveBeenCalled()
  })
})

describe('catalog duplicate recognition with localized or ambiguous titles', () => {
  const base: CatalogSearchCandidate = { id: 'anilist:20', provider: 'AniList', title: 'Shared title', alternativeTitles: ['Общее название'], type: 'Anime', description: '', genres: '', imageUrl: '', score: 1, status: 'Planning', subtitle: null, totalProgress: '', year: null }

  it.each(['Anime', 'Manga', 'Manhwa', 'Manhua'])('never equates %s works from different providers using an equal number or translated title', type => {
    const candidate = { ...base, type }
    for (const externalSource of ['jikan', 'kitsu', 'shikimori']) {
      expect(getOwnedCatalogItem(candidate, [{ id: 'other', type, title: candidate.title, externalSource, externalId: '20' }])).toBeNull()
    }
  })

  it.each(['Anime', 'Manga', 'Manhwa', 'Manhua'])('recognizes a renamed %s by exact provider identity without mutating personal fields', type => {
    const item = { id: 'mine', type, title: 'Моё название', externalSource: 'anilist', externalId: '20', notes: 'Private synthetic notes', rating: 8, progress: 5, cover: 'custom' }
    const original = structuredClone(item)
    expect(getOwnedCatalogItem({ ...base, type }, [item])).toBe(item)
    expect(item).toEqual(original)
    expect(catalogCandidateToInput({ ...base, type }, item.notes).notes).toBe(item.notes)
  })

  it('retains manual-record title fallback and does not infer identity from an alternate title', () => {
    const manual = { id: 'manual', type: 'Anime', title: base.title, externalSource: null, externalId: null }
    expect(getOwnedCatalogItem(base, [manual])).toBe(manual)
    expect(getOwnedCatalogItem(base, [{ ...manual, title: 'Общее название' }])).toBeNull()
  })
})
