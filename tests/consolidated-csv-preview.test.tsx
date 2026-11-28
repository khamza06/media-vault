// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { render } from './render-with-locale'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ importCsvItems: vi.fn(), refresh: vi.fn() }))
vi.mock('../app/actions/import', () => mocks)
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }))
import CsvImporter from '../components/import/CsvImporter'
afterEach(cleanup)
beforeEach(() => {
  vi.clearAllMocks()
  mocks.importCsvItems.mockImplementation(async rows => ({ error: null, imported: rows.length, invalid: 0, skipped: 0, failed: 0, usedExternalIdColumns: true }))
})

describe('CSV preview validation before dispatch', () => {
  it('excludes malformed numbers and short/extra rows while preserving quoted notes', async () => {
    render(<CsvImporter canImport />)
    const csv = 'title,type,rating,progress,notes\r\nBad number,Book,oops,12,keep\r\nShort,Book,8\r\nExtra,Book,8,12,note,extra\r\nValid,Book,8,12,"  **Keep**, quoted\r\nnotes  "\r\n'
    const file = { name: 'synthetic.csv', text: async () => csv }
    fireEvent.change(document.querySelector('#csv-import-file')!, { target: { files: { item: () => file } } })
    await screen.findByText('Valid', { exact: true })
    for (const title of ['Bad number', 'Short', 'Extra']) {
      expect((screen.getByRole('checkbox', { name: 'Select ' + title }) as HTMLInputElement).disabled).toBe(true)
    }
    fireEvent.click(screen.getByRole('button', { name: 'Select all' }))
    fireEvent.click(screen.getByRole('button', { name: 'Import selected CSV rows' }))
    await waitFor(() => expect(mocks.importCsvItems).toHaveBeenCalledOnce())
    expect(mocks.importCsvItems.mock.calls[0][0]).toEqual([expect.objectContaining({
      title: 'Valid', progress: 12, rating: 8, notes: '  **Keep**, quoted\r\nnotes  ',
      structure: { rowNumber: 5, expectedCells: 5, actualCells: 5 },
    })])
  })
})
