import { describe, expect, it } from 'vitest'
import { isMalImportCandidate } from '../lib/mal-import-validation'

const valid = { title: ' Fixture ', type: 'anime', external_source: 'myanimelist' }

describe('MAL candidate runtime shape', () => {
  it.each([null, undefined, [], [valid], 'text', 42, false])('rejects non-candidate %j', value => {
    expect(isMalImportCandidate(value)).toBe(false)
  })

  it.each([
    { title: '' }, { title: '  ' }, { title: 3 }, { type: 'movie' },
    { external_source: 'anilist' }, { status: 42 }, { status: {} },
    { notes: [] }, { external_id: 20 }, { external_url: {} },
    { rating: {} }, { progress: [] }, { progress: '3' }, { rating: true },
    { rating: NaN }, { progress: Infinity }, { progress: Symbol('invalid') },
  ])('rejects malformed fields %j', fields => {
    expect(isMalImportCandidate({ ...valid, ...fields })).toBe(false)
  })

  it.each(['anime', 'manga'])('accepts %s, optional fields and exact notes/URLs', type => {
    expect(isMalImportCandidate({ ...valid, type })).toBe(true)
    expect(isMalImportCandidate({ ...valid, type, status: undefined, notes: null, rating: null, progress: null, external_id: null, external_url: null })).toBe(true)
    expect(isMalImportCandidate({ ...valid, type, status: 'On_Hold', rating: 8, progress: 12, notes: '  **Notes**\n', external_id: '20', external_url: `https://myanimelist.net/${type}/20` })).toBe(true)
  })
})
