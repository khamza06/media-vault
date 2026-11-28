import {beforeEach,describe,expect,it,vi} from 'vitest'
vi.mock('server-only',()=>({}))
const mocks=vi.hoisted(()=>({searchLocalCatalog:vi.fn(),searchWikidataCatalog:vi.fn()}))
vi.mock('../lib/local-catalog',()=>({searchLocalCatalog:mocks.searchLocalCatalog}))
vi.mock('../lib/wikidata-search',()=>({searchWikidataCatalog:mocks.searchWikidataCatalog}))
import {searchCatalogDiscovery} from '../lib/catalog-discovery'
beforeEach(()=>{vi.resetAllMocks();mocks.searchLocalCatalog.mockResolvedValue({data:[],page:1,provider:'Local',hasMore:false});mocks.searchWikidataCatalog.mockResolvedValue({data:[],page:1,provider:'Wikidata',hasMore:false})})
describe('local-first structured discovery',()=>{
  it('never sends a local match or any private record to Wikidata',async()=>{
    const local={data:[{id:'local:fixture',title:'Fixture'}],provider:'Local'}
    mocks.searchLocalCatalog.mockResolvedValue(local)
    expect(await searchCatalogDiscovery('Fixture','book')).toBe(local)
    expect(mocks.searchWikidataCatalog).not.toHaveBeenCalled()
  })
  it('sends only the explicit title, type, language and bound after a local miss',async()=>{
    await searchCatalogDiscovery('Название','anime',1,5,'ru')
    expect(mocks.searchWikidataCatalog).toHaveBeenCalledExactlyOnceWith('Название','anime','ru',5,{})
  })
  it('does not switch datasets on a later local page',async()=>{
    expect((await searchCatalogDiscovery('Fixture','movie',2)).provider).toBe('Local')
    expect(mocks.searchWikidataCatalog).not.toHaveBeenCalled()
  })
  it('does not bypass an unavailable local rights projection',async()=>{
    mocks.searchLocalCatalog.mockRejectedValue(new Error('Unavailable'))
    await expect(searchCatalogDiscovery('Fixture','book')).rejects.toThrow('Unavailable')
    expect(mocks.searchWikidataCatalog).not.toHaveBeenCalled()
  })
})
