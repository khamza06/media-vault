import { afterEach, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import { getTmdbCandidateById, searchCatalogPage } from '../../lib/catalog-search'
import { isTmdbPreviewImage } from '../../lib/media-image-policy'

// Included only by the opt-in provider configuration. No application account is required.
afterEach(() => vi.unstubAllGlobals())

it('checks live TMDB Movie/TV search, localized Inception details and CDN delivery', async () => {
  expect(Boolean(process.env.TMDB_READ_ACCESS_TOKEN?.trim()), 'Set the TMDB Read Access Token in the shell').toBe(true)
  const transport = globalThis.fetch
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    const origin = new URL(input instanceof Request ? input.url : input).origin
    if (origin !== 'https://api.themoviedb.org' && origin !== 'https://image.tmdb.org') {
      throw new Error('Unexpected destination in TMDB smoke test.')
    }
    return transport(input, { ...init, redirect: 'error' })
  })

  const movie = await searchCatalogPage('Inception', 'movie', 'en', 'tmdb')
  expect(movie.data.some(row => row.id === 'tmdb:movie:27205' && row.title === 'Inception' && row.year === '2010')).toBe(true)
  const localized = await searchCatalogPage('Начало', 'movie', 'ru', 'tmdb', 1, 'ru')
  expect(localized.data.some(row => row.id === 'tmdb:movie:27205' && row.title === 'Начало')).toBe(true)
  const television = await searchCatalogPage('Breaking Bad', 'series', 'en', 'tmdb', 1, 'original')
  expect(television.data.some(row => row.id === 'tmdb:tv:1396' && row.title === 'Breaking Bad')).toBe(true)

  const details = await getTmdbCandidateById(27205, 'movie', 'ru')
  expect(details?.title).toBe('Начало')
  expect(Boolean(details?.description.trim())).toBe(true)
  const poster = details?.imageUrl ?? ''
  expect(isTmdbPreviewImage(poster)).toBe(true)
  expect(isTmdbPreviewImage(details?.tmdb?.backdropUrl ?? '')).toBe(true)
  const image = await fetch(poster, {
    method: 'HEAD', credentials: 'omit', signal: AbortSignal.timeout(5_000),
  })
  expect(image.ok).toBe(true)
  expect(image.headers.get('content-type')).toMatch(/^image\//)
}, 60_000)
