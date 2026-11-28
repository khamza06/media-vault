import { beforeEach, expect, it, vi } from 'vitest'
const mocks=vi.hoisted(()=>({read:vi.fn(),client:{fixture:true},user:vi.fn()}))
vi.mock('server-only',()=>({}))
vi.mock('../lib/auth/dal',()=>({requireCurrentUser:mocks.user}))
vi.mock('../lib/supabase/server',()=>({createSupabaseServerClient:()=>mocks.client}))
vi.mock('../lib/data/backup-items',()=>({readAllOwnedBackupRows:mocks.read}))
import { getOwnedWorkLinks } from '../lib/data/work-links'
beforeEach(()=>{vi.clearAllMocks();mocks.user.mockResolvedValue({id:'owner',accessToken:'synthetic'});mocks.read.mockResolvedValue({data:[],error:null})})
it('reads only authenticated owner rows using the complete paginated helper',async()=>{
  mocks.read.mockResolvedValue({data:[{id:'link',item_id:'item',source:'wikidata',work_id:'Q42',media_type:'Book'}],error:null})
  expect(await getOwnedWorkLinks()).toEqual({links:[{itemId:'item',identity:{source:'wikidata',id:'Q42',mediaType:'Book'}}],error:null,schemaReady:true})
  expect(mocks.read).toHaveBeenCalledWith(mocks.client,'owner','id,item_id,source,work_id,media_type','item_work_links')
})
it('preserves backend failure instead of claiming an empty known library',async()=>{
  mocks.read.mockResolvedValue({data:null,error:{message:'Could not find the table public.item_work_links'}})
  expect(await getOwnedWorkLinks()).toMatchObject({links:[],schemaReady:false,error:{message:expect.any(String)}})
  mocks.read.mockResolvedValue({data:null,error:{message:'Network unavailable'}})
  expect(await getOwnedWorkLinks()).toMatchObject({schemaReady:true,error:{message:'Network unavailable'}})
})
it('does not read private links without a trusted authenticated user',async()=>{
  mocks.user.mockRejectedValue(new Error('Sign in required'))
  await expect(getOwnedWorkLinks()).rejects.toThrow('Sign in required')
  expect(mocks.read).not.toHaveBeenCalled()
})
