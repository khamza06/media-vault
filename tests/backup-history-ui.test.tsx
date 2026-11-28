import { render } from './render-with-preferences'
// @vitest-environment jsdom

import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { VaultExportProgressEvent } from '../lib/backup-history'
import type { CollectionRestoreResult } from '../app/actions/backup-collections'
import type { HistoryRestoreResult } from '../app/actions/backup-history'

const actions = vi.hoisted(() => ({
  items: vi.fn(async () => ({ success: true, restored: 2, skipped: 0, failed: 0, invalid: 0, usedExternalIdColumns: true })),
  collections: vi.fn(async (input: { items: unknown[] }): Promise<CollectionRestoreResult> => ({ success: true, restored: input.items.length, skipped: 0, failed: 0, invalid: 0, error: null, usedExternalIdColumns: true, alreadyRestored:0, conflicted:0, listsAlreadyRestored:0, membershipsAlreadyRestored:0, listsRestored: 0, listsSkipped: 0, listsFailed: 0, membershipsRestored: 0, membershipsSkipped: 0, membershipsFailed: 0, warnings: [] })),
  history: vi.fn(async (input: { sourceUserId: string; items: Array<{ id: string; title: string; type: string; external_source: string | null; external_id: string | null }>; events: VaultExportProgressEvent[] }): Promise<HistoryRestoreResult> => {
    return { success: true, restored: input.events.length, skipped: 0, failed: 0, error: null }
  }),
}))
const serializers = vi.hoisted(() => ({ json: vi.fn(() => '{"version":3}'), csv: vi.fn(() => 'id,title') }))

