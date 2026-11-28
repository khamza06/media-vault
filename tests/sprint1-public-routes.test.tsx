import { expect, it, vi } from 'vitest'
const m = vi.hoisted(() => ({ lookup: vi.fn(), items: vi.fn(), lists: vi.fn(), current: vi.fn() }))
vi.mock('../lib/i18n-server', () => ({ getRequestLocale: async () => 'en' }))
vi.mock('server-only', () => ({}))
vi.mock('../lib/data/profiles', () => ({ getProfileByUsername: m.lookup }))
vi.mock('../lib/data/items', () => ({ getPublicItemsByUserId: m.items }))
vi.mock('../lib/data/lists', () => ({ getPublicListsForProfile: m.lists, getPublicListDetailBySlug: m.lists }))
vi.mock('../lib/auth/dal', () => ({ getCurrentUser: m.current }))
import Profile, { generateMetadata } from '../app/u/[username]/page'
import List from '../app/u/[username]/lists/[listSlug]/page'
it('RC42-03 private and nonexistent profiles have identical public body and metadata', async () => {
  const props = { params: Promise.resolve({ username: 'fixture' }) }
  m.lookup.mockResolvedValue({ data: null, error: null })
  const absent = await Profile(props); const absentMeta = await generateMetadata(props)
  m.lookup.mockResolvedValue({ data: { id: 'fixture', isPublic: false, username: 'fixture', displayName: 'PRIVATE NAME' }, error: null })
  const hidden = await Profile(props)
  expect(hidden.props).toEqual(absent.props); expect(await generateMetadata(props)).toEqual(absentMeta)
  expect(m.items).not.toHaveBeenCalled(); expect(m.lists).not.toHaveBeenCalled(); expect(m.current).not.toHaveBeenCalled()
})
it('private profile list URLs reveal no private profile state', async () => {
  const props = { params: Promise.resolve({ username: 'fixture', listSlug: 'fixture-list' }) }
  m.lookup.mockResolvedValue({ data: null, error: null }); const absent = await List(props)
  m.lookup.mockResolvedValue({ data: { id: 'fixture', isPublic: false, username: 'fixture' }, error: null }); const hidden = await List(props)
  expect(hidden.props).toEqual(absent.props); expect(m.lists).not.toHaveBeenCalled()
})
