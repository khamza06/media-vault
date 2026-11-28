// @vitest-environment jsdom
import {act,cleanup,fireEvent,screen} from '@testing-library/react'
import {render} from './render-with-preferences'
import {afterEach,beforeEach,expect,it,vi} from 'vitest'
vi.mock('next/navigation',()=>({useSearchParams:()=>new URLSearchParams(window.location.search),useRouter:()=>({refresh:vi.fn()})}))
vi.mock('../components/lists/AddToListButton',()=>({default:()=>null}))
import CatalogDiscover from '../components/catalog/CatalogDiscover'
import {CatalogSearchError,type CatalogPageRequest} from '../lib/catalog-client'
import type {CatalogSearchPage} from '../lib/catalog-types'
const empty=(input:CatalogPageRequest):CatalogSearchPage=>({data:[],provider:'Local',page:input.page,hasMore:false})
const flush=async(ms=500)=>{await act(async()=>{await vi.advanceTimersByTimeAsync(ms)})}
beforeEach(()=>{vi.useFakeTimers();window.history.replaceState(null,'','/discover?type=anime&source=wikidata')})
afterEach(()=>{cleanup();vi.useRealTimers()})
it('does not spend remote quota on slow mobile typing; Search/Enter submits once',async()=>{
 const loadPage=vi.fn(async(i:CatalogPageRequest)=>empty(i));render(<CatalogDiscover ownedItems={[]} lists={[]} loadPage={loadPage}/>)
 const input=screen.getByRole('textbox',{name:'Search titles'})
 for(const query of ['In','Inc','Incep','Inception']){fireEvent.change(input,{target:{value:query}});await flush(800)}
 expect(loadPage).not.toHaveBeenCalled()
 fireEvent.submit(screen.getByRole('form',{name:'Catalog search'}));await flush()
 expect(loadPage).toHaveBeenCalledTimes(1);expect(loadPage.mock.calls[0][0]).toMatchObject({query:'Inception',source:'wikidata'})
 fireEvent.click(screen.getByRole('button',{name:'Search catalog'}));await flush();expect(loadPage).toHaveBeenCalledTimes(1)
 expect(screen.getByText(/No matches/)).toBeTruthy()
})
it('preserves local-only suggestions and submits the default local/fallback source explicitly',async()=>{
 window.history.replaceState(null,'','/discover?type=anime')
 const loadPage=vi.fn(async(i:CatalogPageRequest)=>empty(i));render(<CatalogDiscover ownedItems={[]} lists={[]} loadPage={loadPage}/>)
 fireEvent.change(screen.getByRole('textbox',{name:'Search titles'}),{target:{value:'Атака титанов'}});await flush()
 expect(loadPage.mock.calls[0][0]).toMatchObject({source:'local-only',query:'Атака титанов',discoveryLanguage:'ru'})
 fireEvent.click(screen.getByRole('button',{name:'Search catalog'}));await flush()
 expect(loadPage.mock.calls[1][0]).toMatchObject({source:'local',query:'Атака титанов',discoveryLanguage:'ru'})
 expect(loadPage).toHaveBeenCalledTimes(2)
})
it('does not bypass cooldown by editing/submitting/retrying and does not auto-retry at expiry',async()=>{
 const loadPage=vi.fn(async(i:CatalogPageRequest)=>empty(i)).mockRejectedValueOnce(new CatalogSearchError('Wait before searching again.','wikidata-rate-limited',3))
 render(<CatalogDiscover ownedItems={[]} lists={[]} loadPage={loadPage}/>)
 const input=screen.getByRole('textbox',{name:'Search titles'});fireEvent.change(input,{target:{value:'Inception'}});fireEvent.submit(screen.getByRole('form',{name:'Catalog search'}));await flush()
 expect(loadPage).toHaveBeenCalledTimes(1);expect(screen.getByRole('button',{name:'Try again in 3s'})).toHaveProperty('disabled',true)
 fireEvent.change(input,{target:{value:'Атака титанов'}});fireEvent.submit(screen.getByRole('form',{name:'Catalog search'}));await flush()
 expect(loadPage).toHaveBeenCalledTimes(1)
 await flush(3000);expect(loadPage).toHaveBeenCalledTimes(1)
 fireEvent.submit(screen.getByRole('form',{name:'Catalog search'}));await flush();expect(loadPage).toHaveBeenCalledTimes(2)
})
it('aborts a stale request and ignores late data after a new explicit query',async()=>{
 let finish!:(p:CatalogSearchPage)=>void
 const loadPage=vi.fn((i:CatalogPageRequest,signal:AbortSignal)=>{ expect(signal).toBeInstanceOf(AbortSignal); return i.query==='slow'?new Promise<CatalogSearchPage>(r=>{finish=r}):Promise.resolve(empty(i)) })
 render(<CatalogDiscover ownedItems={[]} lists={[]} loadPage={loadPage}/>);const input=screen.getByRole('textbox',{name:'Search titles'})
 fireEvent.change(input,{target:{value:'slow'}});fireEvent.submit(screen.getByRole('form',{name:'Catalog search'}));await flush()
 const signal=loadPage.mock.calls[0][1] as AbortSignal
 fireEvent.change(input,{target:{value:'new query'}});await flush();expect(signal.aborted).toBe(true);expect(loadPage).toHaveBeenCalledTimes(1)
 fireEvent.submit(screen.getByRole('form',{name:'Catalog search'}));await flush()
 await act(async()=>{finish({...empty({page:1} as CatalogPageRequest),data:[{id:'wikidata:Q1',provider:'Wikidata',title:'Stale title',type:'Movie',status:'Planning',description:'',genres:'',imageUrl:'',totalProgress:'',year:null,subtitle:null,score:1}]})})
 expect(screen.queryByRole('button',{name:'Preview Stale title'})).toBeNull();expect(loadPage).toHaveBeenCalledTimes(2)
})
