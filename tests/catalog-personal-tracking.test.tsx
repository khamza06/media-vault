// @vitest-environment jsdom

import type { ComponentProps } from 'react'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { render } from './render-with-preferences'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type MediaItemForm from '../components/MediaItemForm'
import CatalogPreview from '../components/catalog/CatalogPreview'
import AddModal from '../components/AddModal'
import type { CatalogSearchCandidate } from '../lib/catalog-types'

const mocks = vi.hoisted(() => ({ createItemAction: vi.fn(), refresh: vi.fn(), showToast: vi.fn() }))
vi.mock('../app/actions/items', () => mocks)
vi.mock('../app/actions/storage', () => ({ uploadCoverAction: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }))
vi.mock('../components/ToastProvider', () => ({ useToast: () => ({ showToast: mocks.showToast }) }))
vi.mock('../components/ModalFrame', () => ({ default: ({ isOpen, children }: { isOpen: boolean; children: React.ReactNode }) => isOpen ? <div role="dialog">{children}</div> : null }))
vi.mock('../components/MediaItemForm', () => ({ default: ({ form, onChange, onSubmit, isSubmitting }: ComponentProps<typeof MediaItemForm>) => (
  <form onSubmit={onSubmit}>
    <input aria-label="Title" value={form.title} onChange={event => onChange('title', event.target.value)} />
    <textarea aria-label="Notes" value={form.notes} onChange={event => onChange('notes', event.target.value)} />
    <input aria-label="Progress" value={form.progress} onChange={event => onChange('progress', event.target.value)} />
    <input aria-label="Rating" value={form.rating} onChange={event => onChange('rating', event.target.value)} />
    <button type="submit" disabled={isSubmitting}>Save</button>
  </form>
) }))

const candidates: CatalogSearchCandidate[] = [
  { id: 'local:44000000-0000-4000-8000-000000000001', provider: 'Local', alternativeTitles: ['別名'], title: 'Local candidate', type: 'Anime', status: 'Planning', description: '', genres: '', imageUrl: '', score: 1, subtitle: null, totalProgress: '12', year: '2020' },
  { id: 'wikidata:Q12345', provider: 'Wikidata', alternativeTitles: ['Another fixture'], wikidataFacts: {qid:'Q12345',revision:12,labels:{en:'Wikidata candidate'},aliases:{},title:'Wikidata candidate',alternativeTitles:[],mediaType:'Movie',workKind:'adaptation',year:'2024',relationships:[{property:'P144',qid:'Q12346'}],classification:['P31:Q11424']}, title: 'Wikidata candidate', type: 'Movie', status: 'Planning', description: '', genres: '', imageUrl: '', score: 1, subtitle: 'film', totalProgress: '', year: '2024' },
]

beforeEach(() => {
  mocks.createItemAction.mockReset().mockResolvedValue({ success: true })
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function (this: HTMLDialogElement) { this.open = true } })
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value: function (this: HTMLDialogElement) { this.open = false } })
})
afterEach(() => { cleanup(); Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal'); Reflect.deleteProperty(HTMLDialogElement.prototype, 'close') })

describe('personal catalog candidates keep tracking private', () => {
  it.each(candidates)('passes a $provider preview through the real add event and modal with its independent work ID', async candidate => {
    render(<><AddModal listenForExternalOpen /><CatalogPreview candidate={candidate} ownedItem={null} onClose={() => {}} /></>)
    expect(screen.getByText(/^Alternative titles:/)).toBeDefined()
    if (candidate.provider === 'Wikidata') {
      expect(screen.getByText('Structured source and work identity')).toBeDefined()
      expect(screen.getByText('P144: Q12346')).toBeDefined()
    }
    fireEvent.click(screen.getByRole('button', { name: 'Add to vault' }))
    fireEvent.change(screen.getByLabelText('Notes'), { target: { value: 'Personal notes, unchanged' } })
    fireEvent.change(screen.getByLabelText('Progress'), { target: { value: '5' } })
    fireEvent.change(screen.getByLabelText('Rating'), { target: { value: '9' } })
    expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe(candidate.title)
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(mocks.createItemAction).toHaveBeenCalledOnce())
    expect(mocks.createItemAction).toHaveBeenCalledWith(expect.objectContaining({
      title: candidate.title, progress: '5', rating: '9', notes: 'Personal notes, unchanged',
    }), candidate.id)
  })
})
