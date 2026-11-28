vi.mock('next/headers', () => ({ cookies: async () => ({ set: mocks.set }) }))

import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ set: vi.fn() }))
import { POST } from '../app/api/metadata-language/route'

beforeEach(() => mocks.set.mockClear())

describe('metadata language preference API', () => {
  it.each(['en', 'ru', 'original'])('stores %s as metadata preference only', async metadataLanguage => {
    const response = await POST(new Request('https://media-vault.app/api/metadata-language', {
      method: 'POST', body: JSON.stringify({ metadataLanguage }),
    }))
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ success: true, metadataLanguage })
    expect(mocks.set).toHaveBeenCalledExactlyOnceWith('media-vault-metadata-language', metadataLanguage, expect.objectContaining({ path: '/', sameSite: 'lax' }))
  })

  it.each([{}, { metadataLanguage: 'ja' }, { metadataLanguage: {} }])('rejects invalid metadata preference payloads: %j', async body => {
    const response = await POST(new Request('https://media-vault.app/api/metadata-language', {
      method: 'POST', body: JSON.stringify(body),
    }))
    expect(response.status).toBe(400)
    expect(mocks.set).not.toHaveBeenCalled()
  })
})
