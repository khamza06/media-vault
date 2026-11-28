import {describe,expect,it} from 'vitest'
import {wikidataRetryUntil} from '../lib/wikidata-retry-after'
describe('Wikidata Retry-After parser',()=>{
 it('preserves delay seconds for authoritative database time',()=>{
  expect(wikidataRetryUntil('360000')).toBe('seconds:360000')
  expect(wikidataRetryUntil(' 0030 ')).toBe('seconds:30')
  expect(wikidataRetryUntil('0')).toBe('seconds:0')
  expect(wikidataRetryUntil('9'.repeat(100))).toBe('infinity')
 })
 it('supports HTTP-date and fails conservatively for malformed input',()=>{
  const now=Date.parse('2026-10-30T00:00:00Z')
  expect(wikidataRetryUntil('Fri, 30 Oct 2026 01:00:00 GMT',now)).toBe('2026-10-30T01:00:00.000Z')
  expect(wikidataRetryUntil('Thursday, 06-Nov-70 08:49:37 GMT',now)).toBe('2070-11-06T08:49:37.000Z')
  for(const raw of [null,'garbage','-1','1.5','2026-10-30']) expect(wikidataRetryUntil(raw,now)).toBe('2026-10-30T00:01:00.000Z')
 })
})
