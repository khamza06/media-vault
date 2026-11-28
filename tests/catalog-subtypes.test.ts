import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
import { searchAniListCandidates, searchCatalogByMediaType, searchCatalogPage } from '../lib/catalog-search'

beforeEach(() => {
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => vi.unstubAllGlobals())

describe('catalog subtype search', () => {
  it('denies exact AniList and MAL identity lookups before transport', async () => {
    const fetchMock = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetchMock)
    await expect(searchAniListCandidates([''], 'ANIME', { anilistId: 20 })).rejects.toMatchObject({ code: 'provider-policy-disabled' })
    await expect(searchAniListCandidates([''], 'ANIME', { malId: 20 })).rejects.toMatchObject({ code: 'provider-policy-disabled' })
    expect(fetchMock).not.toHaveBeenCalled()
  })
  it.each(['manhwa', 'manhua'] as const)('denies formerly supported %s search before transport or fallback', async type => {
    const fetchMock = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetchMock)
    await expect(searchCatalogPage('Fixture', type, 'en', 'primary', 2)).rejects.toMatchObject({ code: 'provider-policy-disabled' })
    await expect(searchCatalogByMediaType(['Fixture'], type, 'en')).rejects.toMatchObject({ code: 'provider-policy-disabled' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each(['jikan', 'kitsu', 'shikimori'] as const)('does not query the denied %s subtype catalog', async provider => {
    const fetchMock = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetchMock)
    await expect(searchCatalogPage('Fixture', 'manhua', 'en', provider, 2)).rejects.toMatchObject({ code: 'provider-policy-disabled' })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
