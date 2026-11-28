import type { MediaType } from './media'

export const wikidataLanguages = ['ru', 'en', 'ja', 'ko', 'zh'] as const
export type WikidataLanguage = (typeof wikidataLanguages)[number]

// Search-language hint only. Never use script to classify a media category.
export function wikidataQueryLanguage(title: string, fallback: WikidataLanguage, catalogType?: string): WikidataLanguage {
  if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(title)) return 'ja'
  if (/\p{Script=Hangul}/u.test(title)) return 'ko'
  if (/\p{Script=Cyrillic}/u.test(title)) return 'ru'
  if (/\p{Script=Han}/u.test(title)) return catalogType === 'anime' || catalogType === 'manga' ? 'ja' : 'zh'
  return fallback
}

export type WikidataFacts = {
  qid: string
  revision: number
  labels: Partial<Record<WikidataLanguage, string>>
  aliases: Partial<Record<WikidataLanguage, string[]>>
  title: string
  alternativeTitles: string[]
  mediaType: MediaType
  workKind: 'work' | 'adaptation' | 'season' | 'edition'
  year: string | null
  relationships: Array<{ property: 'P144' | 'P179' | 'P629'; qid: string }>
  classification: string[]
}

const languageSet = new Set<string>(wikidataLanguages)
const qidPattern = /^Q[1-9]\d{0,14}$/

