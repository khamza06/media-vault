import { beforeEach, describe, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ getCurrentUser: vi.fn(), download: vi.fn() }))
vi.mock('../lib/auth/dal', () => mocks)
vi.mock('../lib/supabase/server', () => ({ createSupabaseServerClient: () => ({ storage: { from: () => ({ download: mocks.download }) } }) }))
import { GET } from '../app/api/private-cover/route'
import { getPrivateCoverPath, privateCoverDeliveryUrl } from '../lib/storage'
import { projectMetadataRecord } from '../lib/metadata-rights'
import { getLegacyImageDisplayUrl } from '../lib/media-image-policy'
const owner = '11111111-1111-4111-8111-111111111111'
const reference = `private-cover:${owner}/123-22222222-2222-4222-8222-222222222222.png`
const request = (value = reference) => new Request(`http://localhost/api/private-cover?reference=${encodeURIComponent(value)}`)
beforeEach(() => { vi.resetAllMocks(); mocks.getCurrentUser.mockResolvedValue({ id: owner, accessToken: 'synthetic' }); mocks.download.mockResolvedValue({ data: new Blob(['png'], { type: 'image/png' }), error: null }) })
describe('private cover delivery', () => {
  it('authenticates every read and disables caches and sniffing', async () => {
    const response = await GET(request())
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toContain('no-store')
    expect(response.headers.get('vary')).toBe('Cookie')
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('location')).toBeNull()
    expect(mocks.download).toHaveBeenCalledWith(getPrivateCoverPath(reference))
  })
  it('rejects absent or expired sessions without Storage calls', async () => {
    mocks.getCurrentUser.mockResolvedValue(null)
    expect((await GET(request())).status).toBe(401)
    expect(mocks.download).not.toHaveBeenCalled()
  })
  it('rejects other owners, arbitrary hosts, traversal and malformed encodings', async () => {
    for (const value of [reference.replace(owner, '33333333-3333-4333-8333-333333333333'), 'https://example.invalid/a.png', 'private-cover:../a.png', 'private-cover:%ZZ']) {
      expect((await GET(request(value))).status).toBe(404)
    }
    expect(mocks.download).not.toHaveBeenCalled()
  })
  it('fails closed for removed objects and invalid response content types', async () => {
    mocks.download.mockResolvedValueOnce({ error: {}, data: null })
    expect((await GET(request())).status).toBe(404)
    mocks.download.mockResolvedValueOnce({ data: new Blob(['<svg/>'], { type: 'image/svg+xml' }) })
    expect((await GET(request())).status).toBe(415)
  })
  it('keeps references only on owner projections, never public or share exports', () => {
    const record = { id: 'item', user_id: owner, type: 'Book', status: 'Planned', title: 'Manual', image_url: reference, notes: 'PRIVATE' }
    expect(projectMetadataRecord(record, 'owner').image_url).toBe(reference)
    for (const surface of ['public', 'share-export'] as const) expect(projectMetadataRecord(record, surface).image_url).toBeNull()
    expect(projectMetadataRecord(record, 'private-backup').image_url).toBe(reference)
    expect(projectMetadataRecord(record, 'public').notes).toBeUndefined()
    expect(record.image_url).toBe(reference)
    expect(getLegacyImageDisplayUrl(reference)).toBe(privateCoverDeliveryUrl(reference))
    expect(getLegacyImageDisplayUrl('https://old.invalid/cover.png')).toBeNull()
  })
})
