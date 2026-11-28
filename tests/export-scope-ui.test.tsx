vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh() {} }) }))
import { render } from './render-with-preferences'
// @vitest-environment jsdom

import { cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'


const serializers = vi.hoisted(() => ({
  json: vi.fn(() => '{"items":[]}'),
  csv: vi.fn(() => 'id,title'),
}))

vi.mock('../lib/backup', () => ({
  getVaultExportFilename: (format: string) => `vault.${format}`,
  serializeVaultExportJson: serializers.json,
  serializeVaultExportCsv: serializers.csv,
}))

import VaultExportSection from '../components/VaultExportSection'
import type { VaultExportItem } from '../lib/backup'
import type { VaultExportList } from '../lib/backup-collections'

afterEach(() => {
  cleanup()
  serializers.json.mockClear()
  serializers.csv.mockClear()
})

describe('vault export scope controls', () => {
  it('defaults to private backup and passes the selected scope to JSON and CSV serializers', () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    vi.stubGlobal('URL', { ...URL, createObjectURL: () => 'blob:fixture', revokeObjectURL: () => {} })
    const items: VaultExportItem[] = [{ id: 'fixture', title: 'Fixture' } as VaultExportItem]
    const lists: VaultExportList[] = []
    const history = { source_user_id: '550e8400-e29b-41d4-a716-446655440000', progress_events: [] }

    render(<VaultExportSection items={items} lists={lists} history={history} />)
    expect((screen.getByLabelText('Export scope') as HTMLSelectElement).value).toBe('private-backup')

    fireEvent.click(screen.getByRole('button', { name: 'Export JSON' }))
    expect(serializers.json).toHaveBeenCalledWith(items, lists, 'private-backup', history)

    fireEvent.change(screen.getByLabelText('Export scope'), { target: { value: 'share-export' } })
    fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }))
    expect(serializers.csv).toHaveBeenCalledWith(items, 'share-export')
    click.mockRestore()
    vi.unstubAllGlobals()
  })
})
