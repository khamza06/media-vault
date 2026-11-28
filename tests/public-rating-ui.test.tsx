// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import DiscoveryHubView from '../components/DiscoveryHubView'
import PublicVaultExplorer from '../components/public/PublicVaultExplorer'
import { LocaleProvider } from '../components/LocaleProvider'
import { toMediaItem } from '../lib/media'

const navigation = vi.hoisted(() => ({
  params: new URLSearchParams(),
  replace: vi.fn(),
}))
vi.mock('next/navigation', () => ({
  usePathname: () => '/vault-fixture',
  useRouter: () => ({ replace: navigation.replace }),
  useSearchParams: () => navigation.params,
}))
vi.mock('../components/ui/AppSelect', () => ({
  default: ({ ariaLabel, onValueChange, options, value }: {
    ariaLabel: string; onValueChange: (value: string) => void; options: { label: string; value: string }[]; value: string
  }) => (
    <select aria-label={ariaLabel} value={value} onChange={event => onValueChange(event.target.value)}>
      {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  ),
}))

const fixtures = [
  toMediaItem({
    id: 'a', title: 'Saved Anime', type: 'Anime', status: 'Watching', created_at: '2026-01-01',
    rating: 10, external_rating_label: 'Private source rating', external_rating_value: 9,
  }),
  toMediaItem({ id: 'b', title: 'Saved Manga', type: 'Manga', status: 'Reading', rating: 3, created_at: '2026-02-01' }),
]
const hub = { availableGenres: [], items: fixtures, totalCount: fixtures.length }
function renderWithLocale(ui: ReactNode, locale: 'en' | 'ru' = 'en') {
  return render(<LocaleProvider locale={locale}>{ui}</LocaleProvider>)
}

afterEach(cleanup)
beforeEach(() => {
  navigation.params = new URLSearchParams()
  navigation.replace.mockReset()
})

describe('public rating controls', () => {
  it('ignores legacy public profile rating filters and uses recent ordering', () => {
    navigation.params = new URLSearchParams('rating=9plus&sort=rating-desc')
    renderWithLocale(<PublicVaultExplorer items={fixtures} />)

    expect(screen.getAllByRole('heading', { level: 2 }).map(heading => heading.textContent)).toEqual(['Saved Manga', 'Saved Anime'])
    expect(screen.queryByRole('combobox', { name: 'Rating filter' })).toBeNull()
    const sort = screen.getByRole('combobox', { name: 'Sort public vault' }) as HTMLSelectElement
    expect(sort.value).toBe('recent')
    expect(within(sort).queryByRole('option', { name: 'Highest rating' })).toBeNull()
    expect(screen.queryByText(/\/10|Private source rating/)).toBeNull()

    fireEvent.change(sort, { target: { value: 'title-asc' } })
    expect(navigation.replace).toHaveBeenCalledWith('/vault-fixture?sort=title-asc', { scroll: false })
  })

  it('keeps public title sorting and type and status filters', () => {
    navigation.params = new URLSearchParams('sort=title-asc&rating=unrated')
    const view = renderWithLocale(<PublicVaultExplorer items={fixtures} />)
    expect(screen.getAllByRole('heading', { level: 2 }).map(heading => heading.textContent)).toEqual(['Saved Anime', 'Saved Manga'])

    navigation.params = new URLSearchParams('type=Manga&status=Reading&rating=9plus')
    view.rerender(<LocaleProvider locale="en"><PublicVaultExplorer items={fixtures} /></LocaleProvider>)
    expect(screen.getByRole('heading', { name: 'Saved Manga' })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'Saved Anime' })).toBeNull()
  })

  it('distinguishes an empty profile and an ordinary no-match filter', () => {
    navigation.params = new URLSearchParams('rating=9plus&q=missing')
    const view = renderWithLocale(<PublicVaultExplorer items={fixtures} />)
    expect(screen.getByText('No items match these filters.')).toBeTruthy()
    view.rerender(<LocaleProvider locale="en"><PublicVaultExplorer items={[]} /></LocaleProvider>)
    expect(screen.getByText('No public items yet.')).toBeTruthy()
  })

  it.each(['grid', 'list'])('hides stale rating controls and card ratings in public %s mode', layout => {
    navigation.params = new URLSearchParams(`view=${layout}&ratingMin=8&ratingMax=9&sort=rating&preset=masters&status=Reading`)
    renderWithLocale(<DiscoveryHubView {...hub} />)
    expect(screen.queryByRole('slider')).toBeNull()
    expect(screen.queryByText(/\/10|Private source rating|rating: 8-9/i)).toBeNull()
    expect(screen.getByText('status: Reading')).toBeTruthy()
    const sort = screen.getByRole('combobox', { name: 'Sort results' }) as HTMLSelectElement
    expect(sort.value).toBe('recent')
    expect(within(sort).queryByRole('option', { name: 'Rating (High-Low)' })).toBeNull()
    fireEvent.change(sort, { target: { value: 'title' } })
    expect(navigation.replace).toHaveBeenCalledWith(`/vault-fixture?view=${layout}&status=Reading&sortBy=title`, { scroll: false })
  })

  it('keeps owner rating controls, sort and badges', () => {
    navigation.params = new URLSearchParams('ratingMin=8&ratingMax=9&sortBy=rating')
    renderWithLocale(<DiscoveryHubView {...hub} isOwnerView />)
    expect(screen.getAllByRole('slider')).not.toHaveLength(0)
    expect(screen.getByText('rating: 8-9')).toBeTruthy()
    expect(screen.getByText('10/10')).toBeTruthy()
    const sort = screen.getByRole('combobox', { name: 'Sort results' }) as HTMLSelectElement
    expect(sort.value).toBe('rating')
    fireEvent.change(sort, { target: { value: 'title' } })
    expect(navigation.replace).toHaveBeenCalledWith('/vault-fixture?ratingMin=8&ratingMax=9&sortBy=title', { scroll: false })
  })

  it('distinguishes no public items from an empty filtered page in shared discovery', () => {
    const view = renderWithLocale(<DiscoveryHubView {...hub} items={[]} totalCount={0} />)
    expect(screen.getByText('No public items yet.')).toBeTruthy()
    view.rerender(<LocaleProvider locale="en"><DiscoveryHubView {...hub} items={[]} /></LocaleProvider>)
    expect(screen.getByText('No titles matched this filter set. Try broadening the search.')).toBeTruthy()
  })

  it('localizes public search and media type controls in Russian', () => {
    renderWithLocale(<PublicVaultExplorer items={fixtures} />, 'ru')
    expect(screen.getByText('Поиск')).toBeTruthy()
    expect(screen.getByText('Тип')).toBeTruthy()
  })
})
