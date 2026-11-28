'use client'
import { isCsvRowStructureValid, parseCsvImportNumber, type CsvNumericField, type CsvRowStructure } from '../../lib/csv-import-validation'
import LocalizedFileInput from '../ui/LocalizedFileInput'
import { translateError } from '../../lib/ui-i18n'

import { ui } from '../../lib/ui-i18n'
import { useLocale } from '../LocaleProvider'

import ActionFeedback from '../ui/ActionFeedback'

import {
  importCsvItems,
  type CsvImportCandidate,
  type CsvImportResult,
} from '@/app/actions/import'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { type ChangeEvent, useMemo, useState } from 'react'

import AppSelect from '@/components/ui/AppSelect'

const PREVIEW_LIMIT = 250

type CsvRow = { values: Record<string, string>; structure: CsvRowStructure }
type CsvParseResult = {
  headers: string[]
  rows: CsvRow[]
}
type CsvMappingField =
  | 'external_id'
  | 'external_source'
  | 'image_url'
  | 'notes'
  | 'progress'
  | 'volume_progress'
  | 'rating'
  | 'status'
  | 'title'
  | 'type'
type CsvColumnMapping = Record<CsvMappingField, string>
type PreviewCandidate = CsvImportCandidate & {
  rowIndex: number
  warnings: Array<{ field: CsvNumericField; value: string }>
}

const emptyMapping: CsvColumnMapping = {
  external_id: '',
  external_source: '',
  image_url: '',
  notes: '',
  progress: '',
  volume_progress: '',
  rating: '',
  status: '',
  title: '',
  type: '',
}

const mappingFields: Array<{
  field: CsvMappingField
  helper: string
  label: string
  required?: boolean
}> = [
  {
    field: 'title',
    helper: 'Required. Item title or name.',
    label: 'Title',
    required: true,
  },
  {
    field: 'type',
    helper: 'Required. Anime, manga, movie, series, or book.',
    label: 'Type',
    required: true,
  },
  {
    field: 'status',
    helper: 'Optional. Planning, Watching, Reading, Completed, Dropped.',
    label: 'Status',
  },
  {
    field: 'rating',
    helper: 'Optional. Personal rating from 1 to 10.',
    label: 'Rating',
  },
  {
    field: 'progress',
    helper: 'Optional. Episodes watched, chapters read, or pages read.',
    label: 'Progress',
  },
  { field: 'volume_progress', helper: 'Optional. Whole volumes from 0 to 2147483647 for Manga, Manhwa or Manhua.', label: 'Volume Progress' },
  {
    field: 'notes',
    helper: 'Optional. Preserves Markdown/plain notes.',
    label: 'Notes',
  },
  {
    field: 'image_url',
    helper: 'Optional. Cover/poster URL.',
    label: 'Image URL',
  },
  {
    field: 'external_source',
    helper: 'Optional. Example: myanimelist, anilist, tmdb.',
    label: 'External Source',
  },
  {
    field: 'external_id',
    helper: 'Optional. Used with source for duplicate protection.',
    label: 'External ID',
  },
]

const autoDetectHeaders: Record<CsvMappingField, string[]> = {
  external_id: ['external_id', 'id', 'mal_id', 'anilist_id', 'tmdb_id'],
  external_source: ['external_source', 'source'],
  image_url: ['image_url', 'image', 'cover', 'cover_url', 'poster'],
  notes: ['notes', 'note', 'comments'],
  progress: [
    'progress',
    'episodes',
    'chapters',
    'watched',
    'read',
    'my_watched_episodes',
    'my_read_chapters',
  ],
  volume_progress: ['volume_progress', 'volumes', 'read_volumes', 'my_read_volumes'],
  rating: ['rating', 'my_rating', 'score', 'my_score'],
  status: ['status', 'my_status'],
  title: ['title', 'name', 'series_title', 'media_title'],
  type: ['type', 'media_type', 'category'],
}

function normalizeHeader(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '')
}

