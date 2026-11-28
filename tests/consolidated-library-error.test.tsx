// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../components/LocaleProvider'
const mocks = vi.hoisted(() => ({ items: vi.fn(), refresh: vi.fn(), recommendations: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }))
vi.mock('../lib/data/items', () => ({ getItems: mocks.items }))
vi.mock('../lib/data/ownership', () => ({ getOwnershipMode: async () => 'owned' }))
vi.mock('../lib/data/lists', () => ({ getCustomLists: async () => ({ lists: [], schemaReady: true }) }))
vi.mock('../app/actions/profile', () => ({ getOrCreateProfile: async () => ({ profile: null }) }))
vi.mock('../lib/i18n-server', () => ({ getRequestLocale: async () => 'en' }))
vi.mock('../lib/home-signals', () => ({ getDiscoverRecommendations: mocks.recommendations }))
vi.mock('../components/HomeShelvesView', () => ({ default: () => <p>Library fixture</p> }))
import { VaultCollectionPage } from '../app/vault-collection-page'
afterEach(cleanup)
beforeEach(() => { vi.clearAllMocks(); mocks.recommendations.mockResolvedValue([]) })

describe('library load recovery', () => {
  it.each(['home', 'library'] as const)('keeps %s partial failures out of the empty-vault path', async screenName => {
    mocks.items.mockResolvedValue({ data: [{ id: 'partial' }], error: { message: 'PRIVATE BACKEND DETAIL' } })
    render(<LocaleProvider locale="en">{await VaultCollectionPage({ screen: screenName })}</LocaleProvider>)
    expect(screen.getByRole('alert').textContent).toContain('could not be loaded')
    expect(screen.queryByText('Library fixture')).toBeNull()
    expect(screen.queryByText('PRIVATE BACKEND DETAIL')).toBeNull()
    expect(mocks.recommendations).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(mocks.refresh).toHaveBeenCalledOnce()
  })
  it('treats missing data as unavailable and retains Russian recovery copy', async () => {
    mocks.items.mockResolvedValue({ data: null, error: null })
    render(<LocaleProvider locale="ru">{await VaultCollectionPage({ screen: 'library' })}</LocaleProvider>)
    expect(screen.getByRole('heading', { name: 'Библиотека недоступна' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Повторить' })).toBeTruthy()
  })
  it('preserves the successful empty library', async () => {
    mocks.items.mockResolvedValue({ data: [], error: null })
    render(<LocaleProvider locale="en">{await VaultCollectionPage({ screen: 'library' })}</LocaleProvider>)
    expect(screen.getByText('Library fixture')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
