vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh() {} }) }))
import { render } from './render-with-preferences'
// @vitest-environment jsdom
import { cleanup, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import ProviderCredits from '../components/ProviderCredits'

afterEach(cleanup)

describe('provider credits', () => {
  it('shows exact TMDB wording and source links without publishing an unverified logo candidate', () => {
    render(<ProviderCredits />)
    const faq = screen.getByText('This product uses the TMDB API but is not endorsed or certified by TMDB.')
    expect(faq.closest('a')?.getAttribute('href')).toBe('https://www.themoviedb.org/faq/api')
    expect(screen.getByText('This application uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.')).toBeTruthy()
    expect(screen.getByText('Open Library access is disabled pending rights and attribution review.')).toBeTruthy()
    expect(screen.getByRole('img', { name: 'TMDB' }).getAttribute('src')).toBe('/tmdb-blue-short.svg')
    expect(screen.getByRole('link', { name: 'The Movie Database (TMDB)' }).getAttribute('href')).toBe('https://www.themoviedb.org')
    expect(screen.getByRole('link', { name: 'Open Library' }).getAttribute('href')).toBe('https://openlibrary.org')
    expect(screen.getByRole('link',{name:/Wikidata \(CC0\)/}).getAttribute('href')).toBe('https://www.wikidata.org/wiki/Wikidata:Licensing')
  })
})
