import { render } from './render-with-preferences'
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import type { FormEventHandler } from 'react'
import type { MediaItem } from '../lib/media'
const m = vi.hoisted(() => ({ replace: vi.fn(), update: vi.fn(async () => ({ success: true })), toast: vi.fn() }))
vi.mock('../lib/cover-upload', () => ({ uploadCoverFile: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: m.replace }) }))
vi.mock('../app/actions/items', () => ({ updateItemAction: m.update }))
vi.mock('../components/ToastProvider', () => ({ useToast: () => ({ showToast: m.toast }) }))
vi.mock('../components/MediaItemForm', () => ({ default: ({ onSubmit }: { onSubmit: FormEventHandler<HTMLFormElement> }) => <form onSubmit={onSubmit}><button type="submit">Save fixture</button></form> }))
import Edit from '../components/EditItemPageForm'
const item = { id: 'fixture', title: 'Атака титанов', type: 'Anime', status: 'Planning', progress: 0, totalProgress: null, rating: null, genres: [], favorite: false, notes: 'Заметка', imageUrl: null } as unknown as MediaItem
afterEach(cleanup)
it.each(['//evil.invalid', '/%5cevil.invalid', '/a/..//evil.invalid', '/items/fixture?returnTo=%2F'])('uses safe cancel and save navigation for %s', async returnTo => {
  render(<Edit item={item} returnTo={returnTo} />)
  const expected = returnTo === '/items/fixture?returnTo=%2F' ? returnTo : '/items/fixture'
  expect(screen.getByRole('link', { name: 'Cancel' }).getAttribute('href')).toBe(expected)
  fireEvent.click(screen.getByRole('button', { name: 'Save fixture' }))
  await waitFor(() => expect(m.replace).toHaveBeenCalledWith(expected))
  expect(m.update).toHaveBeenCalledWith('fixture', expect.objectContaining({ title: 'Атака титанов', notes: 'Заметка' }), null)
})
