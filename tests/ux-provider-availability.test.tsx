// @vitest-environment jsdom

import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render as renderWithPreferences } from './render-with-preferences'

const mockedActions = vi.hoisted(() => ({
  addItemToListsAction: vi.fn(),
  deleteMyAnimeListImports: vi.fn(),
  enrichMissingAnimeMangaCovers: vi.fn(),
  fetchAniListLibraryByUsername: vi.fn(),
  importMyAnimeListItems: vi.fn(),
  importAniListItems: vi.fn(),
  refreshCurrentUserItemMetadata: vi.fn(),
}))

vi.mock('../app/actions/import', () => mockedActions)
vi.mock('../app/actions/metadata', () => mockedActions)
vi.mock('../app/actions/lists', () => mockedActions)
vi.mock('server-only', () => ({}))
vi.mock('../lib/auth/dal', () => ({ getCurrentUser: vi.fn() }))
vi.mock('../lib/supabase/server', () => ({ createSupabaseServerClient: vi.fn() }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('../components/ToastProvider', () => ({ useToast: () => ({ showToast: vi.fn() }) }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(window.location.search),
}))
vi.mock('../components/ui/AppSelect', () => ({
  default: ({ ariaLabel, disabled, onValueChange, options, value }: {
    ariaLabel: string
    disabled?: boolean
    onValueChange: (value: string) => void
    options: Array<{ disabled?: boolean; label: string; value: string }>
    value: string
  }) => (
    <select aria-label={ariaLabel} disabled={disabled} value={value} onChange={(event) => onValueChange(event.target.value)}>
      {options.map((option) => <option key={option.value} value={option.value} disabled={option.disabled}>{option.label}</option>)}
    </select>
  ),
}))

import AniListImporter from '../components/import/AniListImporter'
import MalXmlImporter from '../components/import/MalXmlImporter'
import CatalogDiscover from '../components/catalog/CatalogDiscover'
import ItemProviderPanel from '../components/ItemProviderPanel'
import MetadataRefreshButton from '../components/MetadataRefreshButton'

function render(element: React.ReactNode) {
  return renderWithPreferences(element)
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('fetch', vi.fn())
  window.history.replaceState(null, '', '/')
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('provider availability UX policy', () => {
  it('shows the AniList import policy notice without calling its action', () => {
    render(<AniListImporter canImport />)

    expect(screen.getByRole('status').textContent).toContain('AniList username import is unavailable by policy. Use CSV, MyAnimeList XML, or manual entry.')
    expect(mockedActions.fetchAniListLibraryByUsername).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('disables metadata refresh and never calls its action after activation', () => {
    render(<MetadataRefreshButton />)

    const button = screen.getByRole('button', { name: 'Refresh metadata' })
    expect((button as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText('Provider metadata refresh is unavailable by policy. Your saved records and personal tracking are preserved.')).toBeTruthy()
    fireEvent.click(button)
    expect(mockedActions.refreshCurrentUserItemMetadata).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('keeps MyAnimeList XML file selection enabled while cover enrichment is blocked', () => {
    render(<MalXmlImporter />)

    expect((screen.getByLabelText('MyAnimeList XML export') as HTMLInputElement).disabled).toBe(false)
    expect((screen.getByRole('button', { name: 'Fill missing covers' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText('Automatic cover enrichment is unavailable by policy. XML import still works; upload your own private cover files when needed.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Fill missing covers' }))
    expect(mockedActions.enrichMissingAnimeMangaCovers).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('blocks a stale primary catalog URL, offers manual entry, and disables unavailable source options', async () => {
    vi.useFakeTimers()
    window.history.replaceState(null, '', '/discover?type=anime&source=primary&q=Fixture')
    const loadPage = vi.fn()
    render(<CatalogDiscover ownedItems={[]} lists={[]} loadPage={loadPage} />)

    await act(async () => { await vi.advanceTimersByTimeAsync(450) })
    expect(screen.getByText('This source is unavailable by policy. Choose Local catalog or Wikidata, or add a title manually.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Add title manually' })).toBeTruthy()
    expect((screen.getByRole('option', { name: 'AniList (unavailable)' }) as HTMLOptionElement).disabled).toBe(true)
    expect((screen.getByRole('option', { name: 'MyAnimeList / Jikan (unavailable)' }) as HTMLOptionElement).disabled).toBe(true)
    expect(loadPage).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('shows an item details policy notice without fetching provider data', () => {
    render(<ItemProviderPanel itemId="fixture-item" supported unavailableByPolicy />)

    expect(screen.getByRole('status').textContent).toContain('Provider details are unavailable by policy. Your personal tracking remains available.')
    expect(fetch).not.toHaveBeenCalled()
  })
})
