import { describe, expect, it } from 'vitest'
import { getSafeInternalPath } from '../lib/navigation'
import { getSafeAuthNextPath } from '../lib/auth/redirects'

describe('RC42-05 shared return navigation', () => {
  it.each(['//evil.invalid', '/\\evil.invalid', '/%5cevil.invalid', '/%2fevil.invalid', '/%252fevil.invalid', '/%255cevil.invalid', '/%0d%0aLocation:evil', '/\tevil', '/\u0000evil', 'https://evil.invalid', 'javascript:alert(1)', '/%zz', '/a/..//evil.invalid', '/%2e%2e//evil.invalid', '/safe/..%2f%2fevil.invalid', ['/items'], undefined])('rejects unsafe return path %j', value => {
    expect(getSafeInternalPath(value)).toBeNull()
    if (typeof value === 'string') expect(getSafeAuthNextPath(value)).toBe('/')
  })
  it.each(['/', '/items/fixture', '/?type=Anime&query=%D0%90%D1%82%D0%B0%D0%BA%D0%B0', '/lists/fixture#items', '/items/fixture?returnTo=%2F%3Ftype%3DBook'])('preserves internal and Unicode navigation %s', value => {
    expect(getSafeInternalPath(value)).toBe(value)
    expect(getSafeAuthNextPath(value)).toBe(value)
  })
})

it('preserves a valid encoded percent and query data', () => {
  expect(getSafeInternalPath('/?q=100%25&note=a%0Ab')).toBe('/?q=100%25&note=a%0Ab')
})
