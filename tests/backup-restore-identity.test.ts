import { beforeEach, expect, it, vi } from 'vitest'
import type { VaultExportItem } from '../lib/backup'

const db = vi.hoisted(() => ({
  owner: '11111111-1111-4111-8111-111111111111' as string | null,
  tables: {} as Record<string, Record<string, unknown>[]>,
  loseReply: '', fail: '', writes: [] as string[],
  fault: null as { table: string; occurrence: number; afterCommit: boolean } | null,
}))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('../lib/auth/dal', () => ({
  getCurrentUser: async () => db.owner ? { id: db.owner, accessToken: 'synthetic' } : null,
  requireCurrentUser: async () => ({ id: db.owner, accessToken: 'synthetic' }),
}))
vi.mock('../lib/data/items', () => ({ getItemsForBackupExport: vi.fn() }))
vi.mock('../lib/data/backup-history', () => ({ getHistoryForBackupExport: vi.fn() }))
vi.mock('../lib/data/backup-collections', () => ({ getCollectionsForBackupExport: vi.fn() }))
vi.mock('../lib/data/backup-items', () => ({
  readAllOwnedBackupItems: async (_c: unknown, owner: string) => ({ data: db.tables.items.filter(row => row.user_id === owner), error: null }),
  readAllOwnedBackupRows: async (_c: unknown, owner: string, _fields: string, table: string, filters?: { listId?: string }) => ({
    data: db.tables[table].filter(row => row.user_id === owner && (!filters?.listId || row.list_id === filters.listId)), error: null,
  }),
}))
vi.mock('../lib/supabase/server', () => ({ createSupabaseServerClient: () => ({
  from: (table: string) => {
    const write = (input: Record<string, unknown> | Record<string, unknown>[], upsert = false) => {
      const run = async () => {
        db.writes.push(table)
        const fault = db.fault?.table === table && db.writes.filter(t => t === table).length === db.fault.occurrence ? db.fault : null
        if (fault && !fault.afterCommit) { db.fault = null; throw Error('Synthetic interruption before commit') }
        if (db.fail === table) { db.fail = ''; return { data: null, error: { code: '23503' } } }
        const added = []
        for (const row of Array.isArray(input) ? input : [input]) {
          if (row.user_id !== db.owner) throw Error('Owner boundary violated')
          const existing = db.tables[table].find(old => table === 'list_items'
            ? old.list_id === row.list_id && old.item_id === row.item_id : old.id === row.id)
          if (existing && !upsert) return { data: null, error: { code: '23505' } }
          if (!existing) { const saved = { ...row }; db.tables[table].push(saved); added.push(saved) }
        }
        if (fault?.afterCommit || db.loseReply === table) { db.loseReply = ''; db.fault = null; throw Error('Synthetic lost acknowledgement') }
        return { data: added, error: null }
      }
      return { select: () => ({ then: (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) => run().then(resolve, reject),
        single: async () => { const r = await run(); return { ...r, data: r.data?.[0] ?? null } } }) }
    }
    return { insert: (row: Record<string, unknown>) => write(row), upsert: (rows: Record<string, unknown>[]) => write(rows, true) }
  },
  rpc: async (_name: string, input: { p_events: Record<string, unknown>[] }) => {
    let restored = 0, skipped = 0
    for (const event of input.p_events) {
      if (!db.tables.items.some(row => row.id === event.item_id && row.user_id === db.owner)) throw Error('Foreign history target')
      if (db.tables.progress_events.some(row => row.id === event.id && row.user_id === db.owner)) skipped++
      else { db.tables.progress_events.push({ ...event, user_id: db.owner }); restored++ }
    }
    if (db.loseReply === 'history') { db.loseReply = ''; throw Error('Lost history acknowledgement') }
    return { data: { restored, skipped }, error: null }
  },
}) }))
import { restoreBackupItemsAction } from '../app/actions/backup'
import { restoreBackupCollectionsAction } from '../app/actions/backup-collections'
import { restoreBackupHistoryAction } from '../app/actions/backup-history'
import { createBackupPayload, extractBackupItems, recordToVaultExportItem } from '../lib/backup'
import type { CollectionRestoreResult } from '../app/actions/backup-collections'

const a = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const b = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const listId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const source = '22222222-2222-4222-8222-222222222222'
const items = () => [a, b].map((id, i) => recordToVaultExportItem({ id, title: 'Same title', type: 'Book', status: 'Reading',
  notes: `edition ${i}`, rating: i + 3, progress: i + 1, created_at: '2020-01-01T00:00:00Z' }))
