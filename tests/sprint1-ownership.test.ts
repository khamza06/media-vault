import { beforeEach, describe, expect, it, vi } from 'vitest'
const m = vi.hoisted(() => ({ owner: 'owner-a', requests: [] as { operation: string; payload?: Record<string, unknown>; filters: Record<string, unknown> }[], missing: '', type: 'Anime', volumeProgress: null as number | null, storedOwner: 'owner-a' }))
vi.mock('server-only', () => ({}))
vi.mock('../lib/auth/dal', () => ({ requireCurrentUser: async () => ({ id: m.owner, accessToken: 'synthetic-not-a-token' }) }))
vi.mock('../lib/supabase/server', () => ({ createSupabaseServerClient: () => ({ from: () => {
  const q = { operation: 'read', payload: undefined as Record<string, unknown> | undefined, filters: {} as Record<string, unknown> }
  m.requests.push(q)
  const result = () => m.missing ? { data: null, error: { message: `column ${m.missing} does not exist` } } : { data: q.filters.user_id === m.storedOwner || q.operation === 'insert' ? { id: 'item', user_id: m.owner, type: m.type, progress: 1, volume_progress: m.volumeProgress } : null, error: null }
  const builder = { insert(payload: Record<string, unknown>) { q.operation = 'insert'; q.payload = payload; return builder }, update(payload: Record<string, unknown>) { q.operation = 'update'; q.payload = payload; return builder }, delete() { q.operation = 'delete'; return builder }, select() { return builder }, eq(k: string, v: unknown) { q.filters[k] = v; return builder }, single: async () => result(), maybeSingle: async () => result() }
  return builder
} }) }))
import { createItem, deleteItem, updateItem, updateItemFavorite } from '../lib/data/items'
import { normalizeMediaItemInput } from '../lib/media'
const input = normalizeMediaItemInput({ title: 'Атака титанов', type: 'Anime', status: 'Planning', progress: '1', totalProgress: '', rating: '', externalRatingValue: '', externalRatingLabel: '', favorite: false, genres: '', imageUrl: '', startedAt: '', completedAt: '', notes: 'Unicode заметка' }).data!
beforeEach(() => { m.requests = []; m.type = 'Anime'; m.volumeProgress = null; m.owner = 'owner-a'; m.storedOwner = 'owner-a'; m.missing = '' })
describe('RC42-07 fail-closed owner writes', () => {
  it.each(['user_id', 'last_progress_at', 'notes', 'favorite'])('fails closed without schema column %s', async column => {
    m.missing = column
    for (const operation of [() => createItem(input), () => updateItem('item', input), () => deleteItem('item'), () => updateItemFavorite('item', true)]) {
      m.requests = []
      expect((await operation()).error).toBeTruthy()
      const writes = m.requests.filter(r => r.operation !== 'read')
      expect(writes.length).toBeLessThanOrEqual(1)
      for (const r of writes) expect(r.operation === 'insert' ? r.payload?.user_id : r.filters.user_id).toBe('owner-a')
    }
  })
  it.each(['owner-a', 'owner-b'])('sets insert ownership from authenticated user %s', async owner => {
    m.owner = owner
    await createItem(input, { source: 'wikidata', id: 'Q123' })
    expect(m.requests[0].payload).toMatchObject({ user_id: owner, title: 'Атака титанов', notes: 'Unicode заметка', external_source: 'wikidata', external_id: 'Q123' })
  })
  it.each(['update', 'delete', 'favorite'])('scopes %s by owner and rejects foreign records', async operation => {
    m.owner = 'owner-b'
    const result = operation === 'update' ? await updateItem('item', input) : operation === 'delete' ? await deleteItem('item') : await updateItemFavorite('item', true)
    expect(result.data).toBeNull()
    for (const r of m.requests) expect(r.filters).toMatchObject({ id: 'item', user_id: 'owner-b' })
    if (operation === 'update') expect(m.requests.every(r => r.operation === 'read')).toBe(true)
  })
  it('permits the owner update and retains identity filters', async () => {
    expect((await updateItem('item', input)).data).toMatchObject({ id: 'item' })
    expect(m.requests.at(-1)).toMatchObject({ operation: 'update', filters: { id: 'item', user_id: 'owner-a' } })
  })
})

describe('independent chapter and volume writes', () => {
  it('leaves omitted volumes unchanged and keeps explicit zero and clear operations', () => {
    const draft = { title: 'Manga fixture', type: 'Manga', status: 'Reading', progress: '4', totalProgress: '',
      rating: '', externalRatingValue: '', externalRatingLabel: '', favorite: false, genres: '', imageUrl: '',
      startedAt: '', completedAt: '', notes: '' }
    expect(normalizeMediaItemInput(draft).data).not.toHaveProperty('volume_progress')
    expect(normalizeMediaItemInput({ ...draft, volumeProgress: '0' }).data).toMatchObject({ volume_progress: 0 })
    expect(normalizeMediaItemInput({ ...draft, volumeProgress: '' }).data).toMatchObject({ volume_progress: null })
    for (const volumeProgress of ['-1', '1.5', '1e2', '2147483648']) {
      expect(normalizeMediaItemInput({ ...draft, volumeProgress }).data).toBeNull()
    }
  })

  it('does not send stale chapter fields from a volume-only full edit', async () => {
    m.type = 'Manga'
    const data = { ...input, type: 'Manga', status: 'Reading', volume_progress: 2 }
    expect((await updateItem('item', data, { preserveChapterProgress: true })).data).toMatchObject({ id: 'item' })
    const payload = m.requests.at(-1)?.payload
    expect(payload).toMatchObject({ volume_progress: 2, notes: input.notes })
    for (const field of ['progress', 'total_progress', 'last_progress_at']) expect(payload).not.toHaveProperty(field)
  })

  it('requires deliberate clearing before switching away from a type with saved volumes', async () => {
    m.type = 'Manga'
    m.volumeProgress = 4
    expect((await updateItem('item', input)).error).toMatchObject({ message: expect.stringContaining('Clear volumes read') })
    expect(m.requests.every(request => request.operation === 'read')).toBe(true)
  })
})
