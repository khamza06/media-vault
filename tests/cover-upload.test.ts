import { beforeEach, describe, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ requireCurrentUser: vi.fn(), rpc: vi.fn(), readiness: vi.fn(), createSignedUploadUrl: vi.fn(), uploadToSignedUrl: vi.fn() }))
vi.mock('../lib/auth/dal', () => mocks)
vi.mock('../lib/supabase/server', () => ({ createSupabaseServerClient: () => ({ rpc: mocks.rpc, storage: { from: () => ({
  createSignedUploadUrl: mocks.createSignedUploadUrl, getPublicUrl: (path: string) => ({ data: { publicUrl: `https://fixture.invalid/${path}` } }),
}) } }) }))
vi.mock('../lib/supabase/client', () => ({ supabaseBrowser: { storage: { from: () => ({ uploadToSignedUrl: mocks.uploadToSignedUrl }) } } }))
import { prepareCoverUploadAction } from '../app/actions/storage'
import { uploadCoverFile } from '../lib/cover-upload'
import { MAX_COVER_FILE_SIZE, validateCoverFile } from '../lib/storage'

beforeEach(() => {
  vi.resetAllMocks()
  mocks.requireCurrentUser.mockResolvedValue({ id: 'owner', accessToken: 'fixture' })
  mocks.rpc.mockReturnValue({ abortSignal: mocks.readiness })
  mocks.readiness.mockResolvedValue({ data: true, error: null })
  mocks.createSignedUploadUrl.mockResolvedValue({ data: { token: 'one-path-token' }, error: null })
  mocks.uploadToSignedUrl.mockResolvedValue({ error: null })
})
describe('cover upload boundaries', () => {
  it.each([1,1024*1024+1,MAX_COVER_FILE_SIZE])('uploads a private owner reference (%i bytes)',async size=>{
    const file=new File([new Uint8Array(size)],'cover.png',{type:'image/png'})
    expect(validateCoverFile(file)).toBeNull()
    expect(await uploadCoverFile(file)).toMatchObject({success:true,error:null,url:expect.stringMatching(/^private-cover:owner\//)})
    expect(mocks.createSignedUploadUrl).toHaveBeenCalledWith(expect.stringMatching(/^owner\//),{upsert:false})
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith('private_cover_upload_ready')
    expect(mocks.readiness).toHaveBeenCalledWith(expect.any(AbortSignal))
    expect(mocks.readiness.mock.invocationCallOrder[0]).toBeLessThan(mocks.createSignedUploadUrl.mock.invocationCallOrder[0])
    expect(mocks.uploadToSignedUrl).toHaveBeenCalledWith(expect.stringMatching(/^owner\//),'one-path-token',file,{contentType:'image/png',cacheControl:'0'})
  })
  it.each([{ size: MAX_COVER_FILE_SIZE + 1, type: 'image/png' }, { size: 1, type: 'text/html' }, { size: 0, type: 'image/png' }, { size: NaN, type: 'image/png' }])('rejects invalid file metadata %j without issuing a token', async (file) => {
    expect(validateCoverFile(file)).toBeTruthy()
    expect((await prepareCoverUploadAction(file)).data).toBeNull()
    expect(mocks.createSignedUploadUrl).not.toHaveBeenCalled()
    expect(mocks.rpc).not.toHaveBeenCalled()
  })
  it('returns a storage error without claiming success', async () => {
    mocks.uploadToSignedUrl.mockResolvedValue({ error: { message: 'Upload rejected' } })
    expect(await uploadCoverFile(new File(['x'], 'cover.png', { type: 'image/png' }))).toMatchObject({ success: false, url: null })
  })
  it('requires authentication before signing any path', async () => {
    mocks.requireCurrentUser.mockRejectedValue(new Error('redirect'))
    await expect(prepareCoverUploadAction({ size: 1, type: 'image/png' })).rejects.toThrow('redirect')
    expect(mocks.createSignedUploadUrl).not.toHaveBeenCalled()
    expect(mocks.rpc).not.toHaveBeenCalled()
  })

  it.each([false, null, undefined, 1, 'true', { ready: true }, [true]])('blocks unconfirmed readiness %j without any upload token', async data => {
    mocks.readiness.mockResolvedValue({ data, error: null })
    expect(await prepareCoverUploadAction({ size: 1, type: 'image/png' })).toMatchObject({ data: null, error: expect.stringContaining('temporarily unavailable') })
    expect(mocks.createSignedUploadUrl).not.toHaveBeenCalled()
  })

  it.each(['missing migration', 'permission denied', 'transport', 'timeout'])('blocks %s without disclosing diagnostics', async reason => {
    if (reason === 'transport' || reason === 'timeout') mocks.readiness.mockRejectedValue(new Error('PRIVATE DIAGNOSTIC'))
    else mocks.readiness.mockResolvedValue({ data: true, error: { message: 'PRIVATE DIAGNOSTIC' } })
    const result = await prepareCoverUploadAction({ size: 1, type: 'image/png' })
    expect(result.data).toBeNull()
    expect(result.error).not.toContain('PRIVATE')
    expect(mocks.createSignedUploadUrl).not.toHaveBeenCalled()
  })

  it('checks readiness on every request and preserves the old reference on denied replacement', async () => {
    const file = new File(['png'], 'cover.png', { type: 'image/png' })
    expect((await uploadCoverFile(file)).success).toBe(true)
    mocks.readiness.mockResolvedValue({ data: false, error: null })
    expect(await uploadCoverFile(file)).toMatchObject({ success: false, url: null })
    expect(mocks.rpc).toHaveBeenCalledTimes(2)
    expect(mocks.createSignedUploadUrl).toHaveBeenCalledTimes(1)
    expect(mocks.uploadToSignedUrl).toHaveBeenCalledTimes(1)
  })

  it('uses a fresh immutable path for each verified replacement', async () => {
    await prepareCoverUploadAction({ size: 1, type: 'image/png' })
    await prepareCoverUploadAction({ size: 1, type: 'image/png' })
    const [first, second] = mocks.createSignedUploadUrl.mock.calls
    expect(first[0]).not.toBe(second[0])
    expect(first[1]).toEqual({ upsert: false })
    expect(second[1]).toEqual({ upsert: false })
  })
})
