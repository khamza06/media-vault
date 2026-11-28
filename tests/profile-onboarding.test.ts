import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
const mocks = vi.hoisted(() => ({ getCurrentUser: vi.fn(), from: vi.fn(), select: vi.fn(), eq: vi.fn(), maybeSingle: vi.fn(), insert: vi.fn(), single: vi.fn() }))
vi.mock('../lib/auth/dal', () => ({ getCurrentUser: mocks.getCurrentUser }))
vi.mock('../lib/supabase/server', () => ({ createSupabaseServerClient: () => ({ from: mocks.from }) }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
import { getOrCreateProfile } from '../app/actions/profile'

const owner = 'synthetic-owner'
const profile = { id: owner, display_name: 'Keep existing', username: 'synthetic', is_public: true }
beforeEach(() => {
  vi.resetAllMocks()
  mocks.getCurrentUser.mockResolvedValue({ id: owner, accessToken: 'synthetic-token' })
  const query = { select: mocks.select, eq: mocks.eq, maybeSingle: mocks.maybeSingle, insert: mocks.insert, single: mocks.single }
  mocks.from.mockReturnValue(query)
  mocks.select.mockReturnValue(query)
  mocks.eq.mockReturnValue(query)
  mocks.insert.mockReturnValue(query)
  mocks.maybeSingle.mockResolvedValue({ data: null, error: null })
  mocks.single.mockResolvedValue({ data: { id: owner, display_name: null, username: null, is_public: false }, error: null })
})

describe('profile creation during onboarding', () => {
  it('recovers a concurrent first-profile insert without overwriting the winning profile', async () => {
    mocks.maybeSingle.mockResolvedValueOnce({ data: null, error: null }).mockResolvedValueOnce({ data: profile, error: null })
    mocks.single.mockResolvedValue({ data: null, error: { code: '23505', message: 'duplicate key violates profiles_pkey' } })
    await expect(getOrCreateProfile()).resolves.toMatchObject({ success: true, error: null, profile: { id: owner, displayName: 'Keep existing', username: 'synthetic', isPublic: true } })
    expect(mocks.insert).toHaveBeenCalledTimes(1)
    expect(mocks.eq).toHaveBeenNthCalledWith(1, 'id', owner)
    expect(mocks.eq).toHaveBeenNthCalledWith(2, 'id', owner)
    expect(mocks.maybeSingle).toHaveBeenCalledTimes(2)
  })
  it('does not turn a denied relation read into a migration diagnosis', async () => {
    mocks.maybeSingle.mockResolvedValue({ data: null, error: { code: '42501', message: 'permission denied for relation profiles' } })
    await expect(getOrCreateProfile()).resolves.toMatchObject({ success: false, profile: null, error: 'Could not load profile settings.' })
    expect(mocks.insert).not.toHaveBeenCalled()
  })
  it('keeps the actual missing-table migration diagnostic', async () => {
    mocks.maybeSingle.mockResolvedValue({ data: null, error: { code: '42P01', message: 'relation "public.profiles" does not exist' } })
    await expect(getOrCreateProfile()).resolves.toMatchObject({ success: false, error: expect.stringContaining('public profiles migration') })
    expect(mocks.insert).not.toHaveBeenCalled()
  })
  it('does not claim a successful race recovery if the owner row remains inaccessible', async () => {
    mocks.single.mockResolvedValue({ data: null, error: { code: '23505', message: 'duplicate key violates profiles_pkey' } })
    mocks.maybeSingle.mockResolvedValueOnce({ data: null, error: null }).mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'denied' } })
    await expect(getOrCreateProfile()).resolves.toMatchObject({ success: false, profile: null, error: 'Could not create profile settings.' })
    expect(mocks.insert).toHaveBeenCalledTimes(1)
  })
  it('does not accept a foreign row as a successful creation-race recovery', async () => {
    mocks.single.mockResolvedValue({ data: null, error: { code: '23505', message: 'duplicate key violates profiles_pkey' } })
    mocks.maybeSingle.mockResolvedValueOnce({ data: null, error: null }).mockResolvedValueOnce({ data: { ...profile, id: 'foreign-owner' }, error: null })
    await expect(getOrCreateProfile()).resolves.toMatchObject({ success: false, profile: null })
    expect(mocks.eq).toHaveBeenNthCalledWith(2, 'id', owner)
    expect(mocks.insert).toHaveBeenCalledTimes(1)
  })
  it('creates a private empty profile only for the authenticated owner', async () => {
    await expect(getOrCreateProfile()).resolves.toMatchObject({ success: true, profile: { id: owner, isPublic: false } })
    expect(mocks.insert).toHaveBeenCalledWith({ id: owner, display_name: null, username: null, is_public: false })
  })
  it('rejects guests before accessing profiles', async () => {
    mocks.getCurrentUser.mockResolvedValue(null)
    await expect(getOrCreateProfile()).resolves.toMatchObject({ success: false, error: expect.stringContaining('Sign in') })
    expect(mocks.from).not.toHaveBeenCalled()
  })
})
