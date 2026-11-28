import { render } from './render-with-preferences'
// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ updateItemAction: vi.fn(async () => ({ success: true })), replace: vi.fn() }))
vi.mock('../app/actions/items', () => mocks)
vi.mock('../lib/cover-upload', () => ({ uploadCoverFile: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: mocks.replace, refresh() {} }) }))
import { ToastProvider } from '../components/ToastProvider'
import EditItemPageForm from '../components/EditItemPageForm'
import { toMediaItem } from '../lib/media'
const item = toMediaItem({ id: 'synthetic', user_id: 'owner', title: 'Personal title', type: 'Book', status: 'Reading', genres: ['Drama'], image_url: 'https://example.invalid/legacy.jpg', notes: 'Original notes', rating: 8, progress: 3 })
afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('honest owner-field limitations preserve raw saved data', () => {
  it('explains read-only fields and preserves them on a tracking edit', async () => {
    render(<ToastProvider><EditItemPageForm item={item} returnTo="/" /></ToastProvider>)
    const genres = screen.getByRole('textbox', { name: 'Genres' }) as HTMLInputElement
    const cover = screen.getByRole('textbox', { name: 'Cover Image URL' }) as HTMLInputElement
    expect(genres.readOnly).toBe(true)
    expect(cover.readOnly).toBe(true)
    expect(genres.value).toBe('Drama')
    expect(cover.value).toBe(item.imageUrl)
    expect(document.getElementById(genres.getAttribute('aria-describedby')!)?.textContent).toMatch(/retained.*hidden/)
    const notes = screen.getByRole('textbox', { name: /^Notes/ })
    fireEvent.change(notes, { target: { value: '  My **private** note\n' } })
    fireEvent.submit(notes.closest('form')!)
    await waitFor(() => expect(mocks.updateItemAction).toHaveBeenCalledOnce())
    expect(mocks.updateItemAction).toHaveBeenCalledWith(item.id, expect.objectContaining({ genres: 'Drama', imageUrl: item.imageUrl, notes: '  My **private** note\n' }), item.imageUrl)
    expect(screen.getByLabelText('Or Upload Cover')).not.toBeNull()
  })
})
