import { render } from './render-with-preferences'
// @vitest-environment jsdom
import { cleanup, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CatalogSearchCandidate } from '../lib/catalog-types'
import type { MediaItemRecord } from '../lib/media'
import { projectMetadataRecord } from '../lib/metadata-rights'
import CandidateIdentity from '../components/catalog/CandidateIdentity'
import PublicVaultPage from '../app/public/[userId]/page'

const state = vi.hoisted(() => ({ publicItems: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh() {} }) }))
vi.mock('../lib/i18n-server', () => ({ getRequestLocale: async () => 'en' }))
vi.mock('../lib/data/items', () => ({ getPublicItemsByUserId: state.publicItems }))
const candidate: CatalogSearchCandidate = { provider: 'Local', id: 'local:44000000-0000-4000-8000-000000000001', title: 'Same title', type: 'Book', status: 'Planning', description: '', imageUrl: '', genres: '', totalProgress: '', score: 1, year: null, subtitle: null }
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('public identity privacy and projection', () => {
  it('labels missing facts without inventing a year, author or edition', () => {
    render(<CandidateIdentity candidate={candidate} />)
    expect(screen.getByText(/Work kind: Not provided/)).toBeDefined()
    expect(screen.getByText(/Authors: Not provided/)).toBeDefined()
    expect(screen.getByText(/Unknown year/)).toBeDefined()
    expect(screen.getByText(new RegExp(candidate.id))).toBeDefined()
  })
  it('shows only supplied kind, year, aliases and authors and never requests metadata', () => {
    const fetch = vi.fn(() => { throw new Error('No provider calls') })
    vi.stubGlobal('fetch', fetch)
    render(<CandidateIdentity candidate={{ ...candidate, subtitle: 'edition', year: '2024', alternativeTitles: ['Other title'], authors: ['Supplied author'] }} />)
    expect(screen.getByText(/Work kind: Edition · 2024/)).toBeDefined()
    expect(screen.getByText(/Other title/)).toBeDefined()
    expect(screen.getByText(/Supplied author/)).toBeDefined()
    expect(fetch).not.toHaveBeenCalled()
  })
  it('renders a masked public collection without private data or mutation controls', async () => {
    const raw: MediaItemRecord = { id: '44000000-0000-4000-8000-000000000001', user_id: '44000000-0000-4000-8000-000000000002', title: 'PRIVATE TITLE', type: 'Book', status: 'Reading', progress: 3, notes: 'PRIVATE NOTE', image_url: 'https://example.invalid/private-cover.png', genres: ['PRIVATE GENRE'], external_rating_label: 'PRIVATE RATING', external_rating_value: 8 }
    state.publicItems.mockResolvedValue({ data: [projectMetadataRecord(raw, 'public')], error: null })
    render(await PublicVaultPage({ params: Promise.resolve({ userId: raw.user_id! }) }))
    expect(screen.getByText(/posters, genres, and source ratings are hidden/)).toBeDefined()
    expect(document.body.textContent).not.toMatch(/PRIVATE/)
    expect(document.querySelectorAll('button, input, textarea, select, img')).toHaveLength(0)
    expect(document.body.textContent).toContain('3')
  })
  it('rejects malformed public IDs without querying data and uses English copy', async () => {
    const page = await PublicVaultPage({ params: Promise.resolve({ userId: 'not-a-uuid' }) })
    expect(page.props.message).toBe('Invalid public link. Please ask the owner for a correct one.')
    expect(state.publicItems).not.toHaveBeenCalled()
  })
})
