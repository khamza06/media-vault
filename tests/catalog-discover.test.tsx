// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { render } from './render-with-preferences'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(window.location.search), useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock('../components/lists/AddToListButton', () => ({ default: () => null }))
import CatalogDiscover from '../components/catalog/CatalogDiscover'
import CatalogPreview from '../components/catalog/CatalogPreview'
import type { CatalogPageRequest } from '../lib/catalog-client'
import type { CatalogSearchCandidate, CatalogSearchPage } from '../lib/catalog-types'

const candidate: CatalogSearchCandidate = { id: 'fixture:1', title: 'Fixture', type: 'Anime', provider: 'AniList', description: '', genres: '', imageUrl: '', status: 'Planning', score: 1, subtitle: null, totalProgress: '', year: null }

function pageFor(input: CatalogPageRequest): CatalogSearchPage {
  return { page: input.page, provider: input.source === 'local' ? 'Local' : input.source === 'jikan' ? 'Jikan' : 'AniList', hasMore: input.page < 2, data: Array.from({ length: 20 }, (_, index) => ({ ...candidate, id: `fixture:${(input.page - 1) * 20 + index}`, title: `${input.query} ${index}` })) }
}
async function flushSearch() {
  await act(async () => { await vi.advanceTimersByTimeAsync(401) })
}
beforeEach(() => {
  vi.useFakeTimers()
  window.history.replaceState(null, '', '/discover?type=anime')
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals() })

describe('Discover interactions', () => {
  it('automatically searches a Cyrillic draft in Russian while keeping English UI',async()=>{
    const loadPage=vi.fn(async(input:CatalogPageRequest)=>pageFor(input))
    render(<CatalogDiscover ownedItems={[]} lists={[]} loadPage={loadPage}/>)
    fireEvent.change(screen.getByRole('textbox',{name:'Search titles'}),{target:{value:'Атака титанов'}})
    await flushSearch()
    expect(loadPage.mock.lastCall?.[0]).toMatchObject({query:'Атака титанов',discoveryLanguage:'ru'})
    expect(screen.getByRole('textbox',{name:'Search titles'})).toBeTruthy()
  })
  it('honors explicit English search for Cyrillic content',async()=>{
    window.history.replaceState(null,'','/discover?type=anime&language=en')
    const loadPage=vi.fn(async(input:CatalogPageRequest)=>pageFor(input))
    render(<CatalogDiscover ownedItems={[]} lists={[]} loadPage={loadPage}/>)
    fireEvent.change(screen.getByRole('textbox',{name:'Search titles'}),{target:{value:'Атака титанов'}})
    await flushSearch()
    expect(loadPage.mock.lastCall?.[0]).toMatchObject({query:'Атака титанов',discoveryLanguage:'en'})
  })

  it.each(['ru','en','ja','ko','zh'])('keeps explicit Wikidata language %s in the search request',async language=>{
    window.history.replaceState(null,'',`/discover?type=anime&q=Fixture&source=wikidata&language=${language}`)
    const loadPage=vi.fn(async(input:CatalogPageRequest)=>pageFor(input))
    render(<CatalogDiscover ownedItems={[]} lists={[]} loadPage={loadPage}/> )
    await flushSearch()
    expect(loadPage.mock.lastCall?.[0]).toMatchObject({source:'wikidata',discoveryLanguage:language,query:'Fixture',page:1})
  })
  it('clears the catalog draft and URL without another provider call, retaining input focus', async () => {
    const loadPage = vi.fn(async (input: CatalogPageRequest) => pageFor(input))
    render(<CatalogDiscover ownedItems={[]} lists={[]} loadPage={loadPage} />)
    const input = screen.getByRole('textbox', { name: 'Search titles' })
    fireEvent.change(input, { target: { value: 'Re' } })
    await flushSearch()
    expect(screen.getByRole('textbox', { name: /^Search titles$/ })).toBe(input)
    fireEvent.click(screen.getByRole('button', { name: 'Clear catalog search' }))
    await flushSearch()
    expect((input as HTMLInputElement).value).toBe('')
    expect(document.activeElement).toBe(input)
    expect(window.location.search).toBe('?type=anime')
    expect(screen.queryByRole('button', { name: /^Preview / })).toBeNull()
    expect(loadPage).toHaveBeenCalledTimes(1)
  })
  it('searches two-character titles after the same debounce', async () => {
    const loadPage = vi.fn(async (input: CatalogPageRequest) => pageFor(input))
    render(<CatalogDiscover ownedItems={[]} lists={[]} loadPage={loadPage} />)
    fireEvent.change(screen.getByRole('textbox', { name: 'Search titles' }), { target: { value: 'Re' } })
    await flushSearch()
    expect(loadPage.mock.lastCall?.[0].query).toBe('Re')
  })
  it('debounces typing and keeps focused input, without Enter or blur', async () => {
    const loadPage = vi.fn(async (input: CatalogPageRequest) => pageFor(input))
    render(<CatalogDiscover ownedItems={[]} lists={[]} loadPage={loadPage} />)
    const input = screen.getByRole('textbox', { name: 'Search titles' })
    input.focus()
    fireEvent.change(input, { target: { value: 'naruto' } })
    expect(loadPage).not.toHaveBeenCalled()
    await flushSearch()
    expect(screen.getAllByRole('button', { name: /^Preview / })).toHaveLength(20)
    expect(document.activeElement).toBe(input)
    expect(window.location.search).toBe('?type=anime&q=naruto')
  })

  it('resets pagination when returning to an earlier source', async () => {
    const loadPage = vi.fn(async (input: CatalogPageRequest) => pageFor(input))
    const view = render(<CatalogDiscover ownedItems={[]} lists={[]} loadPage={loadPage} />)
    fireEvent.change(screen.getByRole('textbox', { name: 'Search titles' }), { target: { value: 'naruto' } })
    await flushSearch()
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }))
    await flushSearch()
    expect(screen.getAllByRole('button', { name: /^Preview / })).toHaveLength(40)
    window.history.replaceState(null, '', '/discover?type=anime&q=naruto&source=jikan')
    view.rerender(<CatalogDiscover ownedItems={[]} lists={[]} loadPage={loadPage} />)
    await flushSearch()
    window.history.replaceState(null, '', '/discover?type=anime&q=naruto')
    view.rerender(<CatalogDiscover ownedItems={[]} lists={[]} loadPage={loadPage} />)
    await flushSearch()
    expect(loadPage.mock.lastCall?.[0]).toMatchObject({ source: 'local-only', page: 1 })
    expect(screen.getAllByRole('button', { name: /^Preview / })).toHaveLength(20)
  })

  it('ignores an old response after a new query has completed', async () => {
    let finishSlow: ((page: CatalogSearchPage) => void) | undefined
    const loadPage = vi.fn((input: CatalogPageRequest) => input.query === 'slow'
      ? new Promise<CatalogSearchPage>((resolve) => { finishSlow = resolve })
      : Promise.resolve(pageFor(input)))
    render(<CatalogDiscover ownedItems={[]} lists={[]} loadPage={loadPage} />)
    const input = screen.getByRole('textbox', { name: 'Search titles' })
    fireEvent.change(input, { target: { value: 'slow' } })
    await flushSearch()
    fireEvent.change(input, { target: { value: 'naruto' } })
    await flushSearch()
    await act(async () => { finishSlow?.({ data: [{ ...candidate, title: 'Old result' }], hasMore: false, page: 1, provider: 'AniList' }) })
    expect(screen.queryByRole('button', { name: 'Preview Old result' })).toBeNull()
    expect(screen.getAllByRole('button', { name: /^Preview naruto/ })).toHaveLength(20)
  })
})

