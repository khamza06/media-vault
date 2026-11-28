import { describe, expect, it } from 'vitest'
import { getListCoverPreviews } from '../lib/list-cover-previews'

describe('private list cover previews', () => {
  it('suppresses unknown-rights covers without mutating stored memberships', () => {
    const rows = Array.from({ length: 7 }, (_, index) => ({ list_id: 'list', items: { image_url: `https://example.com/${index}.png`, user_id: 'owner' } }))
    const before = structuredClone(rows)
    expect(getListCoverPreviews([rows[0], ...rows], 'owner').get('list')).toBeUndefined()
    expect(rows).toEqual(before)
  })
  it('suppresses legacy images even when their URLs otherwise pass validation', () => {
    const result = getListCoverPreviews([
      { list_id: 'list', items: { image_url: 'https://example.com/private.png', user_id: 'someone-else' } },
      { list_id: 'list', items: null },
      { list_id: 'list', items: { image_url: 'javascript:bad', user_id: 'owner' } },
      { list_id: 'list', items: [{ image_url: '/cover.png', user_id: 'owner' }] },
    ], 'owner')
    expect(result.get('list')).toBeUndefined()
  })
})