function makeUniqueHeaders(headers: string[], locale: import('../../lib/i18n').Locale = 'en') {
  const seen = new Map<string, number>()

  return headers.map((header, index) => {
    const fallback = ui(locale, "Column {value0}", { value0: index + 1 })
    const baseHeader = header.trim() || fallback
    const count = seen.get(baseHeader) ?? 0
    seen.set(baseHeader, count + 1)

    return count === 0 ? baseHeader : `${baseHeader} (${count + 1})`
  })
}

function parseCsv(text: string, locale: import('../../lib/i18n').Locale = 'en'): CsvParseResult {
  const normalizedText = text.replace(/^\uFEFF/, '')
  const parsedRows: string[][] = []
  let currentField = ''
  let currentRow: string[] = []
  let inQuotes = false

  for (let index = 0; index < normalizedText.length; index += 1) {
    const char = normalizedText[index]
    const nextChar = normalizedText[index + 1]

    if (inQuotes) {
      if (char === '"' && nextChar === '"') {
        currentField += '"'
        index += 1
      } else if (char === '"') {
        inQuotes = false
      } else {
        currentField += char
      }
      continue
    }

    if (char === '"') {
      inQuotes = true
      continue
    }

    if (char === ',') {
      currentRow.push(currentField)
      currentField = ''
      continue
    }

    if (char === '\n' || char === '\r') {
      currentRow.push(currentField)
      parsedRows.push(currentRow)
      currentField = ''
      currentRow = []

      if (char === '\r' && nextChar === '\n') {
        index += 1
      }
      continue
    }

    currentField += char
  }

  if (inQuotes) {
    throw new Error(ui(locale, "Unclosed quoted field."))
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField)
    parsedRows.push(currentRow)
  }

  const headerIndex = parsedRows.findIndex(row => row.some(cell => cell.trim().length > 0))
  const rawHeaders = parsedRows[headerIndex]
  if (!rawHeaders?.length) throw new Error(ui(locale, "CSV file has no header row."))
  const headers = makeUniqueHeaders(rawHeaders, locale)
  const rows = parsedRows.slice(headerIndex + 1).map((row, index) => ({
    values: headers.reduce<Record<string, string>>((record, header, cell) => {
      record[header] = row[cell] ?? ''
      return record
    }, {}),
    structure: { rowNumber: headerIndex + index + 2, expectedCells: headers.length, actualCells: row.length },
  })).filter(row => Object.values(row.values).some(cell => cell.trim().length > 0))

  return { headers, rows }
}

function detectMapping(headers: string[]): CsvColumnMapping {
  const normalizedHeaders = headers.map((header) => ({
    header,
    normalized: normalizeHeader(header),
  }))

  return mappingFields.reduce<CsvColumnMapping>((mapping, { field }) => {
    const aliases = autoDetectHeaders[field].map(normalizeHeader)
    // Prefer an explicit field header over generic aliases such as personal ID.
    const match = normalizedHeaders.find(({ normalized }) => normalized === normalizeHeader(field))
      ?? normalizedHeaders.find(({ normalized }) => aliases.includes(normalized))

    return {
      ...mapping,
      [field]: match?.header ?? '',
    }
  }, emptyMapping)
}

function normalizeCandidateType(value: string): CsvImportCandidate['type'] | null {
  const normalized = value.trim().toLowerCase().replace(/[_-]+/g, ' ')

  switch (normalized) {
    case 'anime':
      return 'anime'
    case 'manga':
      return 'manga'
    case 'manhwa':
      return 'manhwa'
    case 'manhua':
      return 'manhua'
    case 'film':
    case 'movie':
      return 'movie'
    case 'series':
    case 'show':
    case 'tv':
    case 'tv series':
    case 'tv show':
      return 'series'
    case 'book':
    case 'books':
      return 'book'
    default:
      return null
  }
}

function getMappedValue(row: CsvRow, column: string) {
  return column ? row.values[column] ?? '' : ''
}

