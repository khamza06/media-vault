import { describe, expect, it } from 'vitest'
import { parseCsvImportNumber } from '../lib/csv-import-validation'
describe('optional V1.3 CSV volume counter', () => {
  it.each(['1.2', '2.5', '-1', 'NaN', 'Infinity', '2147483648', {}, false])('rejects malformed or non-integer volume %j', value => {
    expect(parseCsvImportNumber(value, 'volume_progress')).toEqual({ value:null, invalid:true })
  })
  it.each(['0','2','2147483647'])('keeps valid volume %s independently of chapters', value => {
    expect(parseCsvImportNumber(value, 'volume_progress')).toEqual({value:Number(value),invalid:false})
  })
  it('preserves legacy rating and chapter rounding and omitted volume values', () => {
    expect(parseCsvImportNumber('2.5','progress').value).toBe(3)
    expect(parseCsvImportNumber('8.5','rating').value).toBe(9)
    expect(parseCsvImportNumber('', 'volume_progress')).toEqual({value:null,invalid:false})
  })
})
