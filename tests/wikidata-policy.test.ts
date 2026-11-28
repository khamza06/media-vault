import {afterEach,describe,expect,it,vi} from 'vitest'
vi.mock('server-only',()=>({}))
import {providerRequest} from '../lib/provider-policy'
const base='https://www.wikidata.org/w/api.php?format=json&maxlag=5&action=wbsearchentities&language=en&uselang=en&limit=8&type=item&search=Fixture'
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs()})
describe('Wikidata actual network boundary',()=>{
  it.each([
    base+'&notes=private',base+'&search=Second',base.replace('limit=8','limit=500'),base.replace('Fixture','name%40example.com'),
    base.replace('www.wikidata.org','en.wikipedia.org'),base.replace('/w/api.php','/wiki/Q42'),
    'https://query.wikidata.org/sparql?query=anything',
    'https://www.wikidata.org/w/api.php?format=json&maxlag=5&action=wbgetentities&ids=Q0&props=labels%7Caliases%7Cclaims%7Cinfo&languages=ru%7Cen%7Cja%7Cko%7Czh',
  ])('denies unbounded or unrelated API requests',async url=>{
    const transport=vi.fn();vi.stubGlobal('fetch',transport)
    await expect(providerRequest(url,{},'search')).rejects.toMatchObject({code:'provider-policy-disabled'})
    expect(transport).not.toHaveBeenCalled()
  })
  it('never forwards private credentials or caller headers to the approved API',async()=>{
    vi.stubEnv('WIKIDATA_CONTACT','mailto:operator@example.invalid')
    const transport=vi.fn().mockResolvedValue(new Response('{}'));vi.stubGlobal('fetch',transport)
    await providerRequest(base,{headers:{Authorization:'private',Cookie:'private','X-Email':'private'},credentials:'include'},'search')
    const init=transport.mock.calls[0][1]
    expect(init).toMatchObject({credentials:'omit',redirect:'error',cache:'no-store'})
    expect(Object.keys(init.headers).sort()).toEqual(['Accept','Accept-Encoding','User-Agent'])
    expect(init.headers['User-Agent']).toBe('MediaVaultDiscovery/0.4 (mailto:operator@example.invalid)')
  })
})
