vi.mock('server-only',()=>({}))
import { describe, expect, it, vi } from 'vitest'
const rpc=vi.hoisted(()=>vi.fn())
vi.mock('../lib/supabase/server',()=>({createSupabaseServerClient:()=>({rpc})}))
import { searchLocalCatalog } from '../lib/local-catalog'
describe('Cyrillic catalog boundary with English-only interface',()=>{
 it('passes exact Cyrillic query and preserves Russian aliases from the RPC',async()=>{
  rpc.mockResolvedValue({data:[{id:'550e8400-e29b-41d4-a716-446655440001',title:'Attack on Titan',media_type:'Book',work_kind:'work',alternative_titles:['Атака титанов']}],error:null})
  const result=await searchLocalCatalog('Атака титанов','book')
  expect(rpc).toHaveBeenCalledWith('search_local_catalog',expect.objectContaining({p_query:'Атака титанов'}))
  expect(result.data[0].alternativeTitles).toEqual(['Атака титанов'])
 })
})
