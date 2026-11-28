import { describe, expect, it } from 'vitest'
import { independentSearchBenchmarkLimits, runIndependentSearchBenchmark } from './fixtures/independent-search-benchmark'

describe('independent search synthetic benchmark', () => {
  const benchmark = runIndependentSearchBenchmark()

  it('reports reproducible coverage and ranking metrics for synthetic known pools', () => {
    console.info('Independent search benchmark', JSON.stringify(benchmark.metrics))
    expect(benchmark.metrics).toMatchObject({
      queryCases: 12,
      rankedCases: 10,
      unknownCases: 1,
      negativeCases: 1,
      categories: { Anime: 3, Book: 2, Manhua: 1, Manhwa: 1, Manga: 1, Movie: 1, 'TV Series': 1 },
      languages: { en: 6, ja: 2, ko: 1, ru: 2, zh: 1 },
      recallAt8: 1,
      recallAt1: 1,
      mrr: 1,
      top1Accuracy: 1,
      normalizationExact: 3,
      normalizationCases: 3,
      classificationAccepted: 10,
      classificationRejected: 1,
    })
  })

  it('keeps season and edition identities distinct while matching aliases', () => {
    const season = benchmark.rows.find(row => row.id === 'anime-season')
    const edition = benchmark.rows.find(row => row.id === 'book-edition')
    expect(season?.top).toBe('anime-season')
    expect(edition?.top).toBe('book-edition')
  })

  it('reports unknown classification and negative query cases without counting them as ranking hits', () => {
    expect(benchmark.rows.find(row => row.id === 'unknown-classification')).toMatchObject({ top: null, hitAt8: false })
    expect(benchmark.rows.find(row => row.id === 'no-match')).toMatchObject({ top: null, hitAt8: false })
  })

  it('documents the source and matching limits', () => {
    expect(independentSearchBenchmarkLimits).toMatchObject({
      prefilterCandidateCap: 8,
      matching: expect.stringContaining('no fuzzy'),
      interpretation: expect.stringContaining('not Wikidata retrieval completeness'),
    })
  })
})
