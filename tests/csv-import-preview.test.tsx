// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { LocaleProvider } from '../components/LocaleProvider'
import { render as renderWithLocale } from './render-with-locale'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ importCsvItems: vi.fn(), refresh: vi.fn() }))
vi.mock('../app/actions/import', () => mocks)
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }))
// Mapping semantics are tested here; actual Radix pointer/keyboard is browser-tested.
vi.mock('../components/ui/AppSelect', () => ({ default: ({ ariaLabel, value, onValueChange, options }: { ariaLabel: string; value: string; onValueChange: (value: string) => void; options: { value: string; label: string }[] }) => <select aria-label={ariaLabel} value={value} onChange={e => onValueChange(e.target.value)}>{options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select> }))
import CsvImporter from '../components/import/CsvImporter'
import { serializeVaultExportCsv } from '../lib/backup'
import { toMediaItem } from '../lib/media'

const render = renderWithLocale

afterEach(cleanup)
beforeEach(() => {
  vi.clearAllMocks()
  mocks.importCsvItems.mockImplementation(async (rows: unknown[]) => ({ error: null, imported: rows.length, invalid: 0, skipped: 0, failed: 0, usedExternalIdColumns: true }))
})
async function upload(text: string) {
  const file = { name: 'synthetic.csv', text: async () => text }
  fireEvent.change(document.querySelector('#csv-import-file')!, { target: { files: { item: () => file } } })
  await screen.findByText(/Invalid row|Novel/, { exact: false })
}

describe('CSV preview', () => {
  it.each(['Movie', 'Manga'] as const)('reimports exported %s provider ID instead of the personal UUID', async type => {
    const item = toMediaItem({ id: '11111111-1111-4111-8111-111111111111', title: 'Novel', type,
      status: type === 'Movie' ? 'Completed' : 'Reading', progress: type === 'Movie' ? 1 : 12,
      total_progress: type === 'Movie' ? 1 : 100, volume_progress: type === 'Movie' ? null : 2,
      rating: 8, notes: '  **Keep**\n', external_source: type === 'Movie' ? 'tmdb' : 'anilist', external_id: '123' })
    render(<CsvImporter canImport />)
    await upload(serializeVaultExportCsv([item]))
    expect((screen.getByRole('combobox', { name: 'External ID column' }) as HTMLSelectElement).value).toBe('External ID')
    fireEvent.click(screen.getByRole('button', { name: 'Import selected CSV rows' }))
    await waitFor(() => expect(mocks.importCsvItems).toHaveBeenCalledExactlyOnceWith([
      expect.objectContaining({ external_id: '123', external_source: item.externalSource, notes: item.notes,
        type: type.toLowerCase(), status: item.status, rating: 8, progress: item.progress, volume_progress: item.volumeProgress ?? null }),
    ]))
  })
  it('automatically maps the personal rating from an exported My Rating column', async () => {
    render(<CsvImporter canImport />)
    await upload('Title,Type,My Rating,Progress\nNovel,Book,8,12\n')
    expect((screen.getByRole('combobox', { name: 'Rating column' }) as HTMLSelectElement).value).toBe('My Rating')
    fireEvent.click(screen.getByRole('button', { name: 'Import selected CSV rows' }))
    await waitFor(() => expect(mocks.importCsvItems).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ rating: 8 })]))
  })
  it('retains generic ID fallback when no explicit External ID column exists', async () => {
    render(<CsvImporter canImport />)
    await upload('ID,Title,Type\n123,Novel,Manga\n')
    expect((screen.getByRole('combobox', { name: 'External ID column' }) as HTMLSelectElement).value).toBe('ID')
  })
  it('shows original bad values, excludes that row even from Select all and imports only clean rows', async () => {
    render(<CsvImporter canImport />)
    await upload('title,type,status,rating,progress,volume_progress,notes\r\nInvalid row,Manga,Reading,oops,three,not-a-number,Keep bad row\r\nValid row,Manga,Reading,10,0,2,"  **Keep**\nnotes  "\r\nEmpty row,Manga,Reading,,,,\r\n')
    const bad = screen.getByRole('checkbox', { name: 'Select Invalid row' }) as HTMLInputElement
    expect(bad.disabled).toBe(true)
    expect(bad.checked).toBe(false)
    const warning = document.getElementById(bad.getAttribute('aria-describedby')!)!
    expect(warning.textContent).toContain('oops')
    expect(warning.textContent).toContain('three')
    expect(warning.textContent).toContain('cannot be imported')
    fireEvent.click(screen.getByRole('button', { name: 'Select all' }))
    fireEvent.click(screen.getByRole('button', { name: 'Import selected CSV rows' }))
    await waitFor(() => expect(mocks.importCsvItems).toHaveBeenCalledOnce())
    expect(mocks.importCsvItems.mock.calls[0][0]).toEqual([
      expect.objectContaining({ title: 'Valid row', rating: 10, progress: 0, volume_progress: 2, notes: '  **Keep**\nnotes  ' }),
      expect.objectContaining({ title: 'Empty row', rating: null, progress: null }),
    ])
    await screen.findByText(/Imported 2 CSV items/)
  })
  it('allows an explicit choice not to import both affected columns', async () => {
    render(<CsvImporter canImport />)
    await upload('title,type,rating,progress\nInvalid row,Book,oops,three\n')
    const submit = screen.getByRole('button', { name: 'Import selected CSV rows' }) as HTMLButtonElement
    expect(submit.disabled).toBe(true)
    fireEvent.change(screen.getByRole('combobox', { name: 'Rating column' }), { target: { value: '' } })
    expect(submit.disabled).toBe(true)
    fireEvent.change(screen.getByRole('combobox', { name: 'Progress column' }), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'Select all' }))
    fireEvent.click(submit)
    await waitFor(() => expect(mocks.importCsvItems).toHaveBeenCalledWith([expect.objectContaining({ title: 'Invalid row', rating: null, progress: null })]))
  })
  it('excludes explicit volume values for non-manga types', async () => {
    render(<CsvImporter canImport />)
    await upload('title,type,volume_progress\nNovel,Book,2\n')
    expect((screen.getByRole('checkbox', { name: 'Select Novel' }) as HTMLInputElement).disabled).toBe(true)
  })
  it('auto-detects and imports volume progress in Russian', async () => {
    render(<LocaleProvider locale="ru"><CsvImporter canImport /></LocaleProvider>)
    await upload('title,type,volume_progress\nNovel,Manga,7\n')
    expect((screen.getByRole('combobox', { name: 'Volume Progress column' }) as HTMLSelectElement).value).toBe('volume_progress')
    fireEvent.click(screen.getAllByRole('button').at(-1)!)
    await waitFor(() => expect(mocks.importCsvItems).toHaveBeenCalledWith([expect.objectContaining({ title: 'Novel', volume_progress: 7 })]))
  })
})

