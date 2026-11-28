// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CatalogSearchCandidate } from '../lib/catalog-types'
import TmdbRelatedDetails from '../components/catalog/TmdbRelatedDetails'
import { LocaleProvider } from '../components/LocaleProvider'

vi.mock('../components/MetadataPreferencesProvider', () => ({ useMetadataPreferences: () => ({ metadataLanguage: 'en' }) }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const series: CatalogSearchCandidate = {
  id: 'tmdb:tv:17', type: 'TV Series', provider: 'TMDB', title: 'Synthetic Series',
  description: '', genres: '', imageUrl: '', subtitle: null, score: 0, status: 'Planning', year: null, totalProgress: '',
  tmdb: { mediaType: 'tv', seasons: [{ name: 'Season 1', seasonNumber: 1, episodeCount: 2 }] },
}

describe('TMDB related title preview', () => {
  it('loads episodes only after selecting a season and uses the preview language', async () => {
    const request = vi.fn().mockResolvedValue(Response.json({
      data: { episodes: [{ id: 100, name: 'Pilot fixture', episodeNumber: 1, airDate: '2018-07-01', overview: 'Fixture.' }] },
    }))
    vi.stubGlobal('fetch', request)
    render(<LocaleProvider locale="en"><TmdbRelatedDetails candidate={series} metadataLanguage="ru" /></LocaleProvider>)
    expect(request).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Season 1 · 2 episodes' }))
    expect(await screen.findByText(/Pilot fixture/)).toBeTruthy()
    const params = new URL(request.mock.calls[0][0], 'https://fixture.test').searchParams
    expect(Object.fromEntries(params)).toEqual({ kind: 'season', id: 'tmdb:tv:17', season: '1', language: 'ru' })
  })

  it('shows a non-blocking failure for collection details without exposing an upstream response', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ error: 'Synthetic upstream error' }, { status: 503 })))
    const movie: CatalogSearchCandidate = { ...series, id: 'tmdb:movie:20', type: 'Movie', tmdb: { mediaType: 'movie', collection: 'Fixture collection', collectionId: 14 } }
    render(<LocaleProvider locale="en"><TmdbRelatedDetails candidate={movie} /></LocaleProvider>)
    fireEvent.click(screen.getByRole('button', { name: 'View Fixture collection' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('TMDB details are unavailable.'))
  })
})
