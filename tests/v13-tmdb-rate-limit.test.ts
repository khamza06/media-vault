import { afterEach, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })
it('honors a short provider cooldown without retrying the same HTTP request', async () => {
  vi.resetModules()
  vi.stubEnv('TMDB_READ_ACCESS_TOKEN', 'synthetic-server-token')
  const request = vi.fn(async () => new Response('synthetic cooldown', { status: 429, headers: { 'Retry-After': '1' } }))
  vi.stubGlobal('fetch', request)
  const { tmdbJson } = await import('../lib/tmdb')
  await expect(tmdbJson('/3/search/movie', { query: 'synthetic' })).rejects.toMatchObject({ provider: 'TMDB', status: 429, retryAfter: '1' })
  expect(request).toHaveBeenCalledTimes(1)
  await expect(tmdbJson('/3/search/tv', { query: 'synthetic' })).rejects.toMatchObject({ status: 429 })
  expect(request).toHaveBeenCalledTimes(1)
})