const list = () => ({ id: listId, name: 'Two editions', description: 'Exact', item_ids: [a, b] })
beforeEach(() => {
  db.owner = '11111111-1111-4111-8111-111111111111'
  db.tables = { items: [], lists: [], list_items: [], item_work_links: [], progress_events: [] }
  db.loseReply = ''; db.fail = ''; db.writes = []; db.fault = null
})
it('restores distinct same-title UUIDs with exact notes/ratings, then replays across requests without writes', async () => {
  expect(await restoreBackupItemsAction(items())).toMatchObject({ restored: 2, skipped: 0, alreadyRestored: 0, conflicted: 0, success: true })
  expect(db.tables.items.map(row => [row.id, row.notes, row.rating])).toEqual([[a, 'edition 0', 3], [b, 'edition 1', 4]])
  db.tables.items[0].notes = 'New owner edit'
  const before = db.writes.length
  expect(await restoreBackupItemsAction(items())).toMatchObject({ restored: 0, alreadyRestored: 2, skipped: 0, success: true })
  expect(db.writes.length).toBe(before)
  expect(db.tables.items[0].notes).toBe('New owner edit')
})
it('restores explicit manga volume progress and does not overwrite it on replay or omitted legacy data', async () => {
  const withVolumes = [{ ...items()[0], type: 'Manga', volume_progress: 4 }]
  expect(await restoreBackupItemsAction(withVolumes)).toMatchObject({ restored: 1, success: true })
  expect(db.tables.items[0]).toHaveProperty('volume_progress', 4)
  const before = db.writes.length
  expect(await restoreBackupItemsAction([{ ...withVolumes[0], volume_progress: 8 }])).toMatchObject({ alreadyRestored: 1, success: true })
  expect(await restoreBackupItemsAction([items()[0]])).toMatchObject({ alreadyRestored: 1, success: true })
  expect(db.writes.length).toBe(before)
  expect(db.tables.items[0]).toHaveProperty('volume_progress', 4)
})
it('preserves different provider IDs and also distinct personal records sharing a provider ID', async () => {
  const rows = items().map((item, i) => ({ ...item, external_source: 'anilist', external_id: String(i + 1) }))
  expect((await restoreBackupItemsAction(rows)).restored).toBe(2)
  db.tables.items = []
  expect((await restoreBackupItemsAction(rows.map(row => ({ ...row, external_id: '1' })))).restored).toBe(2)
})
it('reports ambiguous old random-ID targets as conflicts, never guesses or declares success', async () => {
  db.tables.items = items().map((row, i) => ({ ...row, id: i ? listId : source, user_id: db.owner }))
  expect(await restoreBackupItemsAction(items())).toMatchObject({ success: false, restored: 0, conflicted: 2, skipped: 0, failed: 0 })
  expect(db.writes).toEqual([])
})
it('recovers after commit with lost item reply and after an ordinary failed insert', async () => {
  db.loseReply = 'items'
  expect(await restoreBackupItemsAction(items())).toMatchObject({ success: false, failed: 1, restored: 1 })
  expect(await restoreBackupItemsAction(items())).toMatchObject({ success: true, alreadyRestored: 2, restored: 0 })
  db.tables.items = []; db.fail = 'items'
  expect(await restoreBackupItemsAction(items())).toMatchObject({ failed: 1, restored: 1, success: false })
  expect(await restoreBackupItemsAction(items())).toMatchObject({ restored: 1, alreadyRestored: 1, success: true })
})
it('keeps distinct memberships and repairs partial list creation/membership failures on retry', async () => {
  db.fail = 'list_items'
  expect(await restoreBackupCollectionsAction({ items: items(), lists: [list()] })).toMatchObject({ success: false, listsRestored: 1, membershipsFailed: 2 })
  expect(await restoreBackupCollectionsAction({ items: items(), lists: [list()] })).toMatchObject({ success: true, listsAlreadyRestored: 1, membershipsRestored: 2, alreadyRestored: 2 })
  expect(db.tables.list_items.map(row => row.item_id)).toEqual([a, b])
  expect(await restoreBackupCollectionsAction({ items: items(), lists: [list()] })).toMatchObject({ success: true, membershipsAlreadyRestored: 2, membershipsRestored: 0 })
})
it('lost list acknowledgement does not create another list on retry; equal names are not identity', async () => {
  db.loseReply = 'lists'
  expect((await restoreBackupCollectionsAction({ items: items(), lists: [list()] })).success).toBe(false)
  expect((await restoreBackupCollectionsAction({ items: items(), lists: [list()] })).success).toBe(true)
  expect(db.tables.lists).toHaveLength(1)
  expect((await restoreBackupCollectionsAction({ items: items(), lists: [list(), { ...list(), id: source }] })).success).toBe(true)
  expect(db.tables.lists).toHaveLength(2)
})
it('preserves history references for both same-title records and exact replays', async () => {
  await restoreBackupItemsAction(items())
  const events = [a, b].map((id, i) => ({ id: i ? source : listId, user_id: source, item_id: id, media_type: 'Book', from_progress: 0, to_progress: i + 1, occurred_at: '2020-01-01T00:00:00Z' }))
  const input = { sourceUserId: source, items: items(), events }
  expect(await restoreBackupHistoryAction(input)).toMatchObject({ success: true, restored: 2 })
  expect(db.tables.progress_events.map(row => [row.item_id, row.to_progress])).toEqual([[a, 1], [b, 2]])
  expect(await restoreBackupHistoryAction(input)).toMatchObject({ restored: 0, skipped: 2, success: true })
  db.tables.items = db.tables.items.filter(row => row.id !== b)
  expect(await restoreBackupHistoryAction(input)).toMatchObject({ success: false, failed: 0, notAttempted: 2 })
  expect(db.tables.progress_events).toHaveLength(2)
})
it('accepts exported v1/v2/v3 identities without format changes and rejects missing/repeated legacy IDs', async () => {
  const history = { source_user_id: source, progress_events: [] }
  for (const payload of [createBackupPayload(items()), createBackupPayload(items(), [list()]), createBackupPayload(items(), [list()], 'private-backup', history)]) {
    expect((await restoreBackupItemsAction(extractBackupItems(payload) as VaultExportItem[])).success).toBe(true)
  }
  for (const id of ['', 'legacy-label']) expect(await restoreBackupItemsAction([{ ...items()[0], id }])).toMatchObject({ conflicted: 1, success: false })
  expect(await restoreBackupItemsAction([items()[0], items()[0]])).toMatchObject({ conflicted: 1, success: false })
})
it('does not read/modify foreign UUID collisions or accept backup-supplied ownership; denies guests', async () => {
  db.tables.items.push({ ...items()[0], user_id: source })
  expect(await restoreBackupItemsAction([items()[0]])).toMatchObject({ conflicted: 1, success: false })
  expect(db.tables.items[0].user_id).toBe(source)
  expect((await restoreBackupItemsAction([{ ...items()[1], user_id: source } as VaultExportItem])).success).toBe(true)
  expect(db.tables.items[1].user_id).toBe(db.owner)
  db.owner = null; db.writes = []
  expect((await restoreBackupItemsAction(items())).success).toBe(false)
  expect(db.writes).toEqual([])
})
it('persists and repairs work linkage with the source UUID, never merges two source IDs by work', async () => {
  const linked = { ...items()[0], work_identity: { source: 'wikidata' as const, id: 'Q42', mediaType: 'Book' as const } }
  db.fail = 'item_work_links'
  expect(await restoreBackupItemsAction([linked])).toMatchObject({ failed: 1, success: false })
  expect(db.tables.items).toHaveLength(1)
  expect(await restoreBackupItemsAction([linked])).toMatchObject({ alreadyRestored: 1, success: true })
  expect(db.tables.item_work_links[0].item_id).toBe(a)
  expect(await restoreBackupItemsAction([{ ...linked, id: b }])).toMatchObject({ conflicted: 1, success: false })
  expect(db.tables.items).toHaveLength(1)
})

