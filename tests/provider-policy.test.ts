import { afterEach, describe, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidateTag: vi.fn() }))
import { assertProviderAccess, providerAccessAllowed, providerRequest, type ProviderOperation } from '../lib/provider-policy'
import { searchAniListCandidates, searchJikanCandidates, searchKitsuCandidates, searchShikimoriCandidates, searchCatalogPage, searchCatalogByMediaType } from '../lib/catalog-search'
import { findAniListImportMetadata, getAniListProviderDetails } from '../lib/anilist-import-enrichment'
import { resolveExactProviderUrl } from '../lib/quick-import-exact'
import { getDiscoverRecommendations, getUpcomingEpisodes } from '../lib/home-signals'
import { resolveQuickImport as retiredResolver } from '../lib/quick-import'
import type { MediaItem } from '../lib/media'

afterEach(() => vi.unstubAllGlobals())
const operations: ProviderOperation[] = ['search', 'details', 'exact-lookup', 'enrichment', 'refresh', 'relations', 'recommendations', 'schedule', 'user-import', 'page-identification']

describe('server provider access enforcement', () => {
  it.each(['OpenLibrary', 'AniList', 'anilist-mal', 'Jikan', 'myanimelist', 'Shikimori', 'Kitsu', 'unknown', 'future-provider', '__proto__'])('denies every operation for %s', provider => {
    for (const operation of operations) {
      expect(providerAccessAllowed(provider, operation)).toBe(false)
      expect(() => assertProviderAccess(provider, operation)).toThrow(/disabled by provider policy/)
    }
  })

  it('allows only TMDB search, details, and recommendations', () => {
    for (const operation of operations) {
      const allowed = ['search', 'details', 'exact-lookup', 'recommendations'].includes(operation)
      expect(providerAccessAllowed('tmdb', operation)).toBe(allowed)
      if (allowed) expect(() => assertProviderAccess('tmdb', operation)).not.toThrow()
      else expect(() => assertProviderAccess('tmdb', operation)).toThrow(/disabled by provider policy/)
    }
  })

  it.each(['https://graphql.anilist.co', 'https://api.jikan.moe/v4/anime/1', 'https://shikimori.one/api/animes', 'https://kitsu.io/api/edge/anime', 'https://api.mangadex.org/manga', 'https://unknown.example.org', 'https://api.themoviedb.org.attacker.org/3/movie/1', 'http://api.themoviedb.org/3/movie/1'])('blocks transport/cache lookup for %s', async url => {
    // Even a fetch implementation representing a warm Next cache must never be entered.
    const cachedFetch = vi.fn(async () => Response.json({ data: 'cached provider response' }))
    vi.stubGlobal('fetch', cachedFetch)
    await expect(providerRequest(url, { cache: 'force-cache', next: { revalidate: 3600 } }, 'details')).rejects.toMatchObject({ code: 'provider-policy-disabled' })
    expect(cachedFetch).not.toHaveBeenCalled()
  })

  it('uses bearer auth for TMDB and still denies Open Library before transport',async()=>{
    vi.stubEnv('TMDB_READ_ACCESS_TOKEN', 'synthetic-token')
    const fetch=vi.fn<typeof globalThis.fetch>(async()=>Response.json({id:1}));vi.stubGlobal('fetch',fetch)
    await providerRequest('https://api.themoviedb.org/3/movie/1',{cache:'force-cache'},'details')
    expect(new Headers(fetch.mock.calls[0][1]?.headers).get('Authorization')).toBe('Bearer synthetic-token')
    expect(fetch.mock.calls[0][1]?.redirect).toBe('error')
    await expect(providerRequest('https://openlibrary.org/works/OL1W.json',{cache:'force-cache'},'details')).rejects.toMatchObject({code:'provider-policy-disabled'})
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('blocks adapters, enrichment and exact aliases independently without a fallback request', async () => {
    const fetch = vi.fn(async () => Response.json({}))
    vi.stubGlobal('fetch', fetch)
    const attempts = [
      () => searchAniListCandidates(['Fixture'], 'ANIME'),
      () => searchJikanCandidates(['Fixture'], 'MANGA'),
      () => searchShikimoriCandidates(['Fixture'], 'ANIME'),
      () => searchKitsuCandidates(['Fixture'], 'MANGA'),
      () => findAniListImportMetadata('Local renamed title', 'Anime', { anilistId: '20' }),
      () => findAniListImportMetadata('Fixture', 'Manga', { malId: '1' }),
      () => getAniListProviderDetails(20, 'Anime', false),
      () => getAniListProviderDetails(1, 'Manga', true),
      () => searchCatalogByMediaType(['Fixture'], 'anime', 'ru'),
      () => retiredResolver('https://myanimelist.net/anime/1'),
      ...['primary', 'jikan', 'kitsu', 'shikimori'].map(source => () => searchCatalogPage('Fixture', 'manga', 'en', source as 'primary' | 'jikan' | 'kitsu' | 'shikimori')),
      ...['https://anilist.co/anime/20', 'https://myanimelist.net/anime/1', 'https://shikimori.me/animes/1', 'https://shikimori.one/animes/1'].map(url => () => resolveExactProviderUrl(new URL(url), AbortSignal.timeout(1000))),
    ]
    for (const attempt of attempts) await expect(attempt()).rejects.toMatchObject({ code: 'provider-policy-disabled' })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('does not schedule recommendations/airing or mutate existing personal items', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const item = Object.freeze({ id: 'stable-local-uuid', externalId: '20', externalSource: 'anilist', title: 'My title', type: 'Anime', notes: '**private**', progress: 5, totalProgress: 12, rating: 10, favorite: true, status: 'Watching', startedAt: '2026-01-01', completedAt: null }) as MediaItem
    const before = JSON.stringify(item)
    const items = Object.freeze([item]) as unknown as MediaItem[]
    expect(await getDiscoverRecommendations(items)).toEqual([])
    expect(await getUpcomingEpisodes(items)).toEqual([])
    expect(JSON.stringify(item)).toBe(before)
    expect(fetch).not.toHaveBeenCalled()
  })
})
