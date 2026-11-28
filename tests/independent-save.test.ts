import { beforeEach, describe, expect, it, vi } from 'vitest'
const mocks=vi.hoisted(()=>({rpc:vi.fn(),createItem:vi.fn(),user:{id:'owner',accessToken:'synthetic'} as {id:string;accessToken:string}|null}))
vi.mock('server-only',()=>({}))
vi.mock('next/cache',()=>({revalidatePath:vi.fn()}))
vi.mock('../lib/auth/dal',()=>({getCurrentUser:async()=>mocks.user,requireCurrentUser:async()=>mocks.user}))
vi.mock('../lib/supabase/server',()=>({createSupabaseServerClient:()=>({rpc:mocks.rpc})}))
vi.mock('../lib/data/items',()=>({createItem:mocks.createItem,deleteItem:vi.fn(),incrementItemProgress:vi.fn(),updateItem:vi.fn(),updateItemFavorite:vi.fn()}))
vi.mock('../lib/data/storage',()=>({deleteOwnedCoverByPublicUrl:vi.fn()}))
import { createItemAction } from '../app/actions/items'
import type { MediaItemInput } from '../lib/media'
const input:MediaItemInput={title:'Personal rename',type:'Book',status:'Reading',progress:'2',totalProgress:'',rating:'9',notes:'  **EXACT**\n',genres:'',favorite:true,imageUrl:'',startedAt:'',completedAt:'',externalRatingLabel:'',externalRatingValue:''}
beforeEach(()=>{vi.clearAllMocks();mocks.user={id:'owner',accessToken:'synthetic'};mocks.rpc.mockResolvedValue({data:[{item_id:'saved',already_exists:false}],error:null})})
describe('atomic independent save and restore',()=>{
  it('passes a typed reference to the owner RPC and retains tracking',async()=>{
    expect(await createItemAction(input,'wikidata:Q42')).toMatchObject({success:true,itemId:'saved'})
    expect(mocks.rpc).toHaveBeenCalledWith('create_independent_item',{p_source:'wikidata',p_work_id:'Q42',p_item:expect.objectContaining({title:input.title,notes:input.notes,progress:2,rating:9,favorite:true,type:'Book'})})
    expect(mocks.createItem).not.toHaveBeenCalled()
  })
  it('returns the existing item on repeated save; failed linkage never falls back to manual creation',async()=>{
    mocks.rpc.mockResolvedValueOnce({data:[{item_id:'existing',already_exists:true}],error:null})
    expect(await createItemAction(input,'wikidata:Q42')).toMatchObject({success:true,alreadyExists:true,itemId:'existing'})
    mocks.rpc.mockResolvedValueOnce({data:null,error:{message:'missing migration'}})
    expect(await createItemAction(input,'wikidata:Q43')).toMatchObject({success:false})
    expect(mocks.createItem).not.toHaveBeenCalled()
  })
  it('denies an anonymous save before RPC access',async()=>{
    mocks.user=null
    expect(await createItemAction(input,'wikidata:Q42')).toMatchObject({success:false})
    expect(mocks.rpc).not.toHaveBeenCalled()
  })
})
