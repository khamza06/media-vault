import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('../lib/wikidata-throttle', () => ({ reserveWikidataDiscovery: vi.fn(async () => ({release:async () => {},signal:AbortSignal.timeout(15000)})), WikidataBudgetError: class extends Error {constructor(readonly retryAfter=20,readonly reason='busy'){super('budget')}} }))

const mediaEntity = (id: string, classId = 'Q11424') => ({
  id,
  lastrevid: 1,
  labels: { en: { language: 'en', value: `Fixture ${id}` }, ru: { language: 'ru', value: `Фикстура ${id}` } },
  claims: { P31: [{ rank: 'normal', mainsnak: { snaktype: 'value', datavalue: { type: 'wikibase-entityid', value: { id: classId } } } }] },
})
const searchPayload = (...ids: string[]) => ({ search: ids.map((id) => ({ id, label: `Fixture ${id}`, description: 'untrusted description' })) })
const detailsPayload = (...entities: ReturnType<typeof mediaEntity>[]) => ({ entities: Object.fromEntries(entities.map((entity) => [entity.id, entity])) })
const response = (payload: unknown, status = 200, headers?: HeadersInit) => new Response(JSON.stringify(payload), { status, headers })

let now = 1_000_000
let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>
async function loadSearch(contact = 'mailto:operator@example.invalid') {
  vi.resetModules()
  vi.stubEnv('WIKIDATA_CONTACT', contact)
  return import('../lib/wikidata-search')
}
function setupFetch(implementation: typeof fetch) {
  fetchMock = vi.fn(async (input, init) => {
    now += 1_000
    return implementation(input, init)
  })
  vi.stubGlobal('fetch', fetchMock)
}
function stableClock() {
  vi.spyOn(Date, 'now').mockImplementation(() => now)
}
function urlAt(index: number) {
  return new URL(String(fetchMock.mock.calls[index][0]))
}