function toPreviewCandidate(
  row: CsvRow,
  rowIndex: number,
  mapping: CsvColumnMapping
): PreviewCandidate | null {
  const title = getMappedValue(row, mapping.title).trim()
  const type = normalizeCandidateType(getMappedValue(row, mapping.type))

  if (!title || !type) {
    return null
  }
  const rawProgress = getMappedValue(row, mapping.progress)
  const rawRating = getMappedValue(row, mapping.rating)
  const rawVolumeProgress = getMappedValue(row, mapping.volume_progress)
  const progress = parseCsvImportNumber(rawProgress, 'progress')
  const rating = parseCsvImportNumber(rawRating, 'rating')
  const volumeProgress = parseCsvImportNumber(rawVolumeProgress, 'volume_progress')
  const warnings: PreviewCandidate['warnings'] = []
  if (progress.invalid) warnings.push({ field: 'progress', value: rawProgress })
  if (rating.invalid) warnings.push({ field: 'rating', value: rawRating })
  if (volumeProgress.invalid) warnings.push({ field: 'volume_progress', value: rawVolumeProgress })
  else if (mapping.volume_progress && volumeProgress.value !== null && !['manga', 'manhwa', 'manhua'].includes(type)) warnings.push({ field: 'volume_progress', value: rawVolumeProgress })

  return {
    external_id: getMappedValue(row, mapping.external_id).trim() || null,
    external_source: getMappedValue(row, mapping.external_source).trim() || null,
    image_url: getMappedValue(row, mapping.image_url).trim() || null,
    notes: getMappedValue(row, mapping.notes),
    progress: progress.value,
    ...(mapping.volume_progress ? { volume_progress: volumeProgress.value } : {}),
    rating: rating.value,
    rowIndex,
    structure: row.structure,
    status: getMappedValue(row, mapping.status).trim() || undefined,
    title,
    type,
    warnings,
  }
}

function formatTypeLabel(type: CsvImportCandidate['type']) {
  switch (type) {
    case 'anime':
      return 'Anime'
    case 'manga':
      return 'Manga'
    case 'manhwa':
      return 'Manhwa'
    case 'manhua':
      return 'Manhua'
    case 'movie':
      return 'Movie'
    case 'series':
      return 'TV Series'
    case 'book':
      return 'Book'
  }
}

function formatImportResult(result: CsvImportResult, locale: import('../../lib/i18n').Locale = 'en') {
  if (result.error) {
    return result.error
  }

  if (result.imported > 0) {
    return ui(locale, "Imported {value0} CSV items. Skipped {value1} duplicates or invalid rows. Failed {value2}.", { value0: result.imported, value1: result.skipped, value2: result.failed })
  }

  return ui(locale, "No CSV items imported. Skipped {value0} duplicates or invalid rows. Failed {value1}.", { value0: result.skipped, value1: result.failed })
}

