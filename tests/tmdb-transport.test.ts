import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
import { tmdbJson } from '../lib/tmdb'
const toUrl = (input: RequestInfo | URL) => new URL(input instanceof Request ? input.url : input)

beforeEach(() => vi.stubEnv('TMDB_READ_ACCESS_TOKEN', 'synthetic-token'))
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })

describe('TMDB read transport', () => {
  it('uses only the server bearer token and rejects unsafe paths before fetch', async () => {
    const mock = vi.fn<typeof fetch>(async () => Response.json({ ok: true }))
    vi.stubGlobal('fetch', mock)
    await expect(tmdbJson('/3/search/movie', { query: 'fixture' }, { userKey: 'transport-user' })).resolves.toEqual({ ok: true })
    const [url, init] = mock.mock.calls[0]
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer synthetic-token')
    expect(toUrl(url).searchParams.has('api_key')).toBe(false)
    expect(init?.redirect).toBe('error')
    await expect(tmdbJson('https://attacker.example/3/search/movie', {})).rejects.toThrow()
    expect(mock).toHaveBeenCalledTimes(1)
  })

  it('deduplicates identical public requests and cancellation affects only that caller', async () => {
    let complete!: (response: Response) => void
    const mock = vi.fn<typeof fetch>(() => new Promise(resolve => { complete = resolve }))
    vi.stubGlobal('fetch', mock)
    const controller = new AbortController()
    const first = tmdbJson('/3/search/movie', { query: 'dedupe-fixture', page: 1 }, { userKey: 'first', signal: controller.signal })
    const second = tmdbJson('/3/search/movie', { page: 1, query: 'dedupe-fixture' }, { userKey: 'second' })
    const aborted = expect(first).rejects.toMatchObject({ name: 'AbortError' })
    controller.abort()
    expect(mock.mock.calls[0][1]?.signal?.aborted).toBe(false)
    complete(Response.json({ results: [] }))
    await aborted
    await expect(second).resolves.toEqual({ results: [] })
    expect(mock).toHaveBeenCalledTimes(1)
  })

  it('recovers from a transient fetch failure within its request budget', async () => {
    const mock = vi.fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError('fixture transport failure'))
      .mockResolvedValueOnce(Response.json({ results: [] }))
    vi.stubGlobal('fetch', mock)
    await expect(tmdbJson('/3/search/tv', { query: 'transient-fixture' })).resolves.toEqual({ results: [] })
    expect(mock).toHaveBeenCalledTimes(2)
  })

  it('stops at a long Retry-After and exposes the full cooldown', async () => {
    const mock = vi.fn<typeof fetch>(async () => new Response('rate limited', { status: 429, headers: { 'Retry-After': '60' } }))
    vi.stubGlobal('fetch', mock)
    await expect(tmdbJson('/3/search/movie', { query: 'rate-limit-fixture' }, { userKey: 'rate-limit-user' })).rejects.toMatchObject({ status: 429, retryAfter: '60' })
    await expect(tmdbJson('/3/movie/popular', {})).rejects.toMatchObject({ status: 429, retryAfter: '60' })
    expect(mock).toHaveBeenCalledTimes(1)
  })
})
