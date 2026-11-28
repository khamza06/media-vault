import nextEnv from '@next/env'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
import { searchCatalogPage, getTmdbProviderDetails } from '../../lib/catalog-search'
import { getAniListProviderDetails } from '../../lib/anilist-import-enrichment'

// Explicit opt-in suite: public provider reads only, never auth or database writes.
nextEnv.loadEnvConfig(process.cwd(), true)
afterEach(() => vi.unstubAllGlobals())

describe('live public catalog providers', () => {
  it('book search returns Open Library works with stable identities', async () => {
    const result = await searchCatalogPage('dune', 'book', 'en')
    expect(result.data.length).toBeGreaterThan(0)
    expect(result.data.every(item => item.id.startsWith('openlibrary:/works/'))).toBe(true)
  })
  it.each([
    ['movie', 'inception'], ['series', 'breaking bad'],
  ] as const)('%s search returns real results for %s', async (type, query) => {
    const result = await searchCatalogPage(query, type, 'en')
    expect(result.data.length).toBeGreaterThan(0)
    expect(result.data.length).toBeLessThanOrEqual(20)
    expect(result.data.some((item) => typeof item.externalRatingValue === 'number' && item.externalRatingValue > 0 && item.externalRatingValue <= 10)).toBe(true)
  })

  it.each(['anime', 'manga', 'manhwa', 'manhua'] as const)('denies %s search before network access', async type => {
    const fetch = vi.fn<typeof globalThis.fetch>()
    vi.stubGlobal('fetch', fetch)
    await expect(searchCatalogPage('synthetic title', type, 'en')).rejects.toMatchObject({ code: 'provider-policy-disabled' })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('denies AniList linked details before network access', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>()
    vi.stubGlobal('fetch', fetch)
    await expect(getAniListProviderDetails(20, 'Anime', false)).rejects.toMatchObject({ code: 'provider-policy-disabled' })
    expect(fetch).not.toHaveBeenCalled()
  })
  it.each([[27205, 'movie'], [1396, 'tv']] as const)('loads linked TMDB metadata for %s', async (id, type) => {
    const details = await getTmdbProviderDetails(id, type)
    expect(details?.provider).toBe('TMDB')
    expect(details?.description.length).toBeGreaterThan(0)
    expect(details?.year).toBeTruthy()
  })
})
