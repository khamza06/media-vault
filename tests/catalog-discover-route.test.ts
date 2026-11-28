import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
  getTmdbDiscovery: vi.fn(),
  getRequestMetadataLanguage: vi.fn(),
  from: vi.fn(),
  select: vi.fn(),
  eq: vi.fn(),
  order: vi.fn(),
  limit: vi.fn(),
}))

vi.mock('../lib/auth/dal', () => ({ getCurrentUser: mocks.getCurrentUser }))
vi.mock('../lib/catalog-search', () => ({ getTmdbDiscovery: mocks.getTmdbDiscovery }))
vi.mock('../lib/metadata-language-server', () => ({ getRequestMetadataLanguage: mocks.getRequestMetadataLanguage }))
vi.mock('../lib/supabase/server', () => ({ createSupabaseServerClient: () => ({ from: mocks.from }) }))

import { GET } from '../app/api/catalog-discover/route'

const run = (query: string) => GET(new Request(`http://fixture.test/api/catalog-discover?${query}`))

beforeEach(() => {
  vi.resetAllMocks()
  mocks.getCurrentUser.mockResolvedValue({ id: 'fixture-owner', accessToken: 'synthetic-session' })
  mocks.getRequestMetadataLanguage.mockResolvedValue('en')
  mocks.getTmdbDiscovery.mockResolvedValue({ data: [], page: 1, hasMore: false, provider: 'TMDB' })
})

describe('catalog discovery API', () => {
  it('requires a user before calling the provider', async () => {
    mocks.getCurrentUser.mockResolvedValue(null)
    expect((await run('kind=movie&feed=popular')).status).toBe(401)
    expect(mocks.getTmdbDiscovery).not.toHaveBeenCalled()
  })

  it.each(['kind=tv&feed=upcoming', 'kind=movie&feed=similar&id=-1', 'kind=movie&feed=genre', 'kind=movie&feed=popular&id=123', 'kind=movie&feed=popular&page=501', 'kind=movie&feed=popular&year=1600'])('rejects invalid filters %s', async query => {
    expect((await run(query)).status).toBe(400)
    expect(mocks.getTmdbDiscovery).not.toHaveBeenCalled()
  })

  it('fetches a typed public feed with the requested locale and private response caching', async () => {
    const response = await run('kind=tv&feed=similar&id=123&language=ru&page=2&year=2020')
    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toBe('private, no-store')
    expect(mocks.getTmdbDiscovery).toHaveBeenCalledWith('similar', 'tv', expect.objectContaining({ id: 123, metadataLanguage: 'ru', page: 2, year: 2020 }))
    expect(mocks.from).not.toHaveBeenCalled()
  })

  it('personalizes a public feed against a bounded owner-scoped projection', async () => {
    mocks.from.mockReturnValue({ select: mocks.select })
    mocks.select.mockReturnValue({ eq: mocks.eq })
    mocks.eq.mockReturnValue({ eq: mocks.eq, order: mocks.order })
    mocks.order.mockReturnValue({ limit: mocks.limit })
    mocks.limit.mockResolvedValue({ data: [], error: null })

    expect((await run('kind=movie&feed=for_you')).status).toBe(200)
    expect(mocks.getTmdbDiscovery).toHaveBeenCalledWith('popular', 'movie', expect.objectContaining({ id: undefined, genreId: undefined }))
    expect(mocks.select).toHaveBeenCalledWith('external_source, external_id, genres, status, rating, favorite')
    expect(mocks.eq).toHaveBeenCalledWith('user_id', 'fixture-owner')
    expect(mocks.limit).toHaveBeenCalledWith(200)
  })

  it('sanitizes upstream errors', async () => {
    mocks.getTmdbDiscovery.mockRejectedValue(Object.assign(new Error('sensitive upstream context'), { status: 429, retryAfter: '7' }))
    const response = await run('kind=movie&feed=popular')
    expect(response.status).toBe(429)
    expect(response.headers.get('Retry-After')).toBe('7')
    expect(await response.text()).not.toContain('sensitive')
  })
})
