// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { render } from './render-with-preferences'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import MovieTvDiscover from '../components/catalog/MovieTvDiscover'

vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(window.location.search), useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock('../components/lists/AddToListButton', () => ({ default: () => null }))

const inception = { id: 'tmdb:movie:27205', title: 'Inception', type: 'Movie', provider: 'TMDB', description: 'A thief enters dreams.', genres: 'Science Fiction, Action', imageUrl: 'https://image.tmdb.org/t/p/w500/inception.jpg', status: 'Released', score: 8.4, subtitle: null, totalProgress: '', year: '2010', tmdb: { mediaType: 'movie', backdropUrl: 'https://image.tmdb.org/t/p/w780/inception-backdrop.jpg', originalTitle: 'Inception', originalLanguage: 'en', voteCount: 35000 } }
const response = { data: [inception], page: 1, hasMore: true, provider: 'TMDB' }

beforeEach(() => {
  vi.useFakeTimers()
  window.history.replaceState(null, '', '/discover')
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => response })))
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals() })

describe('movie and TV discovery', () => {
  it('starts on unified movie discovery and uses the default trending feed', async () => {
    render(<MovieTvDiscover ownedItems={[]} lists={[]} />)
    await act(async () => { await vi.advanceTimersByTimeAsync(251) })
    expect(screen.getByRole('button', { name: 'Movies' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: 'TV shows' }).getAttribute('aria-pressed')).toBe('false')
    expect(screen.getByRole('button', { name: 'Preview Inception' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Preview Inception' }).querySelector('img')?.getAttribute('src')).toBe(inception.imageUrl)
    expect(screen.getByText('2010 · Movie')).toBeTruthy()
    expect(fetch).toHaveBeenCalledWith(expect.objectContaining({ search: expect.stringContaining('kind=movie') }), expect.objectContaining({ method: 'GET', cache: 'no-store' }))
  })

  it('uses the cover placeholder when the TMDB poster fails to load', async () => {
    render(<MovieTvDiscover ownedItems={[]} lists={[]} />)
    await act(async () => { await vi.advanceTimersByTimeAsync(251) })
    const card = screen.getByRole('button', { name: 'Preview Inception' })
    fireEvent.error(card.querySelector('img')!)
    expect(card.querySelector('img')).toBeNull()
    expect(screen.getByRole('img', { name: 'Inception cover placeholder' })).toBeTruthy()
  })

  it('shows a placeholder for missing artwork and suppresses repeated candidates across pages', async () => {
    const mockFetch = fetch as ReturnType<typeof vi.fn>
    mockFetch.mockResolvedValueOnce({ ok: true, json: async () => ({ ...response, data: [{ ...inception, imageUrl: '' }] }) })
    render(<MovieTvDiscover ownedItems={[]} lists={[]} />)
    await act(async () => { await vi.advanceTimersByTimeAsync(251) })
    expect(screen.getByRole('img', { name: 'Inception cover placeholder' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }))
    await act(async () => { await vi.advanceTimersByTimeAsync(1) })
    expect(screen.getAllByRole('button', { name: 'Preview Inception' })).toHaveLength(1)
  })

  it('switches to TV feeds and provides language and advanced source choices', async () => {
    render(<MovieTvDiscover ownedItems={[]} lists={[]} />)
    fireEvent.click(screen.getByRole('button', { name: 'TV shows' }))
    await act(async () => { await vi.advanceTimersByTimeAsync(251) })
    const request = (fetch as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[0] as URL
    expect(request.searchParams.get('kind')).toBe('tv')
    expect(request.searchParams.get('feed')).toBe('trending')
    expect(screen.getByRole('combobox', { name: 'Metadata language' })).toBeTruthy()
    fireEvent.click(screen.getByText('Advanced sources & filters'))
    expect(screen.getByRole('combobox', { name: 'Catalog source' })).toBeTruthy()
  })

  it('waits for explicit unified search submission and preserves the selected metadata language', async () => {
    render(<MovieTvDiscover ownedItems={[]} lists={[]} />)
    await act(async () => { await vi.advanceTimersByTimeAsync(251) })
    const mockFetch = fetch as ReturnType<typeof vi.fn>
    mockFetch.mockClear()
    fireEvent.change(screen.getByRole('textbox', { name: 'Search titles' }), { target: { value: 'Inception' } })
    await act(async () => { await vi.advanceTimersByTimeAsync(251) })
    expect(mockFetch).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Search' }))
    await act(async () => { await vi.advanceTimersByTimeAsync(251) })
    expect(mockFetch).toHaveBeenCalledWith('/api/catalog-search', expect.objectContaining({ method: 'POST', body: expect.stringContaining('"source":"primary"') }))
  })

  it('allows title search without a genre when the selected browse feed requires one', async () => {
    window.history.replaceState(null, '', '/discover?type=movie&feed=genre')
    render(<MovieTvDiscover ownedItems={[]} lists={[]} />)
    await act(async () => { await vi.advanceTimersByTimeAsync(251) })
    expect(fetch).not.toHaveBeenCalled()
    fireEvent.change(screen.getByRole('textbox', { name: 'Search titles' }), { target: { value: 'Inception' } })
    fireEvent.click(screen.getByRole('button', { name: 'Search' }))
    await act(async () => { await vi.advanceTimersByTimeAsync(251) })
    expect(fetch).toHaveBeenCalledWith('/api/catalog-search', expect.objectContaining({ body: expect.stringContaining('Inception') }))
    expect(screen.getByRole('button', { name: 'Preview Inception' })).toBeTruthy()
  })

  it('debounces local suggestions and recognizes an already saved TMDB title', async () => {
    window.history.replaceState(null, '', '/discover?type=movie&source=local')
    render(<MovieTvDiscover ownedItems={[{ id: 'saved-1', title: 'Inception', type: 'Movie', externalSource: 'TMDB', externalId: '27205' }]} lists={[]} />)
    await act(async () => { await vi.advanceTimersByTimeAsync(251) })
    const mockFetch = fetch as ReturnType<typeof vi.fn>
    mockFetch.mockClear()
    fireEvent.change(screen.getByRole('textbox', { name: 'Search titles' }), { target: { value: 'Inception' } })
    expect(mockFetch).not.toHaveBeenCalled()
    await act(async () => { await vi.advanceTimersByTimeAsync(251) })
    expect(mockFetch).toHaveBeenCalledWith('/api/catalog-search', expect.objectContaining({ method: 'POST', body: expect.stringContaining('"source":"local-only"') }))
    expect(screen.getByRole('link', { name: 'Open saved title' }).getAttribute('href')).toBe('/items/saved-1')
  })

  it('maps the series route to TV discovery and restores prior filters on browser back', async () => {
    window.history.replaceState(null, '', '/discover?type=series&feed=on_the_air')
    render(<MovieTvDiscover ownedItems={[]} lists={[]} />)
    expect(screen.getByRole('button', { name: 'TV shows' }).getAttribute('aria-pressed')).toBe('true')
    await act(async () => { await vi.advanceTimersByTimeAsync(251) })
    const request = (fetch as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[0] as URL
    expect(request.searchParams.get('kind')).toBe('tv')
    expect(request.searchParams.get('feed')).toBe('on_the_air')
    window.history.replaceState(null, '', '/discover?type=movie&feed=popular')
    fireEvent(window, new PopStateEvent('popstate'))
    expect(screen.getByRole('button', { name: 'Movies' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('opens a rich title preview with backdrop and TMDB provenance', async () => {
    Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function (this: HTMLDialogElement) { this.open = true } })
    Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value: function (this: HTMLDialogElement) { this.open = false } })
    const mockFetch = fetch as ReturnType<typeof vi.fn>
    mockFetch.mockResolvedValueOnce({ ok: true, json: async () => response })
    render(<MovieTvDiscover ownedItems={[]} lists={[]} />)
    await act(async () => { await vi.advanceTimersByTimeAsync(251) })
    mockFetch.mockResolvedValueOnce({ ok: true, json: async () => ({ data: inception }) })
    fireEvent.click(screen.getByRole('button', { name: 'Preview Inception' }))
    expect(screen.getByRole('dialog', { name: 'Inception' })).toBeTruthy()
    expect(document.querySelector('img[src*="inception-backdrop"]')).toBeTruthy()
    expect(screen.getByText('TMDB details')).toBeTruthy()
    expect(screen.getByText('Original language')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'TMDB API attribution details' }).getAttribute('href')).toBe('https://www.themoviedb.org/faq/api')
    cleanup()
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
  })
})
