import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Session } from '@supabase/supabase-js'
import { AUTH_ACCESS_COOKIE, AUTH_REFRESH_COOKIE } from '../lib/auth/constants'

const mocks = vi.hoisted(() => ({ values: new Map<string, string>(), set: vi.fn(), getUser: vi.fn(), requestHeaders: new Headers() }))
vi.mock('server-only', () => ({}))
vi.mock('react', () => ({ cache: (fn: unknown) => fn }))
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: (name: string) => mocks.values.has(name) ? { value: mocks.values.get(name) } : undefined, set: mocks.set }),
  headers: async () => mocks.requestHeaders,
}))
vi.mock('../lib/supabase/server', () => ({ createSupabaseServerClient: () => ({ auth: { getUser: mocks.getUser } }) }))
import { clearSession, getAuthSession, persistSession } from '../lib/auth/session'

beforeEach(() => {
  vi.clearAllMocks()
  mocks.values.clear()
  mocks.requestHeaders = new Headers({ host: 'media-vault.app', 'x-forwarded-proto': 'https' })
  mocks.getUser.mockResolvedValue({ data: { user: { id: 'synthetic-existing-owner' } }, error: null })
})
afterEach(() => vi.unstubAllEnvs())

describe('existing and invited account session boundary', () => {
  it('persists both credentials with protected production cookie options', async () => {
    await persistSession({ access_token: 'synthetic-access', refresh_token: 'synthetic-refresh' } as Session)
    for (const [name, token] of [[AUTH_ACCESS_COOKIE, 'synthetic-access'], [AUTH_REFRESH_COOKIE, 'synthetic-refresh']]) {
      expect(mocks.set).toHaveBeenCalledWith(name, token, { httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: 604800 })
    }
  })

  it('requires a verified user even when both cookies are present', async () => {
    mocks.values.set(AUTH_ACCESS_COOKIE, 'synthetic-access')
    mocks.values.set(AUTH_REFRESH_COOKIE, 'synthetic-refresh')
    expect(await getAuthSession()).toMatchObject({ user: { id: 'synthetic-existing-owner' } })
    expect(mocks.getUser).toHaveBeenCalledWith('synthetic-access')
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: { message: 'Invalid' } })
    expect(await getAuthSession()).toBeNull()
    expect(mocks.set).not.toHaveBeenCalled() // Rotation belongs to proxy, not Server Components.
  })

  it('does not accept a missing session or access cookie alone', async () => {
    expect(await getAuthSession()).toBeNull()
    mocks.values.set(AUTH_ACCESS_COOKIE, 'synthetic-access')
    expect(await getAuthSession()).toBeNull()
    expect(mocks.getUser).not.toHaveBeenCalled()
  })

  it('clears only the two application cookies', async () => {
    await clearSession()
    expect(mocks.set).toHaveBeenCalledTimes(2)
    for (const name of [AUTH_ACCESS_COOKIE, AUTH_REFRESH_COOKIE]) {
      expect(mocks.set).toHaveBeenCalledWith(name, '', expect.objectContaining({ httpOnly: true, secure: true, maxAge: 0 }))
    }
  })
})
