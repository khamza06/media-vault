import { beforeEach, expect, it, vi } from 'vitest'
const m = vi.hoisted(() => ({ public: false, exists: true, filters: [] as unknown[][], client: vi.fn(), admin: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('../lib/supabase/server', () => ({ createSupabaseServerClient: (...args: unknown[]) => {
  m.client(...args)
  const b = { select: () => b, eq: (...values: unknown[]) => { m.filters.push(values); return b }, maybeSingle: async () => ({ data: m.exists ? { id: 'synthetic', username: 'fixture', display_name: 'Fixture', is_public: m.public } : null, error: null }) }
  return { from: () => b }
} }))
import { getProfileByUsername } from '../lib/data/profiles'
beforeEach(() => { m.public = false; m.exists = true; m.filters = []; m.admin.mockImplementation(() => {
  const b = { select: () => b, eq: (...values: unknown[]) => { m.filters.push(values); return b }, maybeSingle: async () => ({ data: m.exists ? { id: 'synthetic', username: 'fixture', is_public: m.public } : null, error: null }) }
  return { from: () => b }
}) })
it('RC42-03 makes private and absent profile lookup results identical', async () => {
  const privateResult = await getProfileByUsername('fixture'); m.exists = false
  expect(await getProfileByUsername('fixture')).toEqual(privateResult)
  expect(privateResult).toEqual({ data: null, error: null })
})
it('queries public-only using anonymous credentials, never admin', async () => {
  m.public = true
  expect((await getProfileByUsername('fixture')).data).toMatchObject({ isPublic: true, username: 'fixture' })
  expect(m.filters).toContainEqual(['is_public', true]); expect(m.filters).toContainEqual(['username', 'fixture'])
  expect(m.client).toHaveBeenCalledWith(); expect(m.admin).not.toHaveBeenCalled()
})
