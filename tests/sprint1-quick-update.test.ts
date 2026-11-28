import { beforeEach, expect, it, vi } from 'vitest'
const m = vi.hoisted(() => ({
  owner: 'owner-a',
  type: 'Anime',
  status: 'Watching',
  progress: 1 as number | null,
  totalProgress: 12 as number | null,
  foreign: false,
  missing: false,
  writes: [] as { filters: Record<string, unknown>; payload: Record<string, unknown> }[],
}))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('../lib/auth/dal', () => ({ getCurrentUser: async () => ({ id: m.owner, accessToken: 'synthetic' }), requireCurrentUser: async () => ({ id: m.owner, accessToken: 'synthetic' }) }))
vi.mock('../lib/supabase/server', () => ({ createSupabaseServerClient: () => ({ from: () => {
  const q = { filters: {} as Record<string, unknown>, payload: undefined as Record<string, unknown> | undefined }
  const b = {
    select: () => b,
    eq(key: string, value: unknown) { q.filters[key] = value; return b },
    update(payload: Record<string, unknown>) { q.payload = payload; m.writes.push({ filters: q.filters, payload }); return b },
    async maybeSingle() {
      if (q.payload && m.missing) return { data: null, error: { message: 'column last_progress_at does not exist' } }
      const item = { id: 'fixture', type: m.type, status: m.status, progress: m.progress, total_progress: m.totalProgress }
      return { data: m.foreign ? null : item, error: null }
    },
  }
  return b
} }) }))
import { quickUpdateItemAction } from '../app/actions/items'
beforeEach(() => {
  m.owner = 'owner-a'
  m.type = 'Anime'
  m.status = 'Watching'
  m.progress = 1
  m.totalProgress = 12
  m.foreign = false
  m.missing = false
  m.writes = []
})
it('fails closed without retrying a schema-degraded progress write', async () => {
  m.missing = true
  expect((await quickUpdateItemAction('fixture', { progress: 2 })).success).toBe(false)
  expect(m.writes).toHaveLength(1); expect(m.writes[0].filters).toEqual({ id: 'fixture', user_id: 'owner-a' })
})
it.each([1, 2])('rejects a foreign record for progress %i', async progress => {
  m.foreign = true
  expect((await quickUpdateItemAction('fixture', { progress })).success).toBe(false)
  expect(m.writes).toHaveLength(0)
})
it('retains normal owner progress updates', async () => {
  expect((await quickUpdateItemAction('fixture', { progress: 2 })).success).toBe(true)
  expect(m.writes[0]).toMatchObject({
    filters: { id: 'fixture', user_id: 'owner-a' },
    payload: { progress: 2, last_progress_at: expect.any(String) },
  })
})
it('does not record new activity when saved progress is unchanged', async () => {
  expect((await quickUpdateItemAction('fixture', { progress: 1 })).success).toBe(true)
  expect(m.writes).toHaveLength(0)
})
it('does not record new activity when a completed movie is already at the capped value', async () => {
  m.type = 'Movie'
  m.status = 'Completed'
  m.totalProgress = null
  expect((await quickUpdateItemAction('fixture', { progress: 3 })).success).toBe(true)
  expect(m.writes).toHaveLength(0)
})
it('treats legacy null progress as zero when saving the displayed count', async () => {
  m.progress = null
  expect((await quickUpdateItemAction('fixture', { progress: 0 })).success).toBe(true)
  expect(m.writes).toHaveLength(0)
})
it('only writes the explicit completion status when progress is already correct', async () => {
  expect((await quickUpdateItemAction('fixture', { progress: 1, status: 'Completed' })).success).toBe(true)
  expect(m.writes).toEqual([
    { filters: { id: 'fixture', user_id: 'owner-a' }, payload: { status: 'Completed' } },
  ])
})
it('retains the automatic status transition without recording duplicate activity', async () => {
  m.status = 'Planning'
  expect((await quickUpdateItemAction('fixture', { progress: 1 })).success).toBe(true)
  expect(m.writes).toHaveLength(1)
  expect(m.writes[0].payload).toEqual({ status: 'Watching' })
})
it('only writes the volume count when the chapter count is unchanged', async () => {
  m.type = 'Manga'
  m.status = 'Reading'
  expect((await quickUpdateItemAction('fixture', { progress: 1, volumeProgress: 2 })).success).toBe(true)
  expect(m.writes).toHaveLength(1)
  expect(m.writes[0].payload).toEqual({ volume_progress: 2 })
})
it('clears the progress timestamp when the owner resets nonzero progress', async () => {
  expect((await quickUpdateItemAction('fixture', { progress: 0 })).success).toBe(true)
  expect(m.writes).toHaveLength(1)
  expect(m.writes[0].payload).toEqual({ progress: 0, last_progress_at: null })
})
it.each([null, undefined, [], false, 7, 'bad', { status: null }, { status: 5 }, { status: [] }, { notes: null }, { notes: 1 }, { notes: {} }])('RC42-11 rejects malformed quick-update input without throwing: %j', async value => {
  const result = await quickUpdateItemAction('fixture', value as unknown as Parameters<typeof quickUpdateItemAction>[1])
  expect(result.success).toBe(false); expect(m.writes).toHaveLength(0)
})
it('RC42-11 keeps Unicode notes intact without trimming user content', async () => {
  const notes = '  Кириллица 日本語 😀\n**notes**  '
  expect((await quickUpdateItemAction('fixture', { notes })).success).toBe(true)
  expect(m.writes[0].payload).toMatchObject({ notes })
})

