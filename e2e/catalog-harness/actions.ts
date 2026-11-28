import type { MediaItemInput } from '../../lib/media'
import { independentWorkKey, parseIndependentWork } from '../../lib/independent-work'
export function savedFixtureItems() { return JSON.parse(sessionStorage.getItem('catalog-fixture-items') ?? '[]') as (MediaItemInput & { id:string; workIdentity?:import('../../lib/independent-work').IndependentWorkIdentity })[] }
export async function createItemAction(input: MediaItemInput, catalogId?: string) {
  const identity=parseIndependentWork(catalogId,input.type)
  if (catalogId !== undefined && !identity) throw new Error('Unexpected provider/shared identity')
  const previous=savedFixtureItems()
  const existing=identity?previous.find(item=>item.workIdentity && independentWorkKey(item.workIdentity)===independentWorkKey(identity)):undefined
  if(existing) return {success:true,error:null,alreadyExists:true,itemId:existing.id}
  // Synthetic browser sink, NOT an authorization or database implementation.
  const item={...input,id:crypto.randomUUID(),...(identity?{workIdentity:identity}:{})}
  sessionStorage.setItem('catalog-fixture-items',JSON.stringify([...previous,item]))
  window.dispatchEvent(new CustomEvent('fixture:saved', { detail: item }))
  return { success: true, error: null }
}
export async function addItemToListsAction() { throw new Error('Unexpected list write') }

export async function quickUpdateItemAction(
  id: string,
  input: { progress?: number | null; volumeProgress?: number | null; status?: string },
) {
  const items = savedFixtureItems()
  const item = items.find(row => row.id === id)
  if (!item) throw new Error('Expected a saved synthetic item')
  if (input.progress !== undefined) item.progress = String(input.progress ?? 0)
  if (input.volumeProgress !== undefined) item.volumeProgress = input.volumeProgress == null ? '' : String(input.volumeProgress)
  if (input.status !== undefined) item.status = input.status
  sessionStorage.setItem('catalog-fixture-items', JSON.stringify(items))
  return { success: true, error: null }
}
