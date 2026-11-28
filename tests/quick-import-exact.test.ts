import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
import { exactProviderReference, resolveExactProviderUrl } from '../lib/quick-import-exact'
beforeEach(() => vi.stubEnv('TMDB_READ_ACCESS_TOKEN', 'fixture-read-only'))
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })
describe('exact catalog resources', () => {
  it.each(['https://evilmyanimelist.net/anime/20', 'https://myanimelist.net.attacker.org/anime/20', 'https://evilthemoviedb.org/movie/1'])('does not trust lookalike host %s', url => expect(exactProviderReference(new URL(url))).toBeNull())
  it.each([
    'https://anilist.co/anime/20/Incorrect',
    'https://myanimelist.net/anime/20/Incorrect',
    'https://shikimori.one/animes/20',
  ])('denies exact catalog resource %s before transport or fallback', async url => {
    const fetch = vi.fn<typeof globalThis.fetch>()
    vi.stubGlobal('fetch', fetch)
    await expect(resolveExactProviderUrl(new URL(url), AbortSignal.timeout(1000))).rejects.toMatchObject({ code: 'provider-policy-disabled' })
    expect(fetch).not.toHaveBeenCalled()
  })
  it('resolves exact Movie and IMDb references exclusively through the TMDB API', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async input => {
      const url = new URL(String(input))
      if (url.pathname === '/3/find/tt0111161') return Response.json({ movie_results: [{ id: 78 }], tv_results: [] })
      if (url.pathname === '/3/movie/78') return Response.json({ id: 78, title: 'Fixture movie' })
      return Response.json({})
    })
    vi.stubGlobal('fetch', fetch)
    for (const url of ['https://www.themoviedb.org/movie/78-some-slug', 'https://www.imdb.com/title/tt0111161/']) {
      expect(await resolveExactProviderUrl(new URL(url), AbortSignal.timeout(1000)))
        .toMatchObject([{ id: 'tmdb:movie:78', title: 'Fixture movie' }])
    }
    expect(fetch.mock.calls.every(([request]) => new URL(String(request)).origin === 'https://api.themoviedb.org')).toBe(true)
  })
  it('recognizes an exact Open Library resource but denies lookup before transport', async () => {
    const url = new URL('https://openlibrary.org/works/OL1W')
    expect(exactProviderReference(url)).toEqual({ provider: 'openlibrary', kind: 'book', id: 'OL1W' })
    const fetch = vi.fn<typeof globalThis.fetch>()
    vi.stubGlobal('fetch', fetch)
    await expect(resolveExactProviderUrl(url, AbortSignal.timeout(1000))).rejects.toMatchObject({ code: 'provider-policy-disabled', provider: 'openlibrary' })
    expect(fetch).not.toHaveBeenCalled()
  })
})
