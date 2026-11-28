import { describe, expect, it } from 'vitest'
import { extractWikidataFacts, isWikidataQid, wikidataAnimeFormat, wikidataLanguages } from '../lib/wikidata-facts'

const item = (qid: string, rank = 'normal') => ({
  rank,
  mainsnak: { snaktype: 'value', datavalue: { type: 'wikibase-entityid', value: { id: qid } } },
})
const time = (date: string, precision = 11) => ({
  rank: 'normal', mainsnak: { snaktype: 'value', datavalue: { type: 'time', value: { time: `+${date}T00:00:00Z`, precision } } },
})
const base = (claims: Record<string, unknown> = {}) => ({
  id: 'Q123', lastrevid: 42,
  labels: { en: { language: 'en', value: 'Title' }, ru: { language: 'ru', value: 'Название' }, ja: { language: 'ja', value: '題名' }, ko: { language: 'ko', value: '제목' }, zh: { language: 'zh', value: '标题' } },
  aliases: { en: [{ language:'en',value: 'Alt' }], ru: [{ language:'ru',value: 'Другой' }] }, claims,
})

describe('Wikidata facts', () => {
  it('classifies an explicitly typed literary work without conflating physical editions or adaptations', () => {
    const work = extractWikidataFacts(base({P31:[item('Q7725634')]}), 'ru')
    expect(work).toMatchObject({ mediaType:'Book', workKind:'work', classification:['P31:Q7725634'] })
    // A bare edition/version can refer to other media; do not guess its category.
    expect(extractWikidataFacts(base({P31:[item('Q3331189')],P629:[item('Q1234')]}),'en')).toBeNull()
    expect(extractWikidataFacts(base({P31:[item('Q7725634'),item('Q11424')]}),'en')).toBeNull()
    expect(extractWikidataFacts(base({P31:[item('Q7725634','deprecated')]}),'en')).toBeNull()
    expect(extractWikidataFacts({...base(),labels:{en:{language:'en',value:'The Hobbit'}}},'en')).toBeNull()
  })
  it('rejects composite franchises, empty labels and mismatched language tags',()=>{
    expect(extractWikidataFacts(base({P31:[item('Q196600'),item('Q21198342')]}),'en')).toBeNull()
    expect(extractWikidataFacts({...base({P31:[item('Q11424')]}),labels:{en:{language:'ru',value:'Poison'}}},'en')).toBeNull()
    expect(extractWikidataFacts({...base({P31:[item('Q11424')]}),labels:{}},'en')).toBeNull()
  })
  it('uses explicit anime genre only with a structured film or television context',()=>{
    expect(extractWikidataFacts(base({P31:[item('Q11424')],P136:[item('Q1107')]}),'en')?.mediaType).toBe('Anime')
    expect(extractWikidataFacts(base({P136:[item('Q1107')]}),'en')).toBeNull()
    expect(extractWikidataFacts(base({P31:[item('Q3464665'),item('Q5398426')]}),'en')?.workKind).toBe('season')
  })
  it.each([
    ['Q20650540', 'work', 'film'],
    ['Q63952888', 'work', 'series'],
    ['Q100269041', 'season', 'season'],
    ['Q220898', 'work', undefined],
  ])('recognizes exact Anime format class %s', (qid, expectedKind, expectedFormat) => {
    const result = extractWikidataFacts(base({ P31: [item(qid)] }), 'en')
    expect(result).toMatchObject({ mediaType: 'Anime', workKind: expectedKind })
    expect(wikidataAnimeFormat(result!)).toBe(expectedFormat)
  })

  it('does not guess an Anime format with conflicting film and series claims', () => {
    const result = extractWikidataFacts(base({ P31: [item('Q20650540'), item('Q63952888')] }), 'en')
    expect(wikidataAnimeFormat(result!)).toBeUndefined()
  })

  it('accepts only canonical QIDs', () => {
    for (const value of ['Q1', 'Q123', `Q${'9'.repeat(15)}`]) expect(isWikidataQid(value)).toBe(true)
    for (const value of ['q1', 'Q0', 'Q01', `Q${'9'.repeat(16)}`, 1, null]) expect(isWikidataQid(value)).toBe(false)
  })

  it('extracts trusted names, classifications, release year and bounded links', () => {
    const result = extractWikidataFacts(base({
      P31: [item('Q63952888')], P577: [time('2020-01-01')],
      P179: [item('Q222'), item('Q222')], P144: [item('Q333')], P629: [item('Q444')],
    }), 'ru')
    expect(result).toMatchObject({ qid: 'Q123', revision: 42, title: 'Название', mediaType: 'Anime', year: '2020', workKind: 'adaptation' })
    expect(result?.relationships).toEqual([{ property: 'P144', qid: 'Q333' }, { property: 'P179', qid: 'Q222' }, { property: 'P629', qid: 'Q444' }])
    expect(result?.classification).toEqual(['P31:Q63952888'])
    expect(result).not.toHaveProperty('description')
    expect(result).not.toHaveProperty('images')
    expect(result).not.toHaveProperty('sitelinks')
    expect(result).not.toHaveProperty('externalId')
  })

  it('supports all five requested title languages', () => {
    const entity = base({ P31: [item('Q21198342')] })
    for (const language of wikidataLanguages) expect(extractWikidataFacts(entity, language)?.title).toBeTruthy()
  })

  it('rejects invalid identity/revision and unclassified or ambiguous entities', () => {
    expect(extractWikidataFacts({ ...base({ P31: [item('Q11424')] }), id: 'Q0' }, 'en')).toBeNull()
    expect(extractWikidataFacts({ ...base({ P31: [item('Q11424')] }), lastrevid: 0 }, 'en')).toBeNull()
    expect(extractWikidataFacts({ ...base({ P31: [item('Q11424')] }), lastrevid: Number.MAX_SAFE_INTEGER + 1 }, 'en')).toBeNull()
    expect(extractWikidataFacts(base(), 'en')).toBeNull()
    expect(extractWikidataFacts(base({ P31: [item('Q11424'), item('Q5398426')] }), 'en')).toBeNull()
    expect(extractWikidataFacts(base({ P31: [item('Q196600')] }), 'en')).toBeNull()
  })

  it('does not infer a type from language, script, country-like data or label', () => {
    expect(extractWikidataFacts({ ...base(), labels: { ja: { value: 'アニメ' } }, claims: { P17: [item('Q17')] } }, 'ja')).toBeNull()
  })

  it('ignores deprecated, non-value and malformed classification snaks', () => {
    const result = extractWikidataFacts(base({ P31: [item('Q11424', 'deprecated'), { rank: 'normal', mainsnak: { snaktype: 'somevalue' } }, { rank: 'normal', mainsnak: { snaktype: 'value', datavalue: { type: 'string', value: 'Q11424' } } }] }), 'en')
    expect(result).toBeNull()
  })

  it('recognizes season, book edition, and adaptation work kinds', () => {
    expect(extractWikidataFacts(base({ P31: [item('Q3464665')], P136: [item('Q1107')] }), 'en')?.workKind).toBe('season')
    expect(extractWikidataFacts(base({ P31: [item('Q571'), item('Q3331189')], P629: [item('Q222')] }), 'en')?.workKind).toBe('edition')
    expect(extractWikidataFacts(base({ P31: [item('Q571')], P629: [item('Q222')] }), 'en')?.workKind).toBe('work')
  })
})
