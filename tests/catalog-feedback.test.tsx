// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { render } from './render-with-preferences'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(window.location.search), useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock('../components/lists/AddToListButton', () => ({ default: () => null }))
import CatalogDiscover from '../components/catalog/CatalogDiscover'
import { CatalogSearchError, fetchCatalogPage, parseRetryAfter, type CatalogPageRequest } from '../lib/catalog-client'
import type { CatalogSearchPage } from '../lib/catalog-types'

async function flushSearch() { await act(async () => { await vi.advanceTimersByTimeAsync(401) }) }
beforeEach(() => { vi.useFakeTimers(); window.history.replaceState(null, '', '/discover?type=anime&q=Fixture') })
afterEach(() => { cleanup(); vi.useRealTimers() })

describe('catalog source feedback', () => {
  it.each(['en','ru'] as const)('keeps English interface copy for %s discovery results',async language=>{
    window.history.replaceState(null,'','/discover?q=Fixture&source=wikidata&type=book')
    const loadPage=vi.fn(async():Promise<CatalogSearchPage>=>({page:1,provider:'Wikidata',hasMore:false,data:[],discovery:{mode:'wikidata-only',language,limited:true}}))
    render(<CatalogDiscover ownedItems={[]} lists={[]} loadPage={loadPage}/>);await flushSearch()
    expect(screen.getByText(/Wikidata checks up to 8 title matches/)).toBeTruthy()
    expect(screen.getByText(/A work match does not confirm a particular edition/)).toBeTruthy()
    expect(screen.getByRole('button',{name:'Add title manually'})).toBeTruthy()
    expect(loadPage).toHaveBeenCalledTimes(1)
  })
  it('parses delta seconds and HTTP dates into bounded retry seconds', () => {
    expect(parseRetryAfter('12', 0)).toBe(12)
    expect(parseRetryAfter(new Date(15_000).toUTCString(), 0)).toBe(15)
    expect(parseRetryAfter('invalid', 0)).toBeUndefined()
    expect(parseRetryAfter('0', 0)).toBeUndefined()
    expect(parseRetryAfter('999999', 0)).toBe(86_400)
  })

  it('turns an HTTP cooldown response into a typed error carrying its retry deadline', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'Busy', code: 'wikidata-busy' }), { status: 429, headers: { 'Retry-After': '7', 'Content-Type': 'application/json' } })))
    await expect(fetchCatalogPage({ query: 'Fixture', type: 'anime', source: 'wikidata', page: 1 }, new AbortController().signal))
      .rejects.toMatchObject({ name: 'CatalogSearchError', message: 'Busy', code: 'wikidata-busy', retryAfter: 7 })
  })
  it('keeps Retry-After feedback when an intermediary returns a non-JSON error',async()=>{
    vi.stubGlobal('fetch',vi.fn(async()=>new Response('Unavailable',{status:429,headers:{'Retry-After':'8'}})))
    await expect(fetchCatalogPage({query:'Fixture',type:'anime',source:'wikidata',page:1},new AbortController().signal)).rejects.toMatchObject({name:'CatalogSearchError',retryAfter:8,message:'Search is unavailable. Try again or choose another source.'})
  })

  it('keeps local-only source language independent and shows returned scope hints', async () => {
    window.history.replaceState(null, '', '/discover?type=anime&q=Fixture&source=local-only')
    const loadPage = vi.fn(async (input: CatalogPageRequest): Promise<CatalogSearchPage> => ({ page: input.page, provider: 'Local', hasMore: false, data: [], discovery: { mode: 'local-only', language: 'all', limited: false } }))
    render(<CatalogDiscover ownedItems={[]} lists={[]} loadPage={loadPage} />)
    await flushSearch()
    expect(loadPage.mock.lastCall?.[0].source).toBe('local-only')
    expect(screen.getByText('Local catalog searches names and aliases in every language.')).toBeTruthy()
    expect(screen.queryByText('Wikidata search language: English')).toBeNull()
  })

  it('shows fallback and bounded Wikidata disclosures from response metadata', async () => {
    const loadPage = vi.fn(async (input: CatalogPageRequest): Promise<CatalogSearchPage> => ({ page: input.page, provider: 'Wikidata', hasMore: false, data: [], discovery: { mode: 'local-fallback', language: 'en', limited: true } }))
    render(<CatalogDiscover ownedItems={[]} lists={[]} loadPage={loadPage} />)
    await flushSearch()
    expect(screen.queryByText('Local matches may be incomplete. Try Wikidata for broader discovery.')).toBeNull()
    expect(screen.getByText(/Wikidata checks up to 8 title matches in the selected language/)).toBeTruthy()
  })

  it('waits for Retry-After, keeps manual entry available, and never auto-retries', async () => {
    const loadPage = vi.fn(async () => { throw new CatalogSearchError('Busy; retry later.', 'wikidata-busy', 2) })
    render(<CatalogDiscover ownedItems={[]} lists={[]} loadPage={loadPage} />)
    await flushSearch()
    const retry = screen.getByRole('button', { name: 'Try again in 2s' }) as HTMLButtonElement
    expect(retry.disabled).toBe(true)
    expect(screen.getByRole('button', { name: 'Add title manually' })).toBeTruthy()
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    expect(screen.getByRole('button', { name: 'Try again in 1s' })).toBeTruthy()
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    expect((screen.getByRole('button', { name: 'Retry search' }) as HTMLButtonElement).disabled).toBe(false)
    expect(loadPage).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'Retry search' }))
    await flushSearch()
    expect(loadPage).toHaveBeenCalledTimes(2)
  })
})

it('classifies browser connectivity failure without exposing raw error text',async()=>{
  vi.stubGlobal('fetch',vi.fn(async()=>{throw new TypeError('private transport detail')}))
  await expect(fetchCatalogPage({query:'Fixture',type:'anime',source:'wikidata',page:1},new AbortController().signal))
    .rejects.toMatchObject({code:'catalog-network',message:'Your connection was interrupted. Check your connection and try again.'})
})
it('rejects malformed success responses safely',async()=>{
  vi.stubGlobal('fetch',vi.fn(async()=>Response.json({unexpected:'private upstream detail'})))
  await expect(fetchCatalogPage({query:'Fixture',type:'anime',source:'wikidata',page:1},new AbortController().signal))
    .rejects.toMatchObject({code:'catalog-response'})
})
