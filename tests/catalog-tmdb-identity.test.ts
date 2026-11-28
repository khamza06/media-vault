import { beforeEach, describe, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ from: vi.fn(), select: vi.fn(), eq: vi.fn(), in: vi.fn(), limit: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('../lib/supabase/server', () => ({ createSupabaseServerClient: () => ({ from: mocks.from }) }))
import { verifiedLocalTmdbIds } from '../lib/catalog-tmdb-identity'
import type { CatalogSearchCandidate } from '../lib/catalog-types'

const localId = '8d1e3d84-5e33-41a6-9d91-ca962a619dbd'
const local: CatalogSearchCandidate = {
  id: `local:${localId}`, title: 'Fixture', provider: 'Local', type: 'Movie', year: null,
  status: 'Planning', score: 1, genres: '', totalProgress: '', subtitle: null,
  description: '', imageUrl: '',
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.from.mockReturnValue({ select: mocks.select })
  mocks.select.mockReturnValue({ eq: mocks.eq })
  mocks.eq.mockReturnValue({ eq: mocks.eq, in: mocks.in })
  mocks.in.mockReturnValue({ limit: mocks.limit })
})

describe('verified cross-provider identity', () => {
  it('queries only visible Local works in the same typed namespace', async () => {
    mocks.limit.mockResolvedValue({ data: [
      { work_id: localId, external_id: '123' },
      { work_id: localId, external_id: 'tmdb:tv:123' },
      { work_id: 'unexpected', external_id: '456' },
    ], error: null })
    expect(await verifiedLocalTmdbIds([local], 'movie')).toEqual(new Map([[123, local.id]]))
    expect(mocks.from).toHaveBeenCalledWith('catalog_external_ids')
    expect(mocks.eq).toHaveBeenCalledWith('entity_kind', 'movie')
    expect(mocks.in).toHaveBeenCalledWith('work_id', [localId])
  })

  it('does not guess mappings from shared titles or fail the search if lookup is unavailable', async () => {
    expect(await verifiedLocalTmdbIds([local], 'tv')).toEqual(new Map())
    expect(mocks.from).not.toHaveBeenCalled()
    mocks.limit.mockResolvedValue({ data: null, error: { message: 'fixture failure' } })
    expect(await verifiedLocalTmdbIds([local], 'movie')).toEqual(new Map())
  })
})
