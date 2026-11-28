import 'server-only'
import { assertProviderAccess, providerRequest } from './provider-policy'
import { safeWikidataTitle, wikidataUserAgent } from './wikidata-request-policy'
import { extractWikidataFacts, isWikidataQid, wikidataAnimeFormat, type WikidataFacts, type WikidataLanguage } from './wikidata-facts'
import type { CatalogSearchPage } from './catalog-types'
import { reserveWikidataDiscovery, WikidataBudgetError } from './wikidata-throttle'
import { wikidataRetryUntil } from './wikidata-retry-after'
import type { CatalogDiagnostics } from './catalog-diagnostics'
import { rankCatalogCandidates } from './catalog-title-quality'
import { getDefaultStatus } from './media'
import { isCatalogSearchType, mapCatalogSearchTypeToMediaType, type CatalogSearchType } from './search-safety'

import { WikidataDiscoveryError, type WikidataErrorCode } from './catalog-errors'
export { WikidataDiscoveryError, wikidataErrorStatus } from './catalog-errors'
export type WikidataSearchContext = { signal?: AbortSignal; diagnostics?: CatalogDiagnostics }

// Ephemeral per-worker protection, not a distributed quota. No query/user data cache.
let busy = false
let nextRequestAt = 0
let cooldownUntil = 0
let sharedCooldown: string | null = null
const factsCache = new Map<string, {expires:number; facts:WikidataFacts}>()
const TTL = 5 * 60_000

function backoff(response: Response) {
  sharedCooldown = wikidataRetryUntil(response.headers.get('Retry-After'))
  const until = sharedCooldown === 'infinity' ? Infinity : sharedCooldown.startsWith('seconds:') ? Date.now() + Math.max(1000, Number(sharedCooldown.slice(8))*1000) : Date.parse(sharedCooldown)
  const ms = until - Date.now()
  cooldownUntil = Math.max(cooldownUntil, until)
  return Math.min(86400,Math.ceil(ms/1000))
}

async function json(parameters: Record<string,string>, operation:'search'|'details',leaseSignal:AbortSignal,context:WikidataSearchContext) {
  const started = Date.now()
  const timeout = AbortSignal.timeout(5000)
  const signal = AbortSignal.any([timeout,leaseSignal,...(context.signal ? [context.signal] : [])])
  let status: number | undefined
  try {
    if (Date.now() < cooldownUntil) throw new WikidataDiscoveryError('wikidata-rate-limited', Math.min(86400,Math.ceil((cooldownUntil-Date.now())/1000)))
    const delay = Math.max(0,nextRequestAt-Date.now())
    if (delay) await new Promise(resolve=>setTimeout(resolve,delay))
    signal.throwIfAborted()
    nextRequestAt = Date.now()+1000
    const url = new URL('https://www.wikidata.org/w/api.php')
    for (const [key,value] of Object.entries({format:'json',maxlag:'5',...parameters})) url.searchParams.set(key,value)
    const response = await providerRequest(url, {signal}, operation)
    status = response.status
    if (!response.ok) {
      const retry = response.status === 429 || response.status === 503 || response.headers.has('Retry-After') ? backoff(response) : 0
      await response.body?.cancel().catch(()=>{})
      throw new WikidataDiscoveryError(response.status === 429 ? 'wikidata-rate-limited' : 'wikidata-upstream',retry)
    }
    const reader = response.body?.getReader()
    if (!reader) throw new WikidataDiscoveryError('wikidata-upstream')
    const chunks:Uint8Array[]=[]; let length=0
    try {
      while (true) {
        const part = await reader.read()
        if (part.done) break
        length += part.value.length
        if (length > 2_000_000) throw new WikidataDiscoveryError('wikidata-upstream')
        chunks.push(part.value)
      }
    } finally { await reader.cancel().catch(()=>{}) }
    const bytes = new Uint8Array(length); let offset=0
    for (const chunk of chunks) { bytes.set(chunk,offset); offset+=chunk.length }
    let payload
    try { payload = JSON.parse(new TextDecoder().decode(bytes)) } catch { throw new WikidataDiscoveryError('wikidata-upstream') }
    if (!payload || typeof payload!=='object' || Array.isArray(payload)) throw new WikidataDiscoveryError('wikidata-upstream')
    if (payload.error) {
      if (payload.error.code === 'ratelimited') throw new WikidataDiscoveryError('wikidata-rate-limited',backoff(response))
      throw new WikidataDiscoveryError('wikidata-upstream',payload.error.code === 'maxlag' ? backoff(response) : 0)
    }
    context.diagnostics?.({stage:operation,outcome:'ok',status,durationMs:Date.now()-started})
    return {payload,cacheAllowed:!/(?:no-store|private)/i.test(response.headers.get('Cache-Control')??'')}
  } catch (cause) {
    const error = cause instanceof WikidataDiscoveryError ? cause : new WikidataDiscoveryError(context.signal?.aborted ? 'wikidata-cancelled' : timeout.aborted || leaseSignal.aborted || (cause instanceof Error && cause.name === 'TimeoutError') ? 'wikidata-timeout' : 'wikidata-network')
    context.diagnostics?.({stage:operation,outcome:error.code==='wikidata-cancelled'?'cancelled':'error',code:error.code,status,durationMs:Date.now()-started})
    throw error
  }
}