export default function CsvImporter({ canImport = false }: { canImport?: boolean }) {
  const { locale } = useLocale()

  const router = useRouter()
  const [csvData, setCsvData] = useState<CsvParseResult | null>(null)
  const [errorMessage, setErrorMessage] = useState('')
  const [fileName, setFileName] = useState('')
  const [importResult, setImportResult] = useState<CsvImportResult | null>(null)
  const [isImporting, setIsImporting] = useState(false)
  const [isParsing, setIsParsing] = useState(false)
  const [mapping, setMapping] = useState<CsvColumnMapping>(emptyMapping)
  const [selectedIndexes, setSelectedIndexes] = useState<Set<number>>(new Set())

  const candidates = useMemo(() => {
    if (!csvData) {
      return [] as PreviewCandidate[]
    }

    return csvData.rows
      .map((row, index) => toPreviewCandidate(row, index, mapping))
      .filter((candidate): candidate is PreviewCandidate => candidate !== null)
  }, [csvData, mapping])
  const importableCandidates = candidates.filter(candidate => candidate.warnings.length === 0 && isCsvRowStructureValid(candidate.structure))
  const visibleCandidates = [...candidates.filter(candidate => candidate.warnings.length > 0 || !isCsvRowStructureValid(candidate.structure)), ...importableCandidates].slice(0, PREVIEW_LIMIT)
  const structuralRows = csvData?.rows.filter(row => !isCsvRowStructureValid(row.structure)) ?? []
  const warningRowsCount = candidates.filter(candidate => candidate.warnings.length > 0 && isCsvRowStructureValid(candidate.structure)).length + structuralRows.length
  const typeBreakdown = useMemo(() => {
    return candidates.reduce<Record<string, number>>((accumulator, candidate) => {
      const label = formatTypeLabel(candidate.type)
      accumulator[label] = (accumulator[label] ?? 0) + 1
      return accumulator
    }, {})
  }, [candidates])
  const selectedCount = importableCandidates.reduce(
    (count, candidate) => (selectedIndexes.has(candidate.rowIndex) ? count + 1 : count),
    0
  )
  const invalidRowsCount = csvData ? Math.max(csvData.rows.length - candidates.length, 0) : 0
  const hasCandidates = candidates.length > 0
  const isMappingReady = Boolean(mapping.title && mapping.type)
  const isImportDisabled =
    !canImport || !hasCandidates || selectedCount === 0 || isImporting || !isMappingReady

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.item(0)

    setCsvData(null)
    setErrorMessage('')
    setFileName('')
    setImportResult(null)
    setMapping(emptyMapping)
    setSelectedIndexes(new Set())

    if (!file) {
      return
    }

    setFileName(file.name)

    if (!file.name.toLowerCase().endsWith('.csv')) {
      setErrorMessage(ui(locale, "Please upload a .csv file."))
      return
    }

    setIsParsing(true)

    try {
      const text = await file.text()
      const parsed = parseCsv(text, locale)
      const detectedMapping = detectMapping(parsed.headers)
      const detectedCandidates = parsed.rows
        .map((row, index) => toPreviewCandidate(row, index, detectedMapping))
        .filter((candidate): candidate is PreviewCandidate => candidate !== null)

      setCsvData(parsed)
      setMapping(detectedMapping)
      setSelectedIndexes(new Set(detectedCandidates.map((candidate) => candidate.rowIndex)))
    } catch (error) {
      setErrorMessage(
        error instanceof Error && error.message
          ? ui(locale, "Could not parse this CSV file. {value0}", { value0: error.message })
          : ui(locale, "Could not parse this CSV file. Please make sure it is a valid CSV export.")
      )
    } finally {
      setIsParsing(false)
    }
  }

  async function handleImportSelected() {
    const selectedCandidates = importableCandidates
      .filter((candidate) => selectedIndexes.has(candidate.rowIndex))
      .map((candidate): CsvImportCandidate => ({
        structure: candidate.structure,
        external_id: candidate.external_id,
        external_source: candidate.external_source,
        image_url: candidate.image_url,
        notes: candidate.notes,
        progress: candidate.progress,
        ...(candidate.volume_progress !== undefined ? { volume_progress: candidate.volume_progress } : {}),
        rating: candidate.rating,
        status: candidate.status,
        title: candidate.title,
        type: candidate.type,
      }))

    if (selectedCandidates.length === 0 || isImporting) {
      return
    }

    setIsImporting(true)
    setErrorMessage('')
    setImportResult(null)

    try {
      const result = await importCsvItems(selectedCandidates)
      setImportResult(result)

      if (!result.error && result.imported > 0) {
        router.refresh()
      }
    } catch {
      setImportResult({
        error: ui(locale, "CSV import failed. Please try again."),
        failed: selectedCandidates.length,
        imported: 0,
        invalid: 0,
        skipped: 0,
        usedExternalIdColumns: false,
      })
    } finally {
      setIsImporting(false)
    }
  }

  function updateMapping(field: CsvMappingField, value: string) {
    setMapping((current) => ({
      ...current,
      [field]: value,
    }))
    setImportResult(null)
  }

  function selectAllCandidates() {
    setSelectedIndexes(new Set(importableCandidates.map((candidate) => candidate.rowIndex)))
  }

  function deselectAllCandidates() {
    setSelectedIndexes(new Set())
  }

  function toggleCandidate(candidate: PreviewCandidate) {
    setSelectedIndexes((current) => {
      const next = new Set(current)

      if (next.has(candidate.rowIndex)) {
        next.delete(candidate.rowIndex)
      } else {
        next.add(candidate.rowIndex)
      }

      return next
    })
  }

  return (
    <div className="space-y-5">
      {!canImport ? (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-100"> {ui(locale, "Sign in to import CSV rows into your vault.")} </div>
      ) : null}

      <div className="rounded-xl border border-slate-800 bg-slate-950 p-4">
        <label className="block text-sm font-semibold text-slate-100" htmlFor="csv-import-file"> {ui(locale, "CSV file")} </label>
        <p className="mt-2 text-sm leading-6 text-slate-400"> {ui(locale, "Preview a comma-separated file locally. Only selected rows are sent when you import; the raw file stays in your browser.")} </p>
        <LocalizedFileInput
          id="csv-import-file"
          type="file"
          accept=".csv,text/csv"
          onChange={handleFileChange}

        />
      </div>

      {errorMessage ? (
        <ActionFeedback tone="error">
          {translateError(locale, errorMessage)}
        </ActionFeedback>
      ) : null}

      {isParsing ? (
        <ActionFeedback tone="pending"> {ui(locale, "Parsing CSV preview...")} </ActionFeedback>
      ) : null}

      {!fileName && !isParsing ? (
        <div className="rounded-xl border border-slate-800 bg-slate-950 p-4 text-sm text-slate-400"> {ui(locale, "Upload a CSV file to map columns and preview rows.")} </div>
      ) : null}

      {csvData ? (
        <section className="space-y-4">
          <div className="rounded-xl border border-slate-800 bg-slate-950 p-4">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <h3 className="text-lg font-semibold text-slate-100"> {ui(locale, "Column mapping")} </h3>
                <p className="mt-1 text-sm text-slate-400"> {ui(locale, "Map your CSV headers to Media Vault fields. Title and Type are required.")} </p>
              </div>
              <span className="w-fit rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-300">
                {csvData.rows.length} {ui(locale, "rows detected")} </span>
            </div>

            <div className="mt-4 grid gap-3 md:grid-cols-2">
              {mappingFields.map((fieldDefinition) => (
                <label
                  key={fieldDefinition.field}
                  className="rounded-xl border border-slate-800 bg-slate-900 p-3"
                >
                  <span className="text-sm font-semibold text-slate-100">
                    {fieldDefinition.label}
                    {fieldDefinition.required ? (
                      <span className="ml-1 text-blue-300">*</span>
                    ) : null}
                  </span>
                  <AppSelect
                    ariaLabel={`${fieldDefinition.label} column`}
                    value={mapping[fieldDefinition.field]}
                    onValueChange={(value) => updateMapping(fieldDefinition.field, value)}
                    options={[
                      { label: ui(locale, "Do not import"), value: '' },
                      ...csvData.headers.map((header) => ({ label: header, value: header })),
                    ]}
                    className="mt-2 min-h-11 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 outline-none transition focus:border-blue-400"
                  />
                  <span className="mt-2 block text-xs leading-5 text-slate-500">
                    {fieldDefinition.helper}
                  </span>
                </label>
              ))}
            </div>
          </div>

          {!isMappingReady ? (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-100"> {ui(locale, "Map both Title and Type before previewing importable rows.")} </div>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-4">
            <SummaryCard label={ui(locale, "Valid rows")} value={importableCandidates.length.toString()} />
            <SummaryCard label={locale === 'ru' ? 'Строки с предупреждениями' : 'Rows with warnings'} value={warningRowsCount.toString()} />
            <SummaryCard label={ui(locale, "Skipped rows")} value={invalidRowsCount.toString()} />
            <SummaryCard label={ui(locale, "Selected")} value={selectedCount.toString()} />
            <SummaryCard label={ui(locale, "Headers")} value={csvData.headers.length.toString()} />
          </div>

          {warningRowsCount > 0 ? <ActionFeedback tone="error">{locale === 'ru' ? 'Строки с предупреждениями исключены из импорта. Исправьте CSV или выберите «Не импортировать» для проблемного столбца.' : 'Rows with warnings are excluded from import. Correct the CSV and upload it again, or choose Do not import for the affected column, then select the rows to import.'}</ActionFeedback> : null}
          {structuralRows.length > 0 ? <div role="alert" className="max-h-64 overflow-y-auto rounded-xl border border-amber-400/40 p-4 text-sm text-amber-100">{structuralRows.map(({ structure }) => <p key={structure.rowNumber} id={`csv-structure-${structure.rowNumber}`}>{ui(locale, "CSV row {value0}: expected {value1} cells, found {value2}. Row excluded. Correct the CSV and upload it again.", { value0: structure.rowNumber, value1: structure.expectedCells, value2: structure.actualCells })}</p>)}</div> : null}

          {Object.keys(typeBreakdown).length > 0 ? (
            <div className="rounded-xl border border-slate-800 bg-slate-950 p-4">
              <h3 className="text-sm font-semibold text-slate-100"> {ui(locale, "Type breakdown")} </h3>
              <div className="mt-3 flex flex-wrap gap-2">
                {Object.entries(typeBreakdown).map(([type, count]) => (
                  <span
                    key={type}
                    className="rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-300"
                  >
                    {type}: {count}
                  </span>
                ))}
              </div>
            </div>
          ) : null}

          <div className="rounded-xl border border-slate-800 bg-slate-950 p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <h3 className="text-lg font-semibold text-slate-100"> {ui(locale, "CSV preview")} </h3>
                <p className="text-sm text-slate-400"> {ui(locale, "Select rows to save. Duplicate title/type pairs and matching external IDs are skipped.")} </p>
                <p className="mt-2 text-sm font-medium text-slate-200"> {ui(locale, "Selected")} {selectedCount} {ui(locale, "of")} {importableCandidates.length} {ui(locale, "valid rows")} </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={selectAllCandidates}
                  className="min-h-11 rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-sm font-semibold text-slate-100 transition hover:border-blue-400/40"
                > {ui(locale, "Select all")} </button>
                <button
                  type="button"
                  onClick={deselectAllCandidates}
                  className="min-h-11 rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-sm font-semibold text-slate-100 transition hover:border-blue-400/40"
                > {ui(locale, "Deselect all")} </button>
              </div>
            </div>

            {candidates.length > PREVIEW_LIMIT ? (
              <p className="mt-3 text-xs text-slate-400"> {ui(locale, "Showing first")} {PREVIEW_LIMIT} {ui(locale, "of")} {candidates.length} {ui(locale, "valid rows. Selection still applies to the full valid list.")} </p>
            ) : null}

            {hasCandidates ? (
              <div className="mt-4 max-h-[38rem] space-y-3 overflow-y-auto pr-1">
                {visibleCandidates.map((candidate) => (
                  <article
                    key={`${candidate.rowIndex}-${candidate.type}-${candidate.title}`}
                    className="rounded-xl border border-slate-800 bg-slate-900 p-4"
                  >
                    <div className="flex items-start gap-3">
                      <input
                        type="checkbox"
                        checked={candidate.warnings.length === 0 && isCsvRowStructureValid(candidate.structure) && selectedIndexes.has(candidate.rowIndex)}
                        disabled={candidate.warnings.length > 0 || !isCsvRowStructureValid(candidate.structure) || isImporting}
                        aria-describedby={!isCsvRowStructureValid(candidate.structure) ? `csv-structure-${(candidate.structure?.rowNumber ?? candidate.rowIndex + 2)}` : candidate.warnings.length ? `csv-warning-${candidate.rowIndex}` : undefined}
                        onChange={() => toggleCandidate(candidate)}
                        className="mt-1 h-5 w-5 rounded-xl border-slate-700 bg-slate-950 text-blue-500"
                        aria-label={ui(locale, "Select {value0}", { value0: candidate.title })}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                          <div>
                            <h4 className="font-semibold text-slate-100">{candidate.title}</h4>
                            <p className="mt-1 text-xs uppercase tracking-[0.18em] text-slate-500"> {ui(locale, "CSV row")} {candidate.structure?.rowNumber ?? candidate.rowIndex + 2}
                              {candidate.external_source && candidate.external_id
                                ? ` | ${candidate.external_source} #${candidate.external_id}`
                                : ''}
                            </p>
                          </div>
                          <span className="w-fit rounded-xl border border-blue-400/30 bg-blue-500/15 px-3 py-1 text-xs font-semibold text-blue-100">
                            {formatTypeLabel(candidate.type)}
                          </span>
                        </div>

                        {candidate.warnings.length > 0 ? <div id={`csv-warning-${candidate.rowIndex}`} role="alert" className="mt-3 space-y-2 break-words rounded-xl border border-amber-400/40 bg-amber-500/10 p-3 text-sm text-amber-100 [overflow-wrap:anywhere]">{candidate.warnings.map(warning => <p key={warning.field}>{ui(locale, 'CSV row {value0}: {value1} value "{value2}" cannot be imported. {value3}', { value0: (candidate.structure?.rowNumber ?? candidate.rowIndex + 2), value1: ui(locale, warning.field === 'rating' ? 'Rating' : warning.field === 'volume_progress' ? 'Volume progress' : 'Progress'), value2: warning.value, value3: ui(locale, warning.field === 'rating' ? 'Use a number from 1 to 10, or leave this field empty.' : 'Use a number from 0 to 2147483647, or leave this field empty.') })}</p>)}<p>{ui(locale, 'Row excluded until its values are corrected or the affected column is not imported.')}</p></div> : null}
                        <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-4">
                          <PreviewField label={ui(locale, "Status")} value={candidate.status ?? 'Default'} />
                          <PreviewField
                            label={ui(locale, "Rating")}
                            value={
                              candidate.rating == null ? ui(locale, "Unrated") : `${candidate.rating} / 10`
                            }
                          />
                          <PreviewField
                            label={ui(locale, "Progress")}
                            value={
                              candidate.warnings.some(warning => warning.field === 'progress') ? ui(locale, 'Invalid value') : candidate.progress == null ? 'Not started' : candidate.progress
                            }
                          />
                          <PreviewField label={locale === 'ru' ? 'Прогресс по томам' : 'Volume progress'} value={candidate.warnings.some(warning => warning.field === 'volume_progress') ? (locale === 'ru' ? 'Недопустимое значение' : 'Invalid value') : candidate.volume_progress == null ? (locale === 'ru' ? 'Не указано' : 'Not provided') : candidate.volume_progress} />
                          <PreviewField
                            label={ui(locale, "Notes")}
                            value={candidate.notes.trim() ? 'Included' : 'None'}
                          />
                        </dl>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              <div className="mt-4 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-100"> {ui(locale, "No valid rows match the current mapping. Check that Title and Type point to the correct columns.")} </div>
            )}
          </div>

          {isImporting ? <ActionFeedback tone="pending"> {ui(locale, "Importing selected items...")} </ActionFeedback> : null}
          {importResult ? (
            <ActionFeedback tone={importResult.error ? 'error' : 'success'}>
              <p className="font-semibold">{formatImportResult(importResult, locale)}</p>
              {importResult.invalid > 0 ? <p>{ui(locale, 'Invalid CSV rows: {value0}.', { value0: importResult.invalid })}</p> : null}
              {!importResult.error && importResult.imported > 0 ? (
                <Link
                  href="/"
                  className="mt-3 inline-flex min-h-11 items-center rounded-xl border border-emerald-300/20 bg-emerald-500/15 px-4 py-2 text-sm font-semibold text-emerald-50 transition hover:bg-emerald-500/25"
                > {ui(locale, "Go to Library")} </Link>
              ) : null}
            </ActionFeedback>
          ) : null}

          <div className="rounded-xl border border-slate-800 bg-slate-950 p-4">
            <button
              type="button"
              disabled={isImportDisabled}
              onClick={() => void handleImportSelected()}
              className="min-h-12 w-full rounded-xl border border-blue-400/20 bg-blue-500 px-4 py-3 text-sm font-semibold text-white transition hover:bg-blue-400 disabled:cursor-not-allowed disabled:border-slate-800 disabled:bg-slate-900 disabled:text-slate-500"
            >
              {isImporting ? 'Importing...' : ui(locale, "Import selected CSV rows")}
            </button>
            <p className="mt-3 text-center text-sm text-slate-400"> {ui(locale, "Selected rows are saved to your vault. The CSV file itself is not uploaded.")} </p>
          </div>
        </section>
      ) : null}
    </div>
  )
}

function SummaryCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-950 p-4">
      <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">{label}</p>
      <p className="mt-2 text-3xl font-bold text-slate-100">{value}</p>
    </div>
  )
}

function PreviewField({ label, value }: { label: number | string; value: number | string }) {
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-2">
      <dt className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">{label}</dt>
      <dd className="mt-1 text-slate-200">{value}</dd>
    </div>
  )
}
