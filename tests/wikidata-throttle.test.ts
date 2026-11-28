import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
const mocks = vi.hoisted(() => ({ user: vi.fn(), rpc: vi.fn(), client: vi.fn(), abort: vi.fn() }))
vi.mock('../lib/auth/dal', () => ({ getCurrentUser: mocks.user }))
vi.mock('../lib/supabase/server', () => ({ createSupabaseServerClient: mocks.client }))
import { reserveWikidataDiscovery } from '../lib/wikidata-throttle'
beforeEach(() => { vi.stubEnv('WIKIDATA_WORKER_SECRET','a'.repeat(64)); mocks.user.mockResolvedValue({ accessToken: 'synthetic-owner-token' }); mocks.client.mockReturnValue({ rpc: mocks.rpc }); mocks.rpc.mockReset().mockReturnValue({abortSignal:mocks.abort}); mocks.abort.mockReset() })
afterEach(()=>vi.unstubAllEnvs())

describe('distributed Wikidata budget', () => {
  it('requires server-only configuration before any database call',async()=>{
    vi.stubEnv('WIKIDATA_WORKER_SECRET','')
    await expect(reserveWikidataDiscovery()).rejects.toMatchObject({reason:'unconfigured'})
    expect(mocks.rpc).not.toHaveBeenCalled()
  })
  it('fails closed for guests without a database call', async () => {
    mocks.user.mockResolvedValue(null)
    await expect(reserveWikidataDiscovery()).rejects.toMatchObject({ retryAfter: 0, reason: 'session' })
    expect(mocks.rpc).not.toHaveBeenCalled()
  })
  it.each([{ data: null, error: { message: 'db unavailable' } }, { data: { allowed: true, lease: 'invalid' }, error: null }])('fails closed for missing migration or invalid lease', async result => {
    mocks.abort.mockResolvedValue(result)
    await expect(reserveWikidataDiscovery()).rejects.toThrow()
  })
  it('preserves bounded retry feedback without querying providers', async () => {
    mocks.abort.mockResolvedValue({ data: { allowed: false, retry_after: 7 }, error: null })
    await expect(reserveWikidataDiscovery()).rejects.toMatchObject({ retryAfter: 7 })
  })
  it('keeps long shared cooldown feedback instead of truncating to one minute',async()=>{
    mocks.abort.mockResolvedValue({data:{allowed:false,retry_after:3600,reason:'cooldown'},error:null})
    await expect(reserveWikidataDiscovery()).rejects.toMatchObject({retryAfter:3600,reason:'cooldown'})
  })
  it('reserves and releases only a synthetic lease under owner credentials', async () => {
    const lease = '77777777-7777-4777-8777-777777777777'
    mocks.abort.mockResolvedValueOnce({ data: { allowed: true, lease }, error: null }).mockRejectedValueOnce(new Error('unavailable'))
    const budget = await reserveWikidataDiscovery()
    expect(mocks.client).toHaveBeenCalledWith('synthetic-owner-token')
    expect(mocks.rpc).toHaveBeenCalledWith('reserve_wikidata_discovery_v2', {p_worker_secret:'a'.repeat(64)})
    await expect(budget.release()).resolves.toBeUndefined()
    expect(mocks.rpc).toHaveBeenLastCalledWith('finish_wikidata_discovery_v2', { p_worker_secret:'a'.repeat(64), p_lease: lease, p_cooldown_until:null })
  })
})

it.each([['42501','worker-auth'],['PGRST301','session'],['PGRST202','rpc']])('classifies reserve error %s safely',async(code,reason)=>{
  const diagnostics=vi.fn()
  mocks.abort.mockResolvedValue({data:null,error:{code,message:'private database message'}})
  await expect(reserveWikidataDiscovery(diagnostics)).rejects.toMatchObject({reason,retryAfter:0})
  expect(diagnostics).toHaveBeenCalledWith({stage:'reserve',outcome:'denied',code:reason})
  expect(JSON.stringify(diagnostics.mock.calls)).not.toContain('private')
})
it('records resolved finish failures and keeps independent cleanup semantics',async()=>{
  const diagnostics=vi.fn()
  mocks.abort.mockResolvedValueOnce({data:{allowed:true,lease:'77777777-7777-4777-8777-777777777777'},error:null})
    .mockResolvedValueOnce({error:{message:'private db failure'}})
  const budget=await reserveWikidataDiscovery(diagnostics)
  await budget.release()
  expect(diagnostics).toHaveBeenLastCalledWith(expect.objectContaining({stage:'finish',outcome:'error',code:'rpc'}))
  expect(mocks.abort.mock.calls[1][0]).not.toBe(mocks.abort.mock.calls[0][0])
  expect(JSON.stringify(diagnostics.mock.calls)).not.toContain('private')
})
