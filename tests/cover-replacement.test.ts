import { beforeEach, describe, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ updateItem: vi.fn(), deleteItem: vi.fn(), requireCurrentUser: vi.fn(), createSupabaseServerClient: vi.fn(), revalidatePath: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('../lib/auth/dal', () => ({ requireCurrentUser: mocks.requireCurrentUser, getCurrentUser: vi.fn() }))
vi.mock('../lib/data/items', () => ({ updateItem: mocks.updateItem, deleteItem: mocks.deleteItem, createItem: vi.fn(), incrementItemProgress: vi.fn(), updateItemFavorite: vi.fn() }))
vi.mock('../lib/supabase/server', () => mocks)
vi.mock('next/cache', () => mocks)
// Exercise the real retained cleanup implementation through the item actions.
import { updateItemAction, deleteItemAction } from '../app/actions/items'
import type { MediaItemInput } from '../lib/media'
const owner = '11111111-1111-4111-8111-111111111111'
const oldCover = `private-cover:${owner}/123-22222222-2222-4222-8222-222222222222.png`
const newCover = oldCover.replace('/123-', '/456-')
const form: MediaItemInput = { title: 'Synthetic', type: 'Anime', status: 'Watching', progress: '3', totalProgress: '12', rating: '8', externalRatingValue: '', externalRatingLabel: '', favorite: true, genres: '', imageUrl: newCover, startedAt: '', completedAt: '', notes: '  Exact private notes\n' }
beforeEach(() => {
  vi.resetAllMocks()
  mocks.requireCurrentUser.mockResolvedValue({ id: owner })
  mocks.updateItem.mockResolvedValue({ data: { id: 'item' }, error: null })
  mocks.deleteItem.mockResolvedValue({ data: { id: 'item' }, error: null })
  mocks.createSupabaseServerClient.mockImplementation(() => { throw new Error('Cleanup must not call Storage') })
})
describe('private cover replacement with retention', () => {
  it.each([newCover, '', oldCover])('saves replacement/removal/unchanged reference %s and retains files', async imageUrl => {
    expect(await updateItemAction('item', { ...form, imageUrl }, oldCover)).toEqual({ success: true, error: null })
    expect(mocks.updateItem).toHaveBeenCalledWith('item', expect.objectContaining({ image_url: imageUrl || null, notes: form.notes, progress: 3, rating: 8 }))
    expect(mocks.createSupabaseServerClient).not.toHaveBeenCalled()
  })
  it('does not claim replacement when the item write fails', async () => {
    mocks.updateItem.mockResolvedValue({ data: null, error: { message: 'Synthetic write rejected' } })
    expect((await updateItemAction('item', form, oldCover)).success).toBe(false)
    expect(mocks.createSupabaseServerClient).not.toHaveBeenCalled()
  })
  it('does not claim replacement for an unowned/missing item', async () => {
    mocks.updateItem.mockResolvedValue({ data: null, error: null })
    expect((await updateItemAction('foreign-item', form, oldCover)).success).toBe(false)
    expect(mocks.createSupabaseServerClient).not.toHaveBeenCalled()
  })
  it('preserves files after successful item deletion', async () => {
    expect(await deleteItemAction('item', oldCover)).toEqual({ success: true, error: null })
    expect(mocks.createSupabaseServerClient).not.toHaveBeenCalled()
  })
  it('keeps the successful replacement outcome if view invalidation fails', async () => {
    mocks.revalidatePath.mockImplementationOnce(() => { throw new Error('Synthetic cache failure') })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect((await updateItemAction('item', form, oldCover)).success).toBe(true)
    expect(mocks.createSupabaseServerClient).not.toHaveBeenCalled()
  })
})
