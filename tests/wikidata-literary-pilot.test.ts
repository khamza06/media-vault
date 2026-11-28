import {readFileSync} from 'node:fs'
import {describe,expect,it} from 'vitest'
import {extractWikidataFacts} from '../lib/wikidata-facts'
const fixture=JSON.parse(readFileSync('docs/pilot-remediation/literary-work-fixture.json','utf8'))
describe('captured pilot literary-work regression (offline; not live coverage)',()=>{
  it.each(['en','ru'] as const)('retains independent work IDs and literal classification in %s',language=>{
    const facts=fixture.entities.map((entity:unknown)=>extractWikidataFacts(entity,language))
    expect(facts).toHaveLength(2)
    expect(facts.map((f:ReturnType<typeof extractWikidataFacts>)=>f?.qid)).toEqual(['Q2008211','Q74287'])
    for(const f of facts)expect(f).toMatchObject({mediaType:'Book',workKind:'work',classification:['P31:Q7725634']})
  })
})
