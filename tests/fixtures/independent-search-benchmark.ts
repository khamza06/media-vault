import { extractWikidataFacts, type WikidataLanguage } from '../../lib/wikidata-facts'
import { normalizeCatalogTitle, rankCatalogCandidates } from '../../lib/catalog-title-quality'
import type { CatalogSearchCandidate } from '../../lib/catalog-types'

type MediaType = 'Anime' | 'Manga' | 'Manhwa' | 'Manhua' | 'Movie' | 'TV Series' | 'Book'
type Fixture = { id: string; title: string; type: MediaType; query: string; language: WikidataLanguage; aliases?: string[]; workKind?: 'work' | 'edition' | 'season'; classify?: boolean }
type BenchmarkCandidate = CatalogSearchCandidate & { type: MediaType; workKind: string }
type Case = { id: string; category: MediaType | 'unknown' | 'negative'; language: WikidataLanguage; query: string; relevant: string[]; candidates: BenchmarkCandidate[]; kind: 'ranked' | 'unknown' | 'negative' }

const fixtures: Fixture[] = [
  { id: 'anime-1', type: 'Anime', title: '千と千尋の神隠し', aliases: ['Spirited Away', 'Sen to Chihiro no Kamikakushi'], query: 'Spirited Away', language: 'en' },
  { id: 'manga-1', type: 'Manga', title: '進撃の巨人', aliases: ['Attack on Titan'], query: 'Attack on Titan', language: 'en' },
  { id: 'manhwa-1', type: 'Manhwa', title: '나 혼자만 레벨업', aliases: ['Solo Leveling'], query: '나 혼자만 레벨업', language: 'ko' },
  { id: 'manhua-1', type: 'Manhua', title: '一人之下', aliases: ['The Outcast'], query: '一人之下', language: 'zh' },
  { id: 'movie-1', type: 'Movie', title: 'Матрица', aliases: ['The Matrix'], query: 'Матрица', language: 'ru' },
  { id: 'tv-1', type: 'TV Series', title: 'Breaking Bad', aliases: ['Во все тяжкие'], query: 'Breaking Bad', language: 'en' },
  { id: 'book-1', type: 'Book', title: 'Le Petit Prince', aliases: ['The Little Prince'], query: 'Маленький принц', language: 'ru' },
  { id: 'book-edition', type: 'Book', title: 'The Hobbit (Illustrated Edition)', aliases: ['The Hobbit'], query: 'The Hobbit', language: 'en', workKind: 'edition' },
  { id: 'anime-season', type: 'Anime', title: 'Attack on Titan: Season 2', aliases: ['進撃の巨人 Season 2'], query: 'Attack on Titan season 2', language: 'en', workKind: 'season' },
  { id: 'anime-other', type: 'Anime', title: 'Attack on Titan', aliases: ['進撃の巨人'], query: '進撃の巨人', language: 'ja' },
  { id: 'anime-unknown', type: 'Anime', title: 'Unclassified Animation', query: 'Unclassified Animation', language: 'en', classify: false },
]

function statement(qid: string) { return { rank: 'normal', mainsnak: { snaktype: 'value', datavalue: { type: 'wikibase-entityid', value: { id: qid } } } } }
const typeQid: Record<MediaType, string> = { Anime: 'Q63952888', Manga: 'Q21198342', Manhwa: 'Q562214', Manhua: 'Q754669', Movie: 'Q11424', 'TV Series': 'Q5398426', Book: 'Q571' }

function entity(fixture: Fixture) {
  if (fixture.classify === false) return { id: 'Q990001', lastrevid: 1, labels: { en: { language: 'en', value: fixture.title } }, claims: {} }
  const lang = fixture.language
  return {
    id: `Q${100001 + fixtures.indexOf(fixture)}`, lastrevid: 1,
    labels: { [lang]: { language: lang, value: fixture.title } },
    aliases: { [lang]: (fixture.aliases ?? []).map(value => ({ language: lang, value })) },
    claims: { P31: fixture.workKind === 'edition' ? [statement('Q571'), statement('Q3331189')] : [statement(fixture.workKind === 'season' ? 'Q3464665' : typeQid[fixture.type])],
      ...(fixture.workKind === 'edition' ? { P629: [statement('Q100001')] } : {}),
      ...(fixture.workKind === 'season' ? { P179: [statement('Q100002')], P136: [statement('Q1107')] } : {}) },
  }
}