it('surfaces warnings beyond the preview window and never selects those rows', async () => {
  render(<CsvImporter canImport />)
  await upload('title,type,rating,progress\n' + Array.from({ length: 250 }, (_, i) => `Valid ${i},Book,8,2\n`).join('') + 'Invalid row,Book,oops,three\n')
  expect((screen.getByRole('checkbox', { name: 'Select Invalid row' }) as HTMLInputElement).disabled).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'Select all' }))
  fireEvent.click(screen.getByRole('button', { name: 'Import selected CSV rows' }))
  await waitFor(() => expect(mocks.importCsvItems).toHaveBeenCalledOnce())
  expect(mocks.importCsvItems.mock.calls[0][0]).toHaveLength(250)
  expect(mocks.importCsvItems.mock.calls[0][0].some((row: { title: string }) => row.title === 'Invalid row')).toBe(false)
})


it('retains logical row numbers before mapping, excludes short/extra rows and preserves quoted CRLF notes', async () => {
  render(<CsvImporter canImport />)
  const notes = '  **Keep**, "quoted"\r\nsecond line  '
  const text = '\uFEFFtitle,type,notes\r\n"Valid, title",Book,"  **Keep**, ""quoted""\r\nsecond line  "\r\n\r\nShort,Book\r\nExtra,Book,note,extra\r\nOnly title\r\n'
  fireEvent.change(document.querySelector('#csv-import-file')!, { target: { files: { item: () => ({ name: 'synthetic.csv', text: async () => text }) } } })
  await screen.findByText('Valid, title', { exact: true })
  expect(screen.getByText('CSV row 4: expected 3 cells, found 2. Row excluded. Correct the CSV and upload it again.')).toBeTruthy()
  expect(screen.getByText('CSV row 5: expected 3 cells, found 4. Row excluded. Correct the CSV and upload it again.')).toBeTruthy()
  expect(screen.getByText('CSV row 6: expected 3 cells, found 1. Row excluded. Correct the CSV and upload it again.')).toBeTruthy()
  for (const title of ['Short', 'Extra']) {
    const checkbox = screen.getByRole('checkbox', { name: `Select ${title}` }) as HTMLInputElement
    expect(checkbox.disabled).toBe(true)
    expect(checkbox.checked).toBe(false)
    expect(document.getElementById(checkbox.getAttribute('aria-describedby')!)!.textContent).toContain('Row excluded')
  }
  // Removing an optional mapping cannot make a structurally malformed row safe.
  fireEvent.change(screen.getByRole('combobox', { name: 'Notes column' }), { target: { value: '' } })
  fireEvent.click(screen.getByRole('button', { name: 'Select all' }))
  expect((screen.getByRole('checkbox', { name: 'Select Short' }) as HTMLInputElement).checked).toBe(false)
  fireEvent.change(screen.getByRole('combobox', { name: 'Notes column' }), { target: { value: 'notes' } })
  fireEvent.click(screen.getByRole('button', { name: 'Import selected CSV rows' }))
  await waitFor(() => expect(mocks.importCsvItems).toHaveBeenCalledOnce())
  expect(mocks.importCsvItems.mock.calls[0][0]).toEqual([expect.objectContaining({ title: 'Valid, title', notes, structure: { rowNumber: 2, expectedCells: 3, actualCells: 3 } })])
})