describe('preview dialog lifecycle', () => {
  it('does not dismiss itself from a queued Strict Mode cleanup close event', async () => {
    // JSDOM does not implement the native dialog methods used in the real browser.
    Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function (this: HTMLDialogElement) { this.open = true } })
    Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value: function (this: HTMLDialogElement) {
      this.open = false
      queueMicrotask(() => this.dispatchEvent(new Event('close')))
    } })
    const onClose = vi.fn()
    render(<StrictMode><CatalogPreview candidate={candidate} ownedItem={null} onClose={onClose} /></StrictMode>)
    await act(async () => { await Promise.resolve() })
    expect(screen.getByRole('dialog', { name: 'Fixture' })).toBeTruthy()
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Close preview' }))
    await act(async () => { await Promise.resolve() })
    expect(onClose).toHaveBeenCalledOnce()
    cleanup()
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
  })
})

describe('Block A candidate comparison', () => {
  it('shows same-title identities separately and transfers exactly the selected candidate without detail requests', async () => {
    const first: CatalogSearchCandidate = { ...candidate, provider: 'Local', id: 'local:44000000-0000-4000-8000-000000000001', title: 'Same title', subtitle: 'season', year: '2020', alternativeTitles: ['First season'] }
    const second: CatalogSearchCandidate = { ...first, id: 'local:44000000-0000-4000-8000-000000000002', year: '2022', alternativeTitles: ['Second season'] }
    const loadPage = vi.fn(async () => ({ data: [first, second], hasMore: false, page: 1, provider: 'Local' as const }))
    const fetch = vi.fn(() => { throw new Error('Unexpected detail request') })
    vi.stubGlobal('fetch', fetch)
    Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function (this: HTMLDialogElement) { this.open = true } })
    Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value: function (this: HTMLDialogElement) { this.open = false } })
    const onOpen = vi.fn()
    window.addEventListener('media-vault:open-add-modal', onOpen)
    try {
      render(<CatalogDiscover ownedItems={[{ id: 'owned-first', title: 'Renamed first', type: 'Anime', externalSource: null, externalId: null, workIdentity: { source: 'local', id: '44000000-0000-4000-8000-000000000001', mediaType: 'Anime' } }]} lists={[]} loadPage={loadPage} />)
      fireEvent.change(screen.getByRole('textbox', { name: 'Search titles' }), { target: { value: 'Same' } })
      await flushSearch()
      const cards = screen.getAllByRole('button', { name: 'Preview Same title' })
      expect(cards).toHaveLength(2)
      expect(cards[0].textContent).toContain('Season · 2020')
      expect(cards[1].textContent).toContain('Second season')
      expect(cards[1].textContent).toContain(second.id)
      expect(screen.getByRole('link', { name: 'Open item' }).getAttribute('href')).toBe('/items/owned-first')
      cards[1].focus()
      fireEvent.click(cards[1])
      const consumedCancel = new Event('cancel', { cancelable: true })
      consumedCancel.preventDefault()
      fireEvent(screen.getByRole('dialog'), consumedCancel)
      expect(screen.getByRole('dialog')).toBeDefined()
      fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }))
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(document.activeElement).toBe(cards[1])
      fireEvent.click(cards[1])
      fireEvent.click(screen.getByRole('button', { name: 'Add to vault' }))
      expect(onOpen).toHaveBeenCalledOnce()
      expect((onOpen.mock.calls[0][0] as CustomEvent).detail.candidate).toBe(second)
      expect(fetch).not.toHaveBeenCalled()
      expect(loadPage).toHaveBeenCalledOnce()
    } finally {
      window.removeEventListener('media-vault:open-add-modal', onOpen)
      cleanup()
      Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
      Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
    }
  })
})