it('RC42-11 accepts an empty notes value as the existing clear operation', async () => {
  expect((await quickUpdateItemAction('fixture', { notes: '' })).success).toBe(true)
  expect(m.writes[0].payload).toMatchObject({ notes: null })
})
it.each(['x'.repeat(10_000), '😀'.repeat(10_000)])('RC42-11 accepts exactly 10,000 Unicode code points unchanged', async notes => {
  expect((await quickUpdateItemAction('fixture', { notes })).success).toBe(true)
  expect(m.writes[0].payload).toMatchObject({ notes })
})
it.each(['x'.repeat(10_001), '😀'.repeat(10_001)])('RC42-11 rejects over-limit notes without truncation or writes', async notes => {
  expect(await quickUpdateItemAction('fixture', { notes })).toEqual({ success: false, error: 'Notes must be 10,000 characters or fewer.' })
  expect(m.writes).toHaveLength(0)
})

it.each(['Manga', 'Manhwa', 'Manhua'])('saves %s volumes without sending chapter fields', async type => {
  m.type = type
  expect((await quickUpdateItemAction('fixture', { volumeProgress: 0 })).success).toBe(true)
  expect(m.writes[0].payload).toEqual({ volume_progress: 0 })

  expect((await quickUpdateItemAction('fixture', { progress: 3 })).success).toBe(true)
  expect(m.writes[1].payload).toHaveProperty('progress', 3)
  expect(m.writes[1].payload).not.toHaveProperty('volume_progress')

  expect((await quickUpdateItemAction('fixture', { volumeProgress: null })).success).toBe(true)
  expect(m.writes[2].payload).toEqual({ volume_progress: null })
})

it.each([-1, 1.5, 2147483648])('rejects an invalid volume count %s without writing', async volumeProgress => {
  m.type = 'Manga'
  expect((await quickUpdateItemAction('fixture', { volumeProgress })).success).toBe(false)
  expect(m.writes).toHaveLength(0)
})

it('limits volume updates to the Manga family and the owner', async () => {
  expect((await quickUpdateItemAction('fixture', { volumeProgress: 1 })).success).toBe(false)
  m.type = 'Manga'
  m.foreign = true
  expect((await quickUpdateItemAction('fixture', { volumeProgress: 1 })).success).toBe(false)
  expect(m.writes).toHaveLength(0)
})