it('keeps every structural diagnostic even when more than 250 malformed rows precede another error', async () => {
  render(<CsvImporter canImport />)
  const text = 'title,type,notes\n' + Array.from({ length: 251 }, (_, i) => `Short ${i},Book\n`).join('') + 'Missing type\nClean,Book,ok\n'
  fireEvent.change(document.querySelector('#csv-import-file')!, { target: { files: { item: () => ({ name: 'synthetic.csv', text: async () => text }) } } })
  await screen.findByText('CSV row 253: expected 3 cells, found 1. Row excluded. Correct the CSV and upload it again.')
  expect(document.querySelectorAll('[id^="csv-structure-"]')).toHaveLength(252)
  expect(screen.queryByRole('checkbox', { name: 'Select Short 250' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Select all' }))
  fireEvent.click(screen.getByRole('button', { name: 'Import selected CSV rows' }))
  await waitFor(() => expect(mocks.importCsvItems).toHaveBeenCalledOnce())
  expect(mocks.importCsvItems.mock.calls[0][0]).toEqual([expect.objectContaining({ title: 'Clean' })])
})

it('displays the server invalid count separately from skipped and failed results', async () => {
  mocks.importCsvItems.mockResolvedValue({ imported: 1, invalid: 2, skipped: 3, failed: 4, error: null, usedExternalIdColumns: true })
  render(<CsvImporter canImport />)
  await upload('title,type\nInvalid row,Book\n')
  fireEvent.click(screen.getByRole('button', { name: 'Import selected CSV rows' }))
  await screen.findByText('Invalid CSV rows: 2.')
  expect(screen.getByText('Imported 1 CSV items. Skipped 3 duplicates or invalid rows. Failed 4.')).toBeTruthy()
})
