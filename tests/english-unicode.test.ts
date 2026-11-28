import { render } from './render-with-preferences'
// @vitest-environment jsdom
import { createElement } from 'react'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { serializeVaultExportCsv, serializeVaultExportJson, type VaultExportItem } from '../lib/backup'
import { normalizeMediaTitle, identificationSearchTerms } from '../lib/title-identification'
import { wikidataQueryLanguage } from '../lib/wikidata-facts'
import { defaultLibraryFilters, filterAndSortMediaItems } from '../lib/library-filters'
import type { MediaItem } from '../lib/media'
vi.mock('server-only',()=>({}))
const mocks=vi.hoisted(()=>({importCsvItems:vi.fn(),rpc:vi.fn()}))
vi.mock('../app/actions/import',()=>({importCsvItems:mocks.importCsvItems}))
vi.mock('next/navigation',()=>({useRouter:()=>({refresh:vi.fn()})}))
vi.mock('../lib/supabase/server',()=>({createSupabaseServerClient:()=>({rpc:mocks.rpc})}))
import CsvImporter from '../components/import/CsvImporter'
const title='Атака титанов — 日本語 🦉'
const notes='  Кириллица, запятая\r\n**Заметки** и ё / е\u0308 / 𐍈  '
const id='550e8400-e29b-41d4-a716-446655440001'
const item:VaultExportItem={id,title,type:'Book',status:'Reading',notes,genres:[],image_url:null,completed_at:null,created_at:null,external_rating_label:null,external_rating_value:null,favorite:false,last_progress_at:null,progress:3,rating:8,started_at:null,total_progress:null}
beforeEach(()=>{vi.clearAllMocks();mocks.importCsvItems.mockResolvedValue({error:null,imported:1,invalid:0,skipped:0,failed:0,usedExternalIdColumns:true})})
afterEach(cleanup)
describe('English UI preserves multilingual content',()=>{
 it('keeps Cyrillic matching and original search terms; no content transliteration',()=>{
  expect(normalizeMediaTitle(' АТАКА   ТИТАНОВ ')).toBe('атака титанов')
  expect(identificationSearchTerms(['Атака титанов'])).toContain('Атака титанов')
  expect(wikidataQueryLanguage('Атака титанов','en')).toBe('ru')
  const media={...item,genres:[],type:'Book',notes} as unknown as MediaItem
  expect(filterAndSortMediaItems([media],{...defaultLibraryFilters,query:'АТАКА ТИТАНОВ'})).toHaveLength(1)
  expect(media.title).toBe(title);expect(media.notes).toBe(notes)
 })
 it('preserves exact Unicode titles, notes and list names in a private JSON backup',()=>{
  const lists=[{id:'550e8400-e29b-41d4-a716-446655440002',name:'Мой список 日本語',description:'Описание 🦉',item_ids:[id]}]
  const payload=JSON.parse(serializeVaultExportJson([item],lists))
  expect(payload.items[0].title).toBe(title);expect(payload.items[0].notes).toBe(notes)
  expect(payload.lists[0].name).toBe(lists[0].name);expect(payload.lists[0].description).toBe(lists[0].description)
 })
 it('round-trips UTF-8 CSV through the actual preview and mocked import boundary',async()=>{
  const csv=serializeVaultExportCsv([item])
  expect(Buffer.from(csv,'utf8').toString('utf8')).toBe(csv)
  render(createElement(CsvImporter,{canImport:true}))
  fireEvent.change(document.querySelector('#csv-import-file')!,{target:{files:{item:()=>({name:'unicode.csv',text:async()=>csv})}}})
  await screen.findByText(title,{exact:true})
  fireEvent.click(screen.getByRole('button',{name:/^Import selected CSV rows$/}))
  await waitFor(()=>expect(mocks.importCsvItems).toHaveBeenCalledOnce())
  expect(mocks.importCsvItems.mock.calls[0][0][0]).toMatchObject({title,notes})
 })
})
