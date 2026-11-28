import { beforeEach, describe, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ requireCurrentUser: vi.fn(), createSupabaseServerClient: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('../lib/auth/dal', () => mocks)
vi.mock('../lib/supabase/server', () => mocks)
import { deleteOwnedCoverByPublicUrl } from '../lib/data/storage'
const owner = '11111111-1111-4111-8111-111111111111'
const reference = `private-cover:${owner}/123-22222222-2222-4222-8222-222222222222.png`
beforeEach(() => {
  vi.resetAllMocks()
  mocks.requireCurrentUser.mockImplementation(() => { throw new Error('Must not authenticate for retained cleanup') })
  mocks.createSupabaseServerClient.mockImplementation(() => { throw new Error('Must not query references or delete files') })
})
describe('retained post-commit covers', () => {
  it.each([reference, reference.replace(owner, '33333333-3333-4333-8333-333333333333'),
    'https://fixture.invalid/storage/v1/object/public/media-covers/legacy.png', 'https://provider.invalid/a.png', null, undefined])(
    'preserves every object for %s without a reference-check/delete race', async value => {
      await expect(deleteOwnedCoverByPublicUrl(value)).resolves.toBeUndefined()
      expect(mocks.requireCurrentUser).not.toHaveBeenCalled()
      expect(mocks.createSupabaseServerClient).not.toHaveBeenCalled()
    })
})
