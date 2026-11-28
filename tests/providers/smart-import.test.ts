import env from '@next/env'
import { afterEach, describe, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
import { resolveQuickImport } from '../../lib/quick-import-resolver'
env.loadEnvConfig(process.cwd(), true)
afterEach(() => vi.unstubAllGlobals())

describe('live multilingual identification (public catalogs only)', () => {
  it.each([
    ['Russian movie', 'Начало', 'movie'], ['English series', 'Breaking Bad', 'series'], ['English book', 'Dune', 'book'],
  ] as const)('identifies %s title %s without changing personal fields', async (_language, title, type) => {
    const result = await resolveQuickImport(title, 'en', type)
    expect(result.candidates.length).toBeGreaterThan(0)
    expect(result.form.notes).toBe('')
    expect(result.requiresSelection).toBe(true)
  })
  it.each([
    ['English', 'synthetic anime title', 'anime'], ['Russian', 'синтетическое название', 'anime'],
    ['Korean', '가상 작품명', 'manhwa'], ['Chinese', '虚构作品名', 'manhua'],
  ] as const)('denies %s anime-family lookup before network access', async (_language, title, type) => {
    const fetch = vi.fn<typeof globalThis.fetch>()
    vi.stubGlobal('fetch', fetch)
    const result = await resolveQuickImport(title, 'en', type)
    expect(result.candidates).toEqual([])
    expect(result.warnings).toContain('provider-policy-disabled')
    expect(fetch).not.toHaveBeenCalled()
  })
  it.each(['https://anilist.co/anime/20/synthetic', 'https://myanimelist.net/anime/20/synthetic'])('denies exact anime provider lookup %s without traffic', async url => {
    const fetch = vi.fn<typeof globalThis.fetch>()
    vi.stubGlobal('fetch', fetch)
    const result = await resolveQuickImport(url, 'en')
    expect(result.candidates).toEqual([])
    expect(result.warnings).toContain('provider-policy-disabled')
    expect(fetch).not.toHaveBeenCalled()
  })
  it.each(['https://www.themoviedb.org/movie/27205', 'https://www.imdb.com/title/tt1375666/', 'https://openlibrary.org/works/OL893415W'])('preserves exact allowed provider identity for %s', async url => {
    const result = await resolveQuickImport(url, 'en')
    expect(result.candidates.length).toBeGreaterThan(0)
    expect(result.candidates[0].identification?.confidence).toBe('exact')
  })
})
