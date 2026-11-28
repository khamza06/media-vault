import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
const mocks = vi.hoisted(() => ({ lookup: vi.fn(), get: vi.fn() }))
vi.mock('node:dns/promises', () => ({ lookup: mocks.lookup }))
vi.mock('node:http', () => ({ get: mocks.get }))
vi.mock('node:https', () => ({ get: mocks.get }))
import { fetchPublicPage, isPublicAddress, validatePageUrl } from '../lib/safe-page-fetch'

type ResponseFixture = { status?: number; headers?: Record<string, string>; body?: string }
let responses: ResponseFixture[]
beforeEach(() => {
  mocks.lookup.mockResolvedValue([{ address: '93.184.215.14', family: 4 }])
  responses = [{ status: 404 }, { body: '<title>Fixture</title>', headers: { 'content-type': 'text/html; charset=utf-8' } }]
  mocks.get.mockImplementation((...args) => {
    const fixture = responses.shift() ?? { status: 500 }
    const req = new EventEmitter() as EventEmitter & { setTimeout: () => void; destroy: () => void }
    req.setTimeout = vi.fn(); req.destroy = vi.fn()
    queueMicrotask(() => {
      const res = new PassThrough() as PassThrough & { statusCode: number; headers: Record<string, string> }
      res.statusCode = fixture.status ?? 200; res.headers = fixture.headers ?? {}
      args[2](res)
      if (!res.destroyed) res.end(fixture.body ?? '')
    })
    return req
  })
})
afterEach(() => vi.clearAllMocks())

describe('untrusted URL fetch boundary', () => {
  it.each(['file:///etc/passwd', 'http://localhost', 'http://127.0.0.1', 'http://2130706433', 'http://0x7f000001', 'http://[::1]', 'http://[::ffff:127.0.0.1]', 'https://host.local/a', 'https://host.internal/a', 'https://user:password@example.org/', 'https://example.org:444/a', 'https://example.org/?access_token=secret'])('rejects unsafe URL %s before DNS or network', async url => {
    expect(() => validatePageUrl(url)).toThrow('unsafe-url')
    expect(mocks.lookup).not.toHaveBeenCalled()
    expect(mocks.get).not.toHaveBeenCalled()
  })
  it.each(['10.0.0.1', '172.16.1.1', '192.168.1.1', '100.64.0.1', '169.254.169.254', '0.0.0.0', '224.0.0.1', '::1', 'fc00::1', 'fe80::1', '::ffff:10.0.0.1', '2001:db8::1'])('rejects non-public DNS address %s', address => expect(isPublicAddress(address)).toBe(false))
  it.each(['https://example.org/title', 'https://anilist.co/anime/1', 'https://openlibrary.org/books/OL1M', 'https://api.themoviedb.org/3/movie/1'])('denies page identification for %s before DNS, robots or HTTP', async url => {
    await expect(fetchPublicPage(url)).rejects.toMatchObject({ code: 'provider-policy-disabled' })
    expect(mocks.lookup).not.toHaveBeenCalled()
    expect(mocks.get).not.toHaveBeenCalled()
  })
})