export function isWikidataQid(value: unknown): value is string {
  return typeof value === 'string' && qidPattern.test(value)
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function cleanString(value: unknown, maxLength = 300): string | null {
  if (typeof value !== 'string' || /[\u0000-\u001f\u007f-\u009f]/.test(value)) return null
  const trimmed = value.trim()
  return trimmed && trimmed.length <= maxLength ? trimmed : null
}

function languageValues(value: unknown, aliases: boolean) {
  const output: Partial<Record<WikidataLanguage, string | string[]>> = {}
  const source = record(value)
  if (!source) return output
  for (const [language, raw] of Object.entries(source)) {
    if (!languageSet.has(language)) continue
    const lang = language as WikidataLanguage
    if (aliases) {
      if (!Array.isArray(raw)) continue
      const values = raw.slice(0, 8).map((entry) => record(entry)?.language === language ? cleanString(record(entry)?.value) : null).filter((entry): entry is string => entry !== null)
      if (values.length) output[lang] = values
    } else {
      const label = record(raw)?.language === language ? cleanString(record(raw)?.value) : null
      if (label) output[lang] = label
    }
  }
  return output
}

function entityQid(statement: unknown): string | null {
  const stmt = record(statement)
  if (!stmt || (stmt.rank !== 'normal' && stmt.rank !== 'preferred')) return null
  const snak = record(stmt.mainsnak)
  if (!snak || snak.snaktype !== 'value') return null
  const data = record(snak.datavalue)
  if (!data || data.type !== 'wikibase-entityid') return null
  const id = record(data.value)?.id
  return isWikidataQid(id) ? id : null
}

function statementQids(statements: unknown, property: string): string[] {
  const entries = record(statements)?.[property]
  if (!Array.isArray(entries)) return []
  return [...new Set(entries.map(entityQid).filter((qid): qid is string => qid !== null))]
}

function yearValues(statements: unknown): Set<string> {
  const output = new Set<string>()
  const entries = record(statements)?.P577
  if (!Array.isArray(entries)) return output
  for (const entry of entries) {
    const stmt = record(entry)
    if (!stmt || (stmt.rank !== 'normal' && stmt.rank !== 'preferred')) continue
    const snak = record(stmt.mainsnak)
    const data = record(snak?.datavalue)
    const value = record(data?.value)
    if (snak?.snaktype !== 'value' || data?.type !== 'time' || typeof value?.time !== 'string' || typeof value.precision !== 'number' || value.precision < 9) continue
    const match = /^\+?(\d{4})-\d{2}-\d{2}T/.exec(value.time)
    if (match && Number(match[1])>0) output.add(match[1])
  }
  return output
}

const types: Record<string, MediaType> = {
  Q63952888: 'Anime', Q20650540: 'Anime', Q220898: 'Anime', Q1047299: 'Anime',
  Q21198342: 'Manga', Q21202185: 'Manga', Q562214: 'Manhwa', Q74262765: 'Manhwa',
  Q754669: 'Manhua', Q137637896: 'Manhua', Q11424: 'Movie', Q5398426: 'TV Series',
  // Wikidata commonly models novels at work level as "literary work" (Q7725634),
  // rather than the physical book/edition. Keep the work QID; never replace it
  // with a same-title edition or infer this category from a label or language.
  Q571: 'Book', Q8261: 'Book', Q747381: 'Book', Q7725634: 'Book',
}
const seasonType = 'Q3464665'
const animeSeasonType = 'Q100269041'
const animeFilmTypes = ['Q20650540', 'Q11424']
const animeSeriesTypes = ['Q63952888', 'Q5398426']
const editionType = 'Q3331189'
const animeGenre = 'Q1107'

export function extractWikidataFacts(entity: unknown, language: WikidataLanguage): WikidataFacts | null {
  if (!languageSet.has(language)) return null
  const root = record(entity)
  if (!root) return null
  const id = root?.id
  const revision = root?.lastrevid
  if (!isWikidataQid(id) || !Number.isSafeInteger(revision) || (revision as number) <= 0) return null
  const labels = languageValues(root.labels, false) as Partial<Record<WikidataLanguage, string>>
  const aliasValues = languageValues(root.aliases, true) as Partial<Record<WikidataLanguage, string[]>>
  const alternativeTitles: string[] = []
  const seenTitles = new Set<string>()
  for (const lang of wikidataLanguages) {
    const label = labels[lang]
    if (label && !seenTitles.has(label)) { alternativeTitles.push(label); seenTitles.add(label) }
    for (const alias of aliasValues[lang] ?? []) {
      if (!seenTitles.has(alias) && alternativeTitles.length < 16) { alternativeTitles.push(alias); seenTitles.add(alias) }
    }
  }
  const title = labels[language] ?? labels.en ?? labels.ru ?? labels.ja ?? labels.ko ?? labels.zh ?? ''
  if (!title) return null
  if (title && !seenTitles.has(title)) alternativeTitles.unshift(title)
  const statements = record(root.claims)
  const instances = statementQids(statements, 'P31')
  if (instances.includes('Q196600')) return null // Composite franchises are not one work.
  const genres = statementQids(statements, 'P136')
  const isAnime = instances.includes(animeSeasonType) || instances.includes('Q63952888') || instances.includes('Q20650540') || instances.includes('Q220898') || instances.includes('Q1047299') ||
    (genres.includes(animeGenre) && instances.some(qid => ['Q11424','Q5398426',seasonType].includes(qid)))
  const explicit = [...new Set([...instances.filter((qid) => types[qid]).map((qid) => types[qid]), ...(isAnime ? ['Anime' as MediaType] : [])])]
  const candidates = isAnime ? explicit.filter((type) => type !== 'Movie' && type !== 'TV Series') : explicit
  if (candidates.length > 1) return null
  let mediaType = candidates[0]
  if (!mediaType && genres.includes(animeGenre) && (isAnime || instances.includes(seasonType))) mediaType = 'Anime'
  if (!mediaType) return null
  const isSeason = instances.includes(seasonType) || instances.includes(animeSeasonType)
  const isEdition = instances.includes(editionType) && mediaType === 'Book'
  if (isSeason && !['Anime','TV Series'].includes(mediaType)) return null
  if (instances.includes(editionType) && mediaType !== 'Book') return null
  const relationships: WikidataFacts['relationships'] = []
  for (const property of ['P144', 'P179', 'P629'] as const) {
    for (const qid of statementQids(statements, property)) {
      if (qid !== id && relationships.length < 8) relationships.push({ property, qid })
    }
  }
  const years = yearValues(statements)
  const usedTypes = instances.filter((qid) => Boolean(types[qid]) || qid === seasonType || qid === animeSeasonType || qid === editionType)
  const usedGenres = genres.filter((qid) => qid === animeGenre && mediaType === 'Anime')
  const workKind = isEdition ? 'edition' : isSeason ? 'season' : statementQids(statements, 'P144').length ? 'adaptation' : 'work'
  return {
    qid: id,
    revision: revision as number,
    labels,
    aliases: aliasValues,
    title,
    alternativeTitles: alternativeTitles.slice(0, 16),
    mediaType,
    workKind,
    year: years.size === 1 ? [...years][0] : null,
    relationships,
    classification: [...usedTypes.map((qid) => `P31:${qid}`), ...usedGenres.map((qid) => `P136:${qid}`)],
  }
}

export function wikidataAnimeFormat(facts: WikidataFacts): 'film' | 'series' | 'season' | undefined {
  if (facts.mediaType !== 'Anime') return undefined
  if (facts.workKind === 'season') return 'season'
  const film = animeFilmTypes.some(qid => facts.classification.includes('P31:' + qid))
  const series = animeSeriesTypes.some(qid => facts.classification.includes('P31:' + qid))
  return film === series ? undefined : film ? 'film' : 'series'
}
