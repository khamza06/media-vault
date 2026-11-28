import { describe, expect, it } from 'vitest'
import type { CatalogSearchCandidate } from '../lib/catalog-types'
import { normalizeCatalogTitle, rankCatalogCandidates } from '../lib/catalog-title-quality'

function candidate(id: string, title: string, alternativeTitles: string[] = []): CatalogSearchCandidate {
  return {
    id,
    title,
    alternativeTitles,
    description: '',
    genres: '',
    imageUrl: '',
    provider: 'Local',
    score: 0,
    status: '',
    subtitle: null,
    totalProgress: '',
    type: '',
    year: null,
  }
}

describe('catalog title quality', () => {
  it('normalizes compatibility forms, case, whitespace, punctuation and Russian ё', () => {
    expect(normalizeCatalogTitle('  ＡＢＣ—Ёж!  ')).toBe('abc еж')
    expect(normalizeCatalogTitle('題名　（劇場版）')).toBe('題名 劇場版')
    expect(normalizeCatalogTitle('제목・시리즈')).toBe('제목 시리즈')
  })

  it('ranks exact titles before aliases and prefixes, preserving source order on ties', () => {
    const aliasExact = candidate('alias', 'Different', ['The Title'])
    const prefixAlias = candidate('prefix-alias', 'Other', ['The Title: Part Two'])
    const prefixTitle = candidate('prefix-title', 'The Title Extended')
    const exactSecond = candidate('exact-second', 'The Title')
    const exactFirst = candidate('exact-first', 'The Title')
    const unmatched = candidate('unmatched', 'Completely unrelated')

    expect(rankCatalogCandidates(
      [aliasExact, prefixAlias, prefixTitle, exactSecond, exactFirst, unmatched],
      'the title',
    ).map(({ id }) => id).slice(0, 5)).toEqual([
      'exact-second', 'exact-first', 'alias', 'prefix-title', 'prefix-alias',
    ])
  })

  it('matches normalized multilingual aliases without collapsing distinct candidates', () => {
    const first = candidate('ru', 'Ёж', ['Старое название'])
    const second = candidate('ja', '別作品', ['題名'])
    const third = candidate('ko', '다른 작품', ['제목'])
    const fourth = candidate('zh', '另一作品', ['标题'])
    expect(rankCatalogCandidates([first, second, third, fourth], '标题').map(({ id }) => id)).toEqual(['zh', 'ru', 'ja', 'ko'])
    expect(rankCatalogCandidates([first], 'ЕЖ')).toEqual([first])
  })

  it('keeps source order for empty or wholly unmatched queries', () => {
    const values = [candidate('1', 'Alpha'), candidate('2', 'Beta')]
    expect(rankCatalogCandidates(values, '   ')).toEqual(values)
    expect(rankCatalogCandidates(values, 'missing')).toEqual(values)
  })
})
