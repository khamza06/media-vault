import nextEnv from '@next/env'
import {cleanup,screen} from '@testing-library/react'
import { render } from '../render-with-preferences'
import {expect,it,vi} from 'vitest'
vi.mock('next/navigation',()=>({useRouter:()=>({refresh:vi.fn()})}))
vi.mock('server-only',()=>({}))
// Retired direct-adapter live path: the shared budget now requires a verified
// request session. Never substitute a permissive gate to keep this test live.
vi.mock('../../lib/wikidata-throttle',()=>({
  reserveWikidataDiscovery:async()=>{throw new Error('Use authenticated local application verification')},
  WikidataBudgetError:class extends Error {},
}))
vi.mock('next/link',()=>({default:({children,href}:{children:import('react').ReactNode;href:string})=><a href={href}>{children}</a>}))
import {searchWikidataCatalog,WikidataDiscoveryError} from '../../lib/wikidata-search'
import {wikidataUserAgent,wikidataRequestInScope} from '../../lib/wikidata-request-policy'
import {providerRequest} from '../../lib/provider-policy'
import CatalogPreview from '../../components/catalog/CatalogPreview'
import type {CatalogSearchType} from '../../lib/search-safety'
import type {WikidataLanguage} from '../../lib/wikidata-facts'

// No database/auth modules. Configuration is loaded without printing files/values.
nextEnv.loadEnvConfig(process.cwd(),true,{info(){},error(){}})
const cases:Array<{name:string;query:string;type:CatalogSearchType;language:WikidataLanguage}>=[
  {name:'movie-en',query:'Inception',type:'movie',language:'en'},
  {name:'anime-ja',query:'千と千尋の神隠し',type:'anime',language:'ja'},
  {name:'manga-ru',query:'Берсерк',type:'manga',language:'ru'},
  {name:'book-ko',query:'호빗',type:'book',language:'ko'},
  {name:'manhua-zh',query:'一人之下',type:'manhua',language:'zh'},
]

it('renders a synthetic candidate before attempting live display verification',()=>{
  const original=Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype,'showModal')
  const originalClose=Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype,'close')
  Object.defineProperty(HTMLDialogElement.prototype,'showModal',{configurable:true,value:function(this:HTMLDialogElement){this.open=true}})
  Object.defineProperty(HTMLDialogElement.prototype,'close',{configurable:true,value:function(this:HTMLDialogElement){this.open=false}})
  try {
    const view=render(<CatalogPreview candidate={{id:'wikidata:Q1',provider:'Wikidata',title:'Synthetic fixture',type:'Movie',status:'Planning',description:'',imageUrl:'',genres:'',totalProgress:'',year:null,score:1,subtitle:'work'}} ownedItem={null} onClose={()=>{}}/>)
    expect(screen.getByRole('dialog',{name:'Synthetic fixture'})).toBeTruthy()
    expect(view.container.querySelector('img')).toBeNull()
  } finally {
    cleanup()
    if(original) Object.defineProperty(HTMLDialogElement.prototype,'showModal',original)
    else Reflect.deleteProperty(HTMLDialogElement.prototype,'showModal')
    if(originalClose) Object.defineProperty(HTMLDialogElement.prototype,'close',originalClose)
    else Reflect.deleteProperty(HTMLDialogElement.prototype,'close')
  }
})

