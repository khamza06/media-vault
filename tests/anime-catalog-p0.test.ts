import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ client: vi.fn(), user: vi.fn(), create: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('../lib/supabase/server', () => ({ createSupabaseServerClient: mocks.client }))
vi.mock('../lib/auth/dal', () => ({ getCurrentUser: mocks.user, requireCurrentUser: mocks.user }))
vi.mock('../lib/data/items', () => ({ createItem: mocks.create }))
vi.mock('../lib/data/storage', () => ({ deleteOwnedCoverByPublicUrl: vi.fn() }))

import { createItemAction } from '../app/actions/items'
import { catalogCandidateToInput, catalogKindLabel, getOwnedCatalogItem } from '../lib/catalog-view'
import { parseIndependentWork } from '../lib/independent-work'
import { searchLocalCatalog } from '../lib/local-catalog'
import fixture from '../lib/verified-anime-manga.json'

const film = fixture.works[0]
const series = fixture.works[1]
const user = { id: 'test-owner', accessToken: 'ordinary-test-session' }
const externalRows = fixture.works.map(work => ({
  work_id: work.id, external_id: work.qid, namespace: 'wikidata', entity_kind: 'item',
  catalog_works: { media_type: work.type, work_kind: work.workKind },
}))
const oldItem = { id: '70000000-0000-4000-8000-000000000001', notes: 'Keep these notes', progress: 1, rating: 9, status: 'Watching' }
const oldLink = { item_id: oldItem.id, user_id: user.id, source: 'wikidata', work_id: film.qid, media_type: 'Anime' }
let mappings: typeof externalRows
let links: typeof oldLink[]
let mappingFailure: boolean
let formatRows: { id: string; media_type: string; anime_format: string | null }[]
const rpc = vi.fn()

function from(table: string) {
  if (table !== 'catalog_external_ids' && table !== 'item_work_links' && table !== 'catalog_works') throw new Error('Unexpected table')
  const data = table === 'catalog_external_ids' ? mappings : table === 'catalog_works' ? formatRows : links
  const filters: ((row: Record<string, unknown>) => boolean)[] = []
  let limit = Infinity
  const query = {
    select: () => query,
    eq: (key: string, value: string) => { filters.push(row => row[key] === value); return query },
    in: (key: string, values: string[]) => { filters.push(row => values.includes(String(row[key]))); return query },
    limit: (max: number) => { limit = max; return query },
    abortSignal: async () => {
      if (table === 'catalog_external_ids' && mappingFailure) return { data: null, error: { message: 'Lookup failed' } }
      return { data: data.filter(row => filters.every(filter => filter(row))).slice(0, limit), error: null }
    },
  }
  return query
}

beforeEach(() => {
  mappings = [...externalRows]
  links = []
  formatRows = []
  mappingFailure = false
  mocks.user.mockResolvedValue(user)
  mocks.client.mockReturnValue({ from, rpc })
  rpc.mockReset().mockImplementation(async (name, args) => {
    if (name === 'create_independent_item') return { data: [{ item_id: 'new-entry', already_exists: false }], error: null }
    if (name !== 'search_local_catalog') throw new Error('Unexpected RPC')
    const query = args.p_query.toLowerCase()
    const rows = fixture.works.filter(work => work.type === args.p_type && [work.title, ...work.aliases.map(alias => alias.title)]
      .some(title => title.toLowerCase().startsWith(query)))
    return { data: rows.map(work => ({
      id: work.id, title: work.title, media_type: work.type, work_kind: work.workKind,
      alternative_titles: work.aliases.map(alias => alias.title),
    })), error: null }
  })
})