function candidate(fixture: Fixture): BenchmarkCandidate | null {
  const facts = extractWikidataFacts(entity(fixture), fixture.language)
  if (!facts) return null
  return {
    id: fixture.id, provider: 'Wikidata', title: facts.title, type: facts.mediaType,
    alternativeTitles: facts.alternativeTitles, workKind: facts.workKind, description: '', genres: '', imageUrl: '',
    score: 1, status: 'Planning', subtitle: null, totalProgress: '', year: facts.year,
  }
}

const pool = fixtures.map(candidate).filter((value): value is BenchmarkCandidate => value !== null)
const cases: Case[] = fixtures.filter(row => row.classify !== false).map((fixture) => {
  const wanted = pool.find(row => row.id === fixture.id)!
  // Other same-category items deliberately create plausible ambiguity for title-family queries.
  const confusers = fixture.id === 'anime-season' || fixture.id === 'anime-other'
    ? pool.filter(row => row.id.startsWith('anime-') && row.id !== 'anime-unknown')
    : pool.filter(row => row.type === fixture.type && row.id !== fixture.id)
  return { id: fixture.id, category: fixture.type, language: fixture.language, query: fixture.query, relevant: [fixture.id], candidates: [wanted, ...confusers], kind: 'ranked' }
})
const unknownCase: Case = { id: 'unknown-classification', category: 'unknown', language: 'en', query: 'Unclassified Animation', relevant: [], candidates: [], kind: 'unknown' }
const negativeCase: Case = { id: 'no-match', category: 'negative', language: 'ja', query: '不存在の架空作品', relevant: [], candidates: [], kind: 'negative' }
cases.push(unknownCase, negativeCase)

export type BenchmarkMetrics = {
  queryCases: number; rankedCases: number; unknownCases: number; negativeCases: number
  categories: Record<string, number>; languages: Record<string, number>
  recallAt8: number; recallAt1: number; mrr: number; top1Accuracy: number
  normalizationExact: number; normalizationCases: number; classificationAccepted: number; classificationRejected: number
}

export function runIndependentSearchBenchmark(): { metrics: BenchmarkMetrics; rows: Array<{ id: string; category: string; language: string; top: string | null; reciprocalRank: number; hitAt8: boolean }> } {
  let reciprocalRank = 0, hitAt8 = 0, hitAt1 = 0
  const ranked = cases.filter(row => row.kind === 'ranked')
  const rows = cases.map(row => {
    const result = rankCatalogCandidates(row.candidates, row.query)
    const rank = result.findIndex(item => row.relevant.includes(item.id))
    const hit = rank >= 0
    if (row.kind === 'ranked') { if (hit) { hitAt8++; reciprocalRank += 1 / (rank + 1); if (rank === 0) hitAt1++ } }
    return { id: row.id, category: row.category, language: row.language, top: result[0]?.id ?? null, reciprocalRank: hit ? 1 / (rank + 1) : 0, hitAt8: hit }
  })
  const counts = (values: string[]) => Object.fromEntries([...new Set(values)].sort().map(value => [value, values.filter(item => item === value).length]))
  const normalizationInputs = [[' ＴＨＥ—ＭＡＴＲＩＸ! ', 'the matrix'], ['Ёжик, в тумане', 'ежик в тумане'], ['Attack-on-Titan', 'attack on titan']]
  const metrics: BenchmarkMetrics = {
    queryCases: cases.length, rankedCases: ranked.length, unknownCases: cases.filter(row => row.kind === 'unknown').length, negativeCases: cases.filter(row => row.kind === 'negative').length,
    categories: counts(ranked.map(row => row.category)), languages: counts(cases.map(row => row.language)),
    recallAt8: hitAt8 / ranked.length, recallAt1: hitAt1 / ranked.length, mrr: reciprocalRank / ranked.length, top1Accuracy: hitAt1 / ranked.length,
    normalizationExact: normalizationInputs.filter(([input, expected]) => normalizeCatalogTitle(input) === expected).length,
    normalizationCases: normalizationInputs.length,
    classificationAccepted: pool.length, classificationRejected: fixtures.length - pool.length,
  }
  return { metrics, rows }
}

export const independentSearchBenchmarkLimits = {
  prefilterCandidateCap: 8,
  aliases: 'Curated synthetic aliases only; entity labels and aliases are not exhaustive.',
  matching: 'Exact normalized title/alias and prefixes only; no fuzzy or transliteration matching.',
  interpretation: 'Offline fixture metrics measure helper behavior on known candidate pools, not Wikidata retrieval completeness or local SQL search quality.',
}