it.skip('historical direct-adapter smoke; superseded by authenticated local E2E: performs at most ten identified Wikidata reads, checks real candidates and renders previews without saving',async()=>{
  const expectedUA=wikidataUserAgent() // Fail before any HTTP if not configured.
  const nativeFetch=globalThis.fetch.bind(globalThis)
  const requests:Array<{operation:string;status:number|null;elapsedMs:number}>=[]
  const results:Array<{name:string;count?:number;displayed?:boolean;code?:string}>=[]
  const allowedTitles=new Set(cases.map(item=>item.query))
  let active=0
  let maxActive=0
  let failures=0
  vi.stubGlobal('fetch',async(input:RequestInfo|URL,init?:RequestInit)=>{
    const url=new URL(String(input))
    const operation=url.searchParams.get('action')==='wbsearchentities'?'search':'details'
    expect(url.origin==='https://www.wikidata.org').toBe(true)
    expect(wikidataRequestInScope(url,operation)).toBe(true)
    expect(requests.length<10).toBe(true)
    const headers=new Headers(init?.headers)
    expect(headers.get('User-Agent')===expectedUA).toBe(true)
    expect([...headers.keys()].sort()).toEqual(['accept','accept-encoding','user-agent'])
    expect(init?.credentials).toBe('omit')
    expect(init?.redirect).toBe('error')
    expect(init?.signal).toBeDefined()
    expect(init?.body).toBeUndefined()
    if(operation==='search') expect(allowedTitles.has(url.searchParams.get('search')??'')).toBe(true)
    const row={operation,status:null as number|null,elapsedMs:0}
    requests.push(row);active++;maxActive=Math.max(maxActive,active)
    const started=Date.now()
    try {const response=await nativeFetch(input,init);row.status=response.status;return response}
    finally {row.elapsedMs=Date.now()-started;active--}
  })
  // jsdom lacks native modal methods; only this browser primitive is simulated.
  const originalShow=Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype,'showModal')
  const originalClose=Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype,'close')
  Object.defineProperty(HTMLDialogElement.prototype,'showModal',{configurable:true,value:function(this:HTMLDialogElement){this.open=true}})
  Object.defineProperty(HTMLDialogElement.prototype,'close',{configurable:true,value:function(this:HTMLDialogElement){this.open=false}})
  try {
    const before=requests.length
    for(const url of ['https://graphql.anilist.co','https://api.jikan.moe/v4/anime/20','https://shikimori.one/api/animes/20','https://kitsu.io/api/edge/anime']) {
      await expect(providerRequest(url,{},'search')).rejects.toMatchObject({code:'provider-policy-disabled'})
    }
    expect(requests.length).toBe(before)
    console.log('Disabled-provider checks: four blocked before transport.')
    for(const item of cases) {
      try {
        const page=await searchWikidataCatalog(item.query,item.type,item.language,3)
        expect(page.hasMore).toBe(false)
        expect(page.data.length<=3).toBe(true)
        for(const candidate of page.data) {
          expect(/^wikidata:Q[1-9]\d*$/.test(candidate.id)).toBe(true)
          expect(candidate.title.length>0 && candidate.description==='' && candidate.imageUrl==='').toBe(true)
          expect(candidate.wikidataFacts?.revision && candidate.wikidataFacts.classification.length>0).toBeTruthy()
        }
        let displayed=false
        if(page.data[0]) {
          const view=render(<CatalogPreview candidate={page.data[0]} ownedItem={null} onClose={()=>{}}/>)
          expect(screen.getByRole('dialog',{name:page.data[0].title})).toBeTruthy()
          expect(screen.getByText('Selecting this candidate creates a personal entry only. Shared catalog publication requires trusted curator approval.')).toBeTruthy()
          expect(view.container.querySelector('img')).toBeNull()
          displayed=true;cleanup()
        }
        results.push({name:item.name,count:page.data.length,displayed})
      } catch(error) {
        failures++
        results.push({name:item.name,code:error instanceof WikidataDiscoveryError?error.code:'smoke-check-failed'})
        break // No retries, no additional traffic after failure/cooldown.
      }
    }
    console.log(JSON.stringify({requests,results,maxActive,privateHeadersForwarded:false,databaseWrites:0}))
    expect(failures,'All planned searches must complete before claiming full live verification').toBe(0)
    expect(results).toHaveLength(cases.length)
    expect(maxActive).toBeLessThanOrEqual(1)
    expect(results.some(row=>row.displayed)).toBe(true)
  } finally {
    cleanup()
    if(originalShow) Object.defineProperty(HTMLDialogElement.prototype,'showModal',originalShow)
    else Reflect.deleteProperty(HTMLDialogElement.prototype,'showModal')
    if(originalClose) Object.defineProperty(HTMLDialogElement.prototype,'close',originalClose)
    else Reflect.deleteProperty(HTMLDialogElement.prototype,'close')
    vi.unstubAllGlobals()
  }
})
