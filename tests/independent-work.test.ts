import { describe, expect, it } from 'vitest'
import { independentWorkKey, parseIndependentWork } from '../lib/independent-work'
import { getOwnedCatalogItem } from '../lib/catalog-view'
import { createBackupPayload, recordToVaultExportItem } from '../lib/backup'
import { mapBackupItemIds } from '../lib/backup-collections'
import type { CatalogSearchCandidate } from '../lib/catalog-types'
const id='44000000-0000-4000-8000-000000000107'
const identity=parseIndependentWork(`local:${id}`,'Book')!
const item={id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',title:'Renamed private title',type:'Book',status:'Reading',notes:'PRIVATE',work_identity:identity}
const candidate:CatalogSearchCandidate={id:`local:${id}`,provider:'Local',title:'Original title',type:'Book',status:'Reading',description:'',genres:'',imageUrl:'',subtitle:'edition',score:1,totalProgress:'',year:null}
describe('independent identity boundaries',()=>{
  it('validates namespaced IDs and exact media types',()=>{
    expect(parseIndependentWork('wikidata:Q0','Anime')).toBeNull()
    expect(parseIndependentWork('local:not-a-uuid','Book')).toBeNull()
    expect(parseIndependentWork('wikidata:Q1:extra','Anime')).toBeNull()
    expect(parseIndependentWork('wikidata:Q1','Unknown')).toBeNull()
    expect(independentWorkKey(identity)).toBe(`local:${id}:Book`)
  })
  it('recognizes renamed linked work, not unlinked same-title records or other editions/types',()=>{
    const owned={id:item.id,title:item.title,type:'Book',externalSource:null,externalId:null,workIdentity:identity}
    expect(getOwnedCatalogItem(candidate,[owned])?.id).toBe(item.id)
    expect(getOwnedCatalogItem(candidate,[{...owned,workIdentity:undefined,title:candidate.title}])).toBeNull()
    expect(getOwnedCatalogItem({...candidate,id:'local:44000000-0000-4000-8000-000000000108'},[owned])).toBeNull()
    expect(getOwnedCatalogItem({...candidate,type:'Movie'},[owned])).toBeNull()
    expect(getOwnedCatalogItem({...candidate,id:'wikidata:Q123',provider:'Wikidata'},[owned])).toBeNull()
  })
  it('keeps associations only in private JSON and maps restored graphs by identity without labels',()=>{
    const exported=recordToVaultExportItem(item)
    expect(createBackupPayload([exported]).items[0].work_identity).toEqual(identity)
    expect(createBackupPayload([exported],[],'share-export').items[0]).not.toHaveProperty('work_identity')
    const other={...item,id:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',title:'Completely renamed'}
    expect(mapBackupItemIds([exported],[other]).get(item.id)).toBeUndefined()
    expect(mapBackupItemIds([exported],[{...other,work_identity:undefined,title:item.title}]).size).toBe(0)
  })
})
