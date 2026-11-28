export type CsvNumericField = 'rating' | 'progress' | 'volume_progress'

// Shared by preview and the server boundary. Preserve the CSV importer's existing
// Number-compatible formats and whole-number rounding, but never erase bad input.
export function parseCsvImportNumber(value: unknown, field: CsvNumericField): {
  value: number | null
  invalid: boolean
} {
  if (value === null || value === undefined || (typeof value === 'string' && !value.trim())) {
    return { value: null, invalid: false }
  }
  if (typeof value !== 'string' && typeof value !== 'number') return { value: null, invalid: true }
  const number = typeof value === 'number' ? value : Number(value.trim())
  if (field === 'volume_progress' && !Number.isSafeInteger(number)) return { value: null, invalid: true }
  const min = field === 'rating' ? 1 : 0
  const max = field === 'rating' ? 10 : 2147483647
  if (!Number.isFinite(number) || number < min || number > max) return { value: null, invalid: true }
  return { value: Math.round(number), invalid: false }
}

// Logical records include the header and blank records; embedded newlines do not
// increment rowNumber. Counts are captured before mapping headers to values.
export type CsvRowStructure = {
  rowNumber: number
  expectedCells: number
  actualCells: number
}

export function isCsvRowStructureValid(structure: unknown): boolean {
  // Older callers send mapped candidates without parser metadata.
  if (structure === undefined) return true
  if (!structure || typeof structure !== 'object') return false
  const { rowNumber, expectedCells, actualCells } = structure as CsvRowStructure
  return Number.isSafeInteger(rowNumber) && rowNumber >= 2 &&
    Number.isSafeInteger(expectedCells) && expectedCells > 0 &&
    Number.isSafeInteger(actualCells) && actualCells === expectedCells
}