export async function searchWikidataCatalog(query:string,type?:CatalogSearchType,language:WikidataLanguage='en',limit=8,context:WikidataSearchContext={}):Promise<CatalogSearchPage> {
  if (context.signal?.aborted) throw new WikidataDiscoveryError('wikidata-cancelled')
  if (!safeWikidataTitle(query) || !['ru','en','ja','ko','zh'].includes(language) || (type!==undefined && !isCatalogSearchType(type)) || !Number.isInteger(limit) || limit<1 || limit>20) throw new WikidataDiscoveryError('wikidata-invalid-query')
  assertProviderAccess('wikidata','search'); assertProviderAccess('wikidata','details')
  try { wikidataUserAgent() } catch { throw new WikidataDiscoveryError('wikidata-unconfigured') }
  if (Date.now()<cooldownUntil) throw new WikidataDiscoveryError('wikidata-rate-limited',Math.min(86400,Math.ceil((cooldownUntil-Date.now())/1000)))
  if (busy) throw new WikidataDiscoveryError('wikidata-busy',1)
  busy=true
  let release: ((cooldown: string | null) => Promise<void>) | undefined
  try {
    sharedCooldown = null
    const budget = await reserveWikidataDiscovery(context.diagnostics)
    release = budget.release
    for (const [key,value] of factsCache) if (value.expires<=Date.now()) factsCache.delete(key)
    const {payload:found} = await json({action:'wbsearchentities',search:query,language,uselang:language,limit:'8',type:'item'},'search',budget.signal,context)
    if (!Array.isArray(found.search) || found.search.length>8) throw new WikidataDiscoveryError('wikidata-upstream')
    const ids:string[]=[...new Set<string>(found.search.map((row:{id?:unknown})=>row?.id).filter(isWikidataQid))]
    const missing=ids.filter(id=>!factsCache.has(`${id}:${language}`))
    const fresh=new Map<string,WikidataFacts>()
    if (missing.length) {
      const {payload,cacheAllowed}=await json({action:'wbgetentities',ids:missing.join('|'),props:'labels|aliases|claims|info',languages:'ru|en|ja|ko|zh'},'details',budget.signal,context)
      if (!payload.entities || typeof payload.entities!=='object' || Array.isArray(payload.entities)) throw new WikidataDiscoveryError('wikidata-upstream')
      for (const id of missing) {
        const entity=payload.entities[id]
        if (entity?.id!==id) continue
        const facts=extractWikidataFacts(entity,language)
        if (!facts) continue
        fresh.set(id,facts)
        if (cacheAllowed) {
          while (factsCache.size>=80) factsCache.delete(factsCache.keys().next().value!)
          factsCache.set(`${id}:${language}`,{expires:Date.now()+TTL,facts})
        }
      }
    }
    const facts=ids.map(id=>fresh.get(id)??factsCache.get(`${id}:${language}`)?.facts).filter((row):row is WikidataFacts=>Boolean(row))
      .map(row=>structuredClone(row))
      .filter(row=>!type || row.mediaType===mapCatalogSearchTypeToMediaType(type))
    return {provider:'Wikidata',page:1,hasMore:false,data:rankCatalogCandidates(facts.map(row=>({
      id:`wikidata:${row.qid}`,provider:'Wikidata',title:row.title,type:row.mediaType,alternativeTitles:row.alternativeTitles,
      subtitle:`${row.workKind} · ${row.qid} · curator review required`,score:1,status:getDefaultStatus(row.mediaType),
      description:'',imageUrl:'',genres:'',totalProgress:'',year:row.year,wikidataFacts:structuredClone(row),animeFormat:wikidataAnimeFormat(row),
    })),query).slice(0,limit)}
  } catch (error) {
    if (error instanceof WikidataBudgetError) {
      const code: WikidataErrorCode = error.reason === 'cooldown' || error.reason === 'limit' ? 'wikidata-rate-limited' : error.reason === 'unconfigured' ? 'wikidata-unconfigured' : error.reason === 'worker-auth' ? 'wikidata-worker-auth' : error.reason === 'session' ? 'catalog-unauthorized' : error.reason === 'busy' ? 'wikidata-busy' : 'wikidata-rpc'
      throw new WikidataDiscoveryError(code,error.retryAfter)
    }
    if (error instanceof WikidataDiscoveryError) throw error
    throw new WikidataDiscoveryError('wikidata-unavailable')
  } finally {
    // Persist cooldown and acknowledge the lease in one database transaction.
    // A lost write leaves all workers blocked, including after lease expiry.
    try { await release?.(sharedCooldown) } finally { busy=false }
  }
}