it('retries a committed history batch after a lost acknowledgement without mixing items', async () => {
  await restoreBackupItemsAction(items())
  const events = [a, b].map((id, i) => ({ id: i ? source : listId, user_id: source, item_id: id, media_type: 'Book', from_progress: 0, to_progress: i + 1, occurred_at: '2020-01-01T00:00:00Z' }))
  const input = {sourceUserId:source,items:items(),events}
  db.loseReply = 'history'
  expect(await restoreBackupHistoryAction(input)).toMatchObject({success:false,failed:0,unresolved:2})
  expect(await restoreBackupHistoryAction(input)).toMatchObject({success:true,restored:0,skipped:2})
  expect(db.tables.progress_events.map(row=>row.item_id)).toEqual([a,b])
})
it('does not link history to an unrelated same-provider or same-title owned item', async () => {
  db.tables.items.push({...items()[0],id:source,user_id:db.owner})
  const event={id:listId,user_id:source,item_id:a,media_type:'Book',from_progress:0,to_progress:1,occurred_at:'2020-01-01T00:00:00Z'}
  expect(await restoreBackupHistoryAction({sourceUserId:source,items:[items()[0]],events:[event]})).toMatchObject({success:false,failed:0,notAttempted:1})
  expect(db.tables.progress_events).toEqual([])
})