vi.mock('../components/ToastProvider', () => ({ useToast: () => ({ showToast: vi.fn() }) }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock('../app/actions/backup', () => ({ restoreBackupItemsAction: actions.items }))
vi.mock('../app/actions/backup-collections', () => ({ restoreBackupCollectionsAction: actions.collections }))
vi.mock('../app/actions/backup-history', () => ({ restoreBackupHistoryAction: actions.history }))
vi.mock('../lib/backup', async (importOriginal) => ({ ...(await importOriginal<typeof import('../lib/backup')>()), serializeVaultExportJson: serializers.json, serializeVaultExportCsv: serializers.csv }))

import ImportBackupForm from '../components/ImportBackupForm'
import VaultExportSection from '../components/VaultExportSection'

const ids = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222']
const source = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
function item(id: string, title: string) {
  return { id, title, type: 'Anime', status: 'Watching', progress: 1, total_progress: 12, rating: null, external_source: null, external_id: null }
}
function event(id: string, item_id: string) {
  return { id, user_id: source, item_id, media_type: 'Anime', from_progress: 0, to_progress: 1, occurred_at: '2025-01-01T00:00:00Z' }
}
function upload(value: unknown) {
  const file = new File([JSON.stringify(value)], 'backup.json', { type: 'application/json' })
  Object.defineProperty(file, 'size', { value: JSON.stringify(value).length })
  fireEvent.change(screen.getByLabelText('Media Vault backup file'), { target: { files: [file] } })
}
function progress(count: number, suffix = '5555') {
  return Array.from({ length: count }, (_, i) => event(`${(i + 1).toString(16).padStart(8, '0')}-${suffix}-4444-8444-444444444444`, ids[0]))
}
async function beginRestore(count: number) {
  render(<ImportBackupForm />)
  upload({ app: 'Media Vault', version: 3, items: [item(ids[0], 'One')], lists: [], history: { source_user_id: source, progress_events: progress(count) } })
  await screen.findByText(/Backup parsed/)
  fireEvent.click(screen.getByRole('button', { name: 'Restore selected items' }))
}
async function expectHistorySummary(text: RegExp) {
  await waitFor(() => expect(screen.getByText(text)).toBeTruthy())
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('backup history UI integration', () => {
  it('passes history only to private JSON export and disables it on history export error', () => {
    serializers.json.mockClear()
    serializers.csv.mockClear()
    const history = { source_user_id: source, progress_events: [event(ids[0], ids[0])] }
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    vi.stubGlobal('URL', { ...URL, createObjectURL: () => 'blob:fixture', revokeObjectURL: () => {} })
    const rows = [item(ids[0], 'One') as never]
    const { unmount } = render(<VaultExportSection items={rows} history={history} />)
    fireEvent.click(screen.getByRole('button', { name: 'Export JSON' }))
    expect(serializers.json).toHaveBeenCalledWith(rows, undefined, 'private-backup', history)
    unmount()
    serializers.json.mockClear()
    render(<VaultExportSection items={[item(ids[0], 'One') as never]} history={history} historyExportError="failed" />)
    expect((screen.getByRole('button', { name: 'Export JSON' }) as HTMLButtonElement).disabled).toBe(true)
    click.mockRestore()
    vi.unstubAllGlobals()
    expect(serializers.json).not.toHaveBeenCalled()
    expect(serializers.csv).not.toHaveBeenCalled()
  })

  it('restores history only for selected v3 items, in bounded batches, and skips history for v1', async () => {
    const progress = Array.from({ length: 501 }, (_, i) => event(`${(i + 1).toString(16).padStart(8, '0')}-3333-4333-8333-333333333333`, ids[0]))
    render(<ImportBackupForm />)
    upload({ app: 'Media Vault', version: 3, items: [item(ids[0], 'One'), item(ids[1], 'Two')], lists: [], history: { source_user_id: source, progress_events: progress } })
    await screen.findByText(/Backup parsed/)
    fireEvent.click(screen.getByRole('button', { name: 'Deselect all' }))
    fireEvent.click(screen.getByRole('checkbox', { name: /One/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Restore selected items' }))
    await waitFor(() => expect(actions.history).toHaveBeenCalledTimes(2))
    expect(actions.history.mock.calls[0][0].events).toHaveLength(500)
    expect(actions.history.mock.calls[0][0].items).toEqual([{ id: ids[0], title: 'One', type: 'Anime', external_source: null, external_id: null }])
    expect(actions.history.mock.calls[1][0].events).toHaveLength(1)

    cleanup()
    actions.history.mockClear()
    render(<ImportBackupForm />)
    upload({ app: 'Media Vault', version: 1, items: [item(ids[0], 'One')] })
    await screen.findByText(/Backup parsed/)
    fireEvent.click(screen.getByRole('button', { name: 'Restore selected items' }))
    await waitFor(() => expect(actions.items).toHaveBeenCalled())
    expect(actions.history).not.toHaveBeenCalled()
  })

  it('does not restore history when the item and list phase fails', async () => {
    actions.collections.mockResolvedValueOnce({ success: false, restored: 0, skipped: 0, failed: 1, invalid: 0, error: 'item phase failed', usedExternalIdColumns: true, alreadyRestored:0, conflicted:0, listsAlreadyRestored:0, membershipsAlreadyRestored:0, listsRestored: 0, listsSkipped: 0, listsFailed: 0, membershipsRestored: 0, membershipsSkipped: 0, membershipsFailed: 0, warnings: [] })
    render(<ImportBackupForm />)
    upload({ app: 'Media Vault', version: 3, items: [item(ids[0], 'One')], lists: [], history: { source_user_id: source, progress_events: [event('33333333-3333-4333-8333-333333333333', ids[0])] } })
    await screen.findByText(/Backup parsed/)
    fireEvent.click(screen.getByRole('button', { name: 'Restore selected items' }))
    await waitFor(() => expect(actions.collections).toHaveBeenCalled())
    expect(actions.history).not.toHaveBeenCalled()
  })

  it('stops after a failed history batch and reports partial event counts', async () => {
    actions.history.mockResolvedValueOnce({ success: false, restored: 3, skipped: 2, failed: 495, error: 'batch rejected' })
    await beginRestore(501)
    await waitFor(() => expect(actions.history).toHaveBeenCalledTimes(1))
    expect(screen.getByText(/Progress history restore failed/)).toBeTruthy()
    expect(screen.getByText(/Progress history restored: 3 events\. Skipped 2\. Failed 495\./)).toBeTruthy()
  })

  it('counts a failed first batch and leaves the second batch not attempted', async () => {
    actions.history.mockResolvedValueOnce({ success: false, restored: 0, skipped: 0, failed: 500, error: 'batch rejected' })
    await beginRestore(501)
    await expectHistorySummary(/Selected 501\. Attempted 500\. Unresolved 0\. Not attempted 1\./)
  })

  it('counts a failed second batch after the first batch succeeds', async () => {
    actions.history.mockResolvedValueOnce({ success: true, restored: 500, skipped: 0, failed: 0, error: null })
    actions.history.mockResolvedValueOnce({ success: false, restored: 0, skipped: 0, failed: 1, error: 'batch rejected' })
    await beginRestore(501)
    await expectHistorySummary(/Selected 501\. Attempted 501\. Unresolved 0\. Not attempted 0\./)
  })

  it('counts a thrown history request as unresolved and stops later batches', async () => {
    actions.history.mockRejectedValueOnce(new Error('network failure'))
    await beginRestore(501)
    await expectHistorySummary(/Selected 501\. Attempted 500\. Unresolved 500\. Not attempted 1\./)
  })

  it.each([
    ['negative', { success: false, restored: -1, skipped: 0, failed: 0, error: 'bad counters' }],
    ['NaN', { success: false, restored: Number.NaN, skipped: 0, failed: 500, error: 'bad counters' }],
    ['too large', { success: false, restored: 501, skipped: 0, failed: 0, error: 'bad counters' }],
    ['partial success', { success: true, restored: 499, skipped: 0, failed: 0, error: null }],
    ['null', null],
  ])('counts malformed %s counters as unresolved', async (_label, result) => {
    actions.history.mockResolvedValueOnce(result as never)
    await beginRestore(501)
    await expectHistorySummary(/Selected 501\. Attempted 500\. Unresolved 500\. Not attempted 1\./)
  })

  it('marks the overall restore successful when every selected phase succeeds', async () => {
    await beginRestore(1)
    await waitFor(() => expect(screen.getByTestId('restore-result').getAttribute('data-status')).toBe('success'))
  })

  it('keeps items and lists success with a failed history phase incomplete', async () => {
    actions.history.mockResolvedValueOnce({ success: false, restored: 0, skipped: 0, failed: 1, error: 'history failed' })
    await beginRestore(1)
    await waitFor(() => expect(screen.getByTestId('restore-result').getAttribute('data-status')).toBe('incomplete'))
  })

  it('treats an exact replay with skipped history events as successful', async () => {
    actions.history.mockResolvedValueOnce({ success: true, restored: 0, skipped: 1, failed: 0, error: null })
    await beginRestore(1)
    await waitFor(() => expect(screen.getByTestId('restore-result').getAttribute('data-status')).toBe('success'))
  })

  it('leaves selected history not attempted when items or lists fail', async () => {
    actions.collections.mockResolvedValueOnce({ success: false, restored: 0, skipped: 0, failed: 1, invalid: 0, error: 'item phase failed', usedExternalIdColumns: true, alreadyRestored:0, conflicted:0, listsAlreadyRestored:0, membershipsAlreadyRestored:0, listsRestored: 0, listsSkipped: 0, listsFailed: 0, membershipsRestored: 0, membershipsSkipped: 0, membershipsFailed: 0, warnings: [] })
    await beginRestore(501)
    await expectHistorySummary(/Selected 501\. Attempted 0\. Unresolved 0\. Not attempted 501\./)
    expect(actions.history).not.toHaveBeenCalled()
  })
})

function collectionResponse(): CollectionRestoreResult {
  const counts = { selected: 1, attempted: 1, completed: 1, failed: 0, unresolved: 0, notAttempted: 0, skipped: 0 }
  return { success: true, error: null, restored: 1, alreadyRestored: 0, conflicted: 0, skipped: 0, invalid: 0, failed: 0,
    usedExternalIdColumns: true, listsRestored: 1, listsAlreadyRestored: 0, listsSkipped: 0, listsFailed: 0,
    membershipsRestored: 1, membershipsAlreadyRestored: 0, membershipsSkipped: 0, membershipsFailed: 0,
    warnings: [], operations: { lists: { ...counts }, memberships: { ...counts } } }
}
async function beginCollectionRestore(response: unknown) {
  actions.collections.mockResolvedValueOnce(response as CollectionRestoreResult)
  render(<ImportBackupForm />)
  upload({ app: 'Media Vault', version: 2, items: [item(ids[0], 'One')],
    lists: [{ id: ids[1], name: 'Selected list', description: null, item_ids: [ids[0]] }] })
  await screen.findByText(/Backup parsed/)
  fireEvent.click(screen.getByRole('checkbox', { name: 'Restore list Selected list' }))
  fireEvent.click(screen.getByRole('button', { name: 'Restore selected items and lists' }))
}

it.each([
  ['negative', { completed: -1 }], ['fractional', { completed: 0.5 }], ['missing', { completed: undefined }],
  ['sum above selected', { completed: 2 }], ['sum below selected', { completed: 0 }],
  ['contradictory attempted', { attempted: 0 }], ['failed', { completed: 0, failed: 1 }],
  ['unresolved', { completed: 0, unresolved: 1 }], ['not attempted', { completed: 0, attempted: 0, notAttempted: 1 }],
])('keeps malformed %s membership response incomplete despite valid lists and success:true', async (_name, patch) => {
  const response = collectionResponse()
  Object.assign(response.operations!.memberships, patch)
  await beginCollectionRestore(response)
  await screen.findByText(/Restore result could not be confirmed/)
  expect(screen.getByTestId('restore-result').getAttribute('data-status')).toBe('incomplete')
  expect(screen.getByTestId('restore-result').className).not.toContain('emerald')
  expect(screen.getByText(/Memberships: selected 1. Attempted 1. Unresolved 1. Not attempted 0./)).toBeTruthy()
})

it('accepts fully validated collection success', async () => {
  await beginCollectionRestore(collectionResponse())
  await waitFor(() => expect(screen.getByTestId('restore-result').getAttribute('data-status')).toBe('success'))
})

it('stays incomplete after first history batch succeeds until the second batch completes', async () => {
  let complete!: (value: HistoryRestoreResult) => void
  actions.history.mockResolvedValueOnce({ success: true, error: null, restored: 500, skipped: 0, failed: 0 })
  actions.history.mockImplementationOnce(() => new Promise(resolve => { complete = resolve }))
  await beginRestore(501)
  await waitFor(() => expect(actions.history).toHaveBeenCalledTimes(2))
  expect(screen.getByTestId('restore-result').getAttribute('data-status')).toBe('incomplete')
  await act(async () => complete({ success: true, error: null, restored: 1, skipped: 0, failed: 0 }))
  await waitFor(() => expect(screen.getByTestId('restore-result').getAttribute('data-status')).toBe('success'))
})