describe('reviewed Anime and Manga catalog', () => {
  it.each([film.title, ...film.aliases.map(alias => alias.title)])('finds the same verified film via %s', async query => {
    const page = await searchLocalCatalog(query, 'anime')
    expect(page.data).toHaveLength(1)
    expect(page.data[0]).toMatchObject({ id: `local:${film.id}`, verifiedWorkAlias: `wikidata:${film.qid}`, animeFormat: 'film', imageUrl: '' })
    expect(catalogKindLabel(page.data[0])).toBe('Anime movie')
    expect(catalogCandidateToInput(page.data[0])).toMatchObject({ totalProgress: '1', type: 'Anime', status: 'Planning' })
  })

  it('distinguishes the series from its second season and keeps Manga family types distinct', async () => {
    const anime = await searchLocalCatalog('Attack on Titan', 'anime')
    expect(anime.data.map(catalogKindLabel)).toEqual(['Anime TV series', 'Anime season'])
    expect(new Set(anime.data.map(item => item.id)).size).toBe(2)
    for (const [query, type, label] of [['One Piece', 'manga', 'Manga'], ['Solo Leveling', 'manhwa', 'Manhwa'], ['長歌行', 'manhua', 'Manhua']] as const) {
      const result = await searchLocalCatalog(query, type)
      expect(result.data.map(catalogKindLabel)).toEqual([label])
      expect(catalogCandidateToInput(result.data[0]).status).toBe('Reading')
    }
  })

  it.each(['local', 'wikidata'] as const)('opens an existing exact linked item via %s without updating', async source => {
    links = [oldLink]
    const input = catalogCandidateToInput((await searchLocalCatalog(film.title, 'anime')).data[0], 'Would overwrite this')
    const id = source === 'local' ? `local:${film.id}` : `wikidata:${film.qid}`
    expect(await createItemAction(input, id)).toMatchObject({ itemId: oldItem.id, alreadyExists: true })
    expect(rpc.mock.calls.map(([name]) => name)).toEqual(['search_local_catalog'])
    expect(mocks.create).not.toHaveBeenCalled()
    expect(oldItem).toEqual({ id: oldLink.item_id, notes: 'Keep these notes', progress: 1, rating: 9, status: 'Watching' })
  })

  it('uses one canonical atomic save key for both sources and never selects a different owner', async () => {
    links = [{ ...oldLink, user_id: 'other-owner' }]
    const [candidate] = (await searchLocalCatalog(film.title, 'anime')).data
    const input = catalogCandidateToInput(candidate)
    await Promise.all([createItemAction(input, candidate.id), createItemAction(input, candidate.verifiedWorkAlias)])
    expect(rpc.mock.calls.filter(([name]) => name === 'create_independent_item').map(([, args]) => [args.p_source, args.p_work_id]))
      .toEqual([['local', film.id], ['local', film.id]])
  })

  it('leaves ambiguous links and identical titles separate', async () => {
    mappings.push({ ...externalRows[0], external_id: 'Q9876' })
    const [candidate] = (await searchLocalCatalog(film.title, 'anime')).data
    expect(candidate.verifiedWorkAlias).toBeUndefined()
    const own = { id: oldItem.id, title: film.title, type: 'Anime', externalId: null, externalSource: null,
      workIdentity: parseIndependentWork(`wikidata:${film.qid}`, 'Anime')! }
    expect(getOwnedCatalogItem(candidate, [own])).toBeNull()
    const id = `wikidata:${film.qid}`
    await createItemAction(catalogCandidateToInput(candidate), id)
    expect(rpc).toHaveBeenLastCalledWith('create_independent_item', expect.objectContaining({ p_source: 'wikidata', p_work_id: film.qid }))
  })

  it('does not trust identifiers from another namespace or type', async () => {
    mappings = [{ ...externalRows[0], namespace: 'anilist' }, { ...externalRows[1], external_id: film.qid, catalog_works: { media_type: 'Manga', work_kind: 'work' } }]
    expect((await searchLocalCatalog(film.title, 'anime')).data[0].verifiedWorkAlias).toBeUndefined()
    const [candidate] = (await searchLocalCatalog(series.title, 'anime')).data
    expect(candidate.verifiedWorkAlias).toBeUndefined()
  })

  it('keeps local search working during mapping failure and stops the affected write', async () => {
    mappingFailure = true
    const [candidate] = (await searchLocalCatalog(film.title, 'anime')).data
    expect(candidate).toMatchObject({ id: `local:${film.id}`, title: film.title })
    expect(await createItemAction(catalogCandidateToInput(candidate), candidate.id)).toMatchObject({ success: false })
    expect(rpc.mock.calls.map(([name]) => name)).toEqual(['search_local_catalog'])
    expect(mocks.create).not.toHaveBeenCalled()
  })
})

it('loads the stored Anime format independently of external identity availability', async () => {
  mappingFailure = true
  formatRows = [{ id: film.id, media_type: 'Anime', anime_format: 'film' }]
  const [candidate] = (await searchLocalCatalog(film.title, 'anime')).data
  expect(candidate).toMatchObject({ animeFormat: 'film' })
  expect(candidate.verifiedWorkAlias).toBeUndefined()
})

it('keeps unverified anime format and episode total unknown', async () => {
  mappings = []
  formatRows = [{ id: film.id, media_type: 'Anime', anime_format: null }]
  const [candidate] = (await searchLocalCatalog(film.title, 'anime')).data
  expect(candidate.animeFormat).toBeUndefined()
  expect(catalogCandidateToInput(candidate).totalProgress).toBe('')
})
