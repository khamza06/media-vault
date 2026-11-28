import { beforeEach, describe, expect, it, vi } from 'vitest'
import { isCsvRowStructureValid, parseCsvImportNumber } from '../lib/csv-import-validation'

describe('CSV optional numbers', () => {
  it.each([null, undefined, '', ' ', '\t\n'])('keeps genuinely empty optional value %j', value => {
    for (const field of ['rating', 'progress'] as const) expect(parseCsvImportNumber(value, field)).toEqual({ value: null, invalid: false })
  })
  it.each(['oops', 'three', 'NaN', 'Infinity', '-Infinity', '1,5', {}, true])('rejects nonempty invalid value %j', value => {
    for (const field of ['rating', 'progress'] as const) expect(parseCsvImportNumber(value, field)).toEqual({ value: null, invalid: true })
  })
  it.each([['rating', '1', 1], ['rating', 10, 10], ['rating', ' 8.5 ', 9], ['progress', '0', 0], ['progress', '2.5', 3], ['progress', '1e2', 100], ['progress', '2147483647', 2147483647]] as const)('preserves %s value %j', (field, value, expected) => {
    expect(parseCsvImportNumber(value, field)).toEqual({ value: expected, invalid: false })
  })
  it.each([['rating', 0], ['rating', -1], ['rating', 10.01], ['progress', -0.1], ['progress', 2147483648], ['progress', Number.MAX_VALUE]] as const)('rejects out of range %s value %j', (field, value) => {
    expect(parseCsvImportNumber(value, field)).toEqual({ value: null, invalid: true })
  })
})


describe('CSV logical row structure', () => {
  it('accepts equal positive counts and legacy candidates without metadata', () => {
    expect(isCsvRowStructureValid(undefined)).toBe(true)
    expect(isCsvRowStructureValid({ rowNumber: 2, expectedCells: 4, actualCells: 4 })).toBe(true)
  })
  it.each([
    null, false, 'valid', {},
    { rowNumber: 2, expectedCells: 4, actualCells: 3 },
    { rowNumber: 2, expectedCells: 4, actualCells: 5 },
    { rowNumber: 1, expectedCells: 4, actualCells: 4 },
    { rowNumber: 2.5, expectedCells: 4, actualCells: 4 },
    { rowNumber: 2, expectedCells: 0, actualCells: 0 },
    { rowNumber: 2, expectedCells: '4', actualCells: '4' },
    { rowNumber: 2, expectedCells: Infinity, actualCells: Infinity },
  ])('rejects malformed metadata %j', value => {
    expect(isCsvRowStructureValid(value)).toBe(false)
  })
})

vi.mock('server-only', () => ({}))
const boundary = vi.hoisted(() => ({ getCurrentUser: vi.fn(), from: vi.fn(), insert: vi.fn(), read: vi.fn() }))
vi.mock('../lib/auth/dal', () => ({ getCurrentUser: boundary.getCurrentUser }))
vi.mock('../lib/supabase/server', () => ({ createSupabaseServerClient: () => ({ from: boundary.from }) }))
vi.mock('../lib/data/backup-items', () => ({ readAllOwnedBackupItems: boundary.read }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
import { importCsvItems, type CsvImportCandidate } from '../app/actions/import'

beforeEach(() => {
  vi.clearAllMocks()
  boundary.getCurrentUser.mockResolvedValue({ id: 'synthetic-owner', accessToken: 'synthetic-token' })
  boundary.read.mockResolvedValue({ data: [], error: null })
  boundary.from.mockReturnValue({ insert: boundary.insert })
  boundary.insert.mockReturnValue({ select: async () => ({ data: [{ id: 'synthetic-item' }], error: null }) })
})

describe('CSV structural server boundary', () => {
  const base: CsvImportCandidate = { title: 'Synthetic', type: 'book', notes: '  **Keep**\r\nnotes  ', rating: 8.5, progress: 2.5 }
  const structure = { rowNumber: 2, expectedCells: 5, actualCells: 5 }
  it('rejects short/extra rows submitted directly and counts them alongside existing result semantics', async () => {
    const result = await importCsvItems([
      { ...base, structure: { ...structure, actualCells: 4 } },
      { ...base, structure: { ...structure, rowNumber: 3, actualCells: 6 } },
      { ...base, structure: { ...structure, rowNumber: 4 } },
    ])
    expect(result).toMatchObject({ imported: 1, invalid: 2, skipped: 2, failed: 0, error: null })
    expect(boundary.read).toHaveBeenCalledWith(expect.anything(), 'synthetic-owner', expect.any(String))
    expect(boundary.insert).toHaveBeenCalledWith([expect.objectContaining({ user_id: 'synthetic-owner', notes: base.notes, rating: 9, progress: 3 })])
    expect(boundary.insert.mock.calls[0][0][0]).not.toHaveProperty('structure')
  })
  it('does not read or write the database when every submitted row is malformed', async () => {
    expect(await importCsvItems([{ ...base, structure: { ...structure, actualCells: 6 } }])).toMatchObject({ imported: 0, invalid: 1, error: expect.any(String) })
    expect(boundary.read).not.toHaveBeenCalled()
    expect(boundary.from).not.toHaveBeenCalled()
  })
})