beforeEach(() => {
  now = 1_000_000
  vi.stubEnv('WIKIDATA_CONTACT', 'mailto:operator@example.invalid')
  stableClock()
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('Wikidata catalog discovery transport', () => {
  it('persists upstream cooldown before another cold worker is denied',async()=>{
    const gate=await import('../lib/wikidata-throttle')
    const release=vi.fn(async()=>{})
    vi.mocked(gate.reserveWikidataDiscovery).mockResolvedValueOnce({release,signal:AbortSignal.timeout(15000)})
    setupFetch(async()=>response({},429,{'Retry-After':'3600'}))
    const first=await loadSearch()
    await expect(first.searchWikidataCatalog('Fixture title')).rejects.toMatchObject({code:'wikidata-rate-limited'})
    expect(release).toHaveBeenCalledWith('seconds:3600')
    vi.mocked(gate.reserveWikidataDiscovery).mockRejectedValueOnce(new gate.WikidataBudgetError(3600,'cooldown'))
    const second=await loadSearch()
    await expect(second.searchWikidataCatalog('Fixture title')).rejects.toMatchObject({code:'wikidata-rate-limited'})
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
  it('never reaches transport when shared budget denies a search',async()=>{
    const gate=await import('../lib/wikidata-throttle')
    vi.mocked(gate.reserveWikidataDiscovery).mockRejectedValueOnce(new gate.WikidataBudgetError(9))
    setupFetch(async()=>response({}))
    const {searchWikidataCatalog}=await loadSearch()
    await expect(searchWikidataCatalog('Fixture title')).rejects.toMatchObject({code:'wikidata-busy'})
    expect(fetchMock).not.toHaveBeenCalled()
  })
  it('honors no-store responses and rechecks operator configuration before cached access',async()=>{
    setupFetch(async input=>String(input).includes('wbsearchentities') ? response(searchPayload('Q100')) : response(detailsPayload(mediaEntity('Q100')),200,{'Cache-Control':'no-store'}))
    const {searchWikidataCatalog}=await loadSearch()
    await searchWikidataCatalog('Fixture title')
    await searchWikidataCatalog('Another title')
    expect(fetchMock).toHaveBeenCalledTimes(4)
    vi.stubEnv('WIKIDATA_CONTACT','')
    await expect(searchWikidataCatalog('Fixture title')).rejects.toMatchObject({code:'wikidata-unconfigured'})
    expect(fetchMock).toHaveBeenCalledTimes(4)
  })
  it('uses bounded requests, privacy-safe headers and only returns parser facts', async () => {
    setupFetch(async (input) => String(input).includes('wbsearchentities')
      ? response(searchPayload('Q100', 'Q101'))
      : response(detailsPayload(mediaEntity('Q100'), mediaEntity('Q101'))))
    const { searchWikidataCatalog } = await loadSearch()
    const page = await searchWikidataCatalog('Fixture title', undefined, 'ja')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(urlAt(0).searchParams.get('action')).toBe('wbsearchentities')
    expect(urlAt(0).searchParams.get('language')).toBe('ja')
    expect(urlAt(0).searchParams.get('uselang')).toBe('ja')
    expect(urlAt(0).searchParams.get('limit')).toBe('8')
    expect(urlAt(1).searchParams.get('ids')).toBe('Q100|Q101')
    expect(urlAt(1).searchParams.get('languages')).toBe('ru|en|ja|ko|zh')
    expect(urlAt(1).searchParams.get('props')).toBe('labels|aliases|claims|info')
    for (const [index] of fetchMock.mock.calls.entries()) {
      const init = fetchMock.mock.calls[index][1]
      expect(init).toMatchObject({ redirect: 'error', credentials: 'omit' })
      expect(new Headers(init?.headers).get('User-Agent')).toContain('mailto:operator@example.invalid')
      expect(urlAt(index).searchParams.get('maxlag')).toBe('5')
      expect(urlAt(index).searchParams.has('images')).toBe(false)
      expect(urlAt(index).searchParams.has('descriptions')).toBe(false)
    }
    expect(page.data).toHaveLength(2)
    expect(page.data[0]).toMatchObject({ id: 'wikidata:Q100', provider: 'Wikidata', title: 'Fixture Q100', description: '', imageUrl: '', type: 'Movie' })
    expect(page.data[0]).not.toHaveProperty('externalId')
    expect(page.data[0]).not.toHaveProperty('description', 'untrusted description')
  })

  it('filters invalid QIDs and cannot use search-row IDs to broaden detail requests', async () => {
    setupFetch(async (input) => String(input).includes('wbsearchentities')
      ? response({ search: [{ id: 'Q100' }, { id: 'Q0' }, { id: 'Q100|Q101' }, { id: 'q102' }] })
      : response(detailsPayload(mediaEntity('Q100'))))
    const { searchWikidataCatalog } = await loadSearch()
    await searchWikidataCatalog('Fixture title')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(urlAt(1).searchParams.get('ids')).toBe('Q100')
  })

  it('filters taxonomy conflicts, wrong media types and never auto-selects among candidates', async () => {
    setupFetch(async (input) => String(input).includes('wbsearchentities')
      ? response(searchPayload('Q100', 'Q101', 'Q102'))
      : response({ entities: {
        Q100: mediaEntity('Q100', 'Q11424'),
        Q101: mediaEntity('Q101', 'Q5398426'),
        Q102: { ...mediaEntity('Q102', 'Q11424'), claims: { P31: [mediaEntity('Q102').claims.P31[0], { rank: 'normal', mainsnak: { snaktype: 'value', datavalue: { type: 'wikibase-entityid', value: { id: 'Q5398426' } } } }] } },
      } }))
    const { searchWikidataCatalog } = await loadSearch()
    expect((await searchWikidataCatalog('Fixture title', 'movie')).data.map((row) => row.id)).toEqual(['wikidata:Q100'])
    expect((await searchWikidataCatalog('Fixture title', 'book')).data).toEqual([])
    expect(fetchMock).toHaveBeenCalledTimes(4)
  })

  it('rejects untrusted input and unknown options without HTTP', async () => {
    setupFetch(async () => response({}))
    const { searchWikidataCatalog, WikidataDiscoveryError } = await loadSearch()
    for (const query of ['operator@example.com', 'Title\nmore', 'https://example.invalid', { title: 'Fixture' } as unknown as string]) {
      await expect(searchWikidataCatalog(query)).rejects.toBeInstanceOf(WikidataDiscoveryError)
    }
    await expect(searchWikidataCatalog('Fixture title', 'not-a-type' as never)).rejects.toMatchObject({ code: 'wikidata-invalid-query' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('fails closed when operator contact is missing, before either request', async () => {
    setupFetch(async () => response({}))
    const { searchWikidataCatalog } = await loadSearch('')
    await expect(searchWikidataCatalog('Fixture title')).rejects.toMatchObject({ code: 'wikidata-unconfigured' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('honors 429 Retry-After cooldown without retrying the failed request', async () => {
    setupFetch(async () => response({}, 429, { 'Retry-After': '30' }))
    const { searchWikidataCatalog } = await loadSearch()
    await expect(searchWikidataCatalog('Fixture title')).rejects.toMatchObject({ code: 'wikidata-rate-limited', retryAfter: 30 })
    await expect(searchWikidataCatalog('Another title')).rejects.toMatchObject({ code: 'wikidata-rate-limited' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('uses maxlag response cooldown and hides upstream errors', async () => {
    setupFetch(async () => response({ error: { code: 'maxlag', info: 'private upstream detail' } }))
    const { searchWikidataCatalog } = await loadSearch()
    await expect(searchWikidataCatalog('Fixture title')).rejects.toMatchObject({ code: 'wikidata-upstream', retryAfter: 60 })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]).toBeDefined()
    const generic = await loadSearch()
    setupFetch(async () => response({ secret: 'not exposed' }, 500))
    await expect(generic.searchWikidataCatalog('Another title')).rejects.toMatchObject({ code: 'wikidata-upstream', retryAfter: 0 })
  })

  it('classifies a timeout without leaking the underlying message', async () => {
    setupFetch(async () => { throw new DOMException('private timeout detail', 'TimeoutError') })
    const { searchWikidataCatalog } = await loadSearch()
    await expect(searchWikidataCatalog('Fixture title')).rejects.toMatchObject({ code: 'wikidata-timeout', message: 'Wikidata took too long to respond. Try again or add a title manually.', retryAfter: 0 })
  })

  it('rejects overlapping work and reuses then expires bounded facts cache entries', async () => {
    let release!: (value: Response) => void
    setupFetch((input) => String(input).includes('wbsearchentities')
      ? new Promise<Response>((resolve) => { release = resolve })
      : Promise.resolve(response(detailsPayload(mediaEntity('Q100')))))
    const { searchWikidataCatalog, WikidataDiscoveryError } = await loadSearch()
    const first = searchWikidataCatalog('Fixture title')
    await Promise.resolve()
    await expect(searchWikidataCatalog('Second title')).rejects.toBeInstanceOf(WikidataDiscoveryError)
    release(response(searchPayload('Q100')))
    await first

    setupFetch(async (input) => String(input).includes('wbsearchentities')
      ? response(searchPayload('Q100'))
      : response(detailsPayload(mediaEntity('Q100'))))
    await searchWikidataCatalog('Fixture title')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await searchWikidataCatalog('Fixture title')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    now += 5 * 60_000
    await searchWikidataCatalog('Fixture title')
    expect(fetchMock).toHaveBeenCalledTimes(4)
  })
})

it.each([401,403,500,503])('classifies upstream HTTP %s separately from worker authentication',async status=>{
  setupFetch(async()=>response({},status))
  const diagnostics=vi.fn()
  const {searchWikidataCatalog}=await loadSearch()
  await expect(searchWikidataCatalog('Fixture title',undefined,'en',8,{diagnostics})).rejects.toMatchObject({code:'wikidata-upstream'})
  expect(diagnostics).toHaveBeenCalledWith(expect.objectContaining({stage:'search',outcome:'error',status,code:'wikidata-upstream'}))
})
it('classifies network errors without exposing their message',async()=>{
  setupFetch(async()=>{throw new TypeError('private network details')})
  const {searchWikidataCatalog}=await loadSearch()
  await expect(searchWikidataCatalog('Fixture title')).rejects.toMatchObject({code:'wikidata-network',retryAfter:0})
})
it('cancels provider work but independently releases the reserved lease',async()=>{
  const gate=await import('../lib/wikidata-throttle')
  const release=vi.fn(async()=>{})
  vi.mocked(gate.reserveWikidataDiscovery).mockResolvedValueOnce({release,signal:AbortSignal.timeout(15000)})
  const controller=new AbortController()
  setupFetch(async()=>{controller.abort();throw new DOMException('Aborted','AbortError')})
  const {searchWikidataCatalog}=await loadSearch()
  await expect(searchWikidataCatalog('Fixture title',undefined,'en',8,{signal:controller.signal})).rejects.toMatchObject({code:'wikidata-cancelled'})
  expect(release).toHaveBeenCalledExactlyOnceWith(null)
})