function expectReconciled(result: CollectionRestoreResult) {
  const operations = result.operations!
  for (const counts of Object.values(operations)) {
    expect(counts.selected).toBe(counts.completed + counts.failed + counts.unresolved + counts.notAttempted + counts.skipped)
    expect(counts.attempted).toBe(counts.completed + counts.failed + counts.unresolved)
  }
  expect(operations.lists.completed).toBe(result.listsRestored + result.listsAlreadyRestored)
  expect(operations.memberships.completed).toBe(result.membershipsRestored + result.membershipsAlreadyRestored)
  expect(operations.lists.failed).toBe(result.listsFailed)
  expect(operations.memberships.failed).toBe(result.membershipsFailed)
}

it.each([
  ['lists', false], ['lists', true], ['list_items', false], ['list_items', true],
] as const)('accounts for %s interruption (after commit=%s), then retries without duplicate records', async (table, afterCommit) => {
  const lists = [list(), { ...list(), id: source, name: 'Second list' }]
  db.fault = { table, occurrence: 1, afterCommit }
  const first = await restoreBackupCollectionsAction({ items: items(), lists })
  expectReconciled(first)
  expect(first).toMatchObject({ success: false, listsFailed: 0, membershipsFailed: 0 })
  if (table === 'lists') {
    expect(first.operations).toMatchObject({
      lists: { selected: 2, attempted: 1, completed: 0, unresolved: 1, notAttempted: 1 },
      memberships: { selected: 4, attempted: 0, unresolved: 0, notAttempted: 4 },
    })
    expect(db.tables.lists).toHaveLength(afterCommit ? 1 : 0)
  } else {
    expect(first.operations).toMatchObject({
      lists: { selected: 2, attempted: 1, completed: 1, unresolved: 0, notAttempted: 1 },
      memberships: { selected: 4, attempted: 2, completed: 0, unresolved: 2, notAttempted: 2 },
    })
    expect(db.tables.list_items).toHaveLength(afterCommit ? 2 : 0)
  }
  expect(first.warnings.join(' ')).toContain('Unresolved operations may have saved')
  const retried = await restoreBackupCollectionsAction({ items: items(), lists })
  expectReconciled(retried)
  expect(retried).toMatchObject({ success: true })
  expect(db.tables.items).toHaveLength(2)
  expect(db.tables.lists).toHaveLength(2)
  expect(db.tables.list_items).toHaveLength(4)
  const repeat = await restoreBackupCollectionsAction({ items: items(), lists })
  expectReconciled(repeat)
  expect(repeat).toMatchObject({ success: true, alreadyRestored: 2, listsAlreadyRestored: 2, membershipsAlreadyRestored: 4,
    listsRestored: 0, membershipsRestored: 0 })
  expect(db.tables.list_items).toHaveLength(4)
})

it.each(['lists', 'list_items'])('preserves partial list and membership completion before a later %s interruption', async table => {
  const lists = [list(), { ...list(), id: source, name: 'Second' }, { ...list(), id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', name: 'Third' }]
  db.fault = { table, occurrence: 2, afterCommit: true }
  const result = await restoreBackupCollectionsAction({ items: items(), lists })
  expectReconciled(result)
  expect(result).toMatchObject({ success: false, membershipsRestored: 2, listsFailed: 0, membershipsFailed: 0 })
  expect(result.operations).toMatchObject(table === 'lists' ? {
    lists: { selected: 3, completed: 1, unresolved: 1, notAttempted: 1 },
    memberships: { selected: 6, completed: 2, unresolved: 0, notAttempted: 4 },
  } : {
    lists: { selected: 3, completed: 2, unresolved: 0, notAttempted: 1 },
    memberships: { selected: 6, completed: 2, unresolved: 2, notAttempted: 2 },
  })
  expect((await restoreBackupCollectionsAction({ items: items(), lists })).success).toBe(true)
  expect(db.tables.lists).toHaveLength(3)
  expect(db.tables.list_items).toHaveLength(6)
})

it('reports confirmed list rejection separately from memberships that were never attempted', async () => {
  db.fail = 'lists'
  const result = await restoreBackupCollectionsAction({ items: items(), lists: [list()] })
  expectReconciled(result)
  expect(result).toMatchObject({ success: false, listsFailed: 1, membershipsFailed: 0,
    operations: { lists: { failed: 1, unresolved: 0 }, memberships: { attempted: 0, notAttempted: 2 } } })
})
