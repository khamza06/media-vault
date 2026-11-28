import { describe, expect, it } from 'vitest'
import { restoreHistoryBatches, unconfirmedCollectionRestoreResult, validateCollectionRestoreResult } from '../lib/backup-restore-reporting'
import type { CollectionRestoreResult } from '../app/actions/backup-collections'
import type { VaultExportProgressEvent } from '../lib/backup-history'

const selected = { items: 1, lists: 1, memberships: 2 }
const counts = (selected: number) => ({ selected, attempted: selected, completed: selected, failed: 0, unresolved: 0, notAttempted: 0, skipped: 0 })
function success(): CollectionRestoreResult {
  return { success: true, error: null, restored: 1, alreadyRestored: 0, conflicted: 0, skipped: 0, failed: 0, invalid: 0,
    usedExternalIdColumns: true, listsRestored: 1, listsAlreadyRestored: 0, listsSkipped: 0, listsFailed: 0,
    membershipsRestored: 2, membershipsAlreadyRestored: 0, membershipsSkipped: 0, membershipsFailed: 0,
    warnings: [], operations: { lists: counts(1), memberships: counts(2) } }
}
const events: VaultExportProgressEvent[] = Array.from({ length: 501 }, (_, i) => ({
  id: `${i.toString(16).padStart(8, '0')}-1111-4111-8111-111111111111`, user_id: 'source', item_id: 'item',
  media_type: 'Anime', from_progress: 0, to_progress: 1, occurred_at: '2025-01-01T00:00:00Z',
}))

describe('collection result contract', () => {
  it('accepts fully successful and already restored logical operations', () => {
    expect(validateCollectionRestoreResult(success(), selected)?.success).toBe(true)
    const replay = { ...success(), restored: 0, alreadyRestored: 1, listsRestored: 0, listsAlreadyRestored: 1,
      membershipsRestored: 0, membershipsAlreadyRestored: 2 }
    expect(validateCollectionRestoreResult(replay, selected)?.success).toBe(true)
  })

  it.each([
    ['negative', { completed: -1 }], ['fractional', { completed: 0.5 }], ['infinite', { completed: Infinity }],
    ['NaN', { completed: NaN }], ['missing', { completed: undefined }], ['above selected', { completed: 3 }],
    ['below selected', { completed: 1 }], ['contradictory attempted', { attempted: 1 }],
    ['wrong selected', { selected: 3 }], ['failed', { completed: 1, failed: 1 }],
    ['unresolved', { completed: 1, unresolved: 1 }], ['notAttempted', { completed: 1, attempted: 1, notAttempted: 1 }],
  ])('rejects valid lists with %s memberships despite success:true', (_name, patch) => {
    const value = success()
    Object.assign(value.operations!.memberships, patch)
    expect(validateCollectionRestoreResult(value, selected)).toBeNull()
  })

  it('rejects missing list fields, contradictory item failure and legacy failed membership', () => {
    const value = success()
    expect(validateCollectionRestoreResult({ ...value, listsRestored: undefined }, selected)).toBeNull()
    expect(validateCollectionRestoreResult({ ...value, failed: 1 }, selected)).toBeNull()
    expect(validateCollectionRestoreResult({ ...value, error: 'failed' }, selected)).toBeNull()
    expect(validateCollectionRestoreResult({ ...value, operations: undefined, membershipsFailed: 1 }, selected)).toBeNull()
    expect(validateCollectionRestoreResult({ ...value, operations: { memberships: value.operations!.memberships } }, selected)).toBeNull()
  })

  it('cross-checks top-level counters and both operation phases', () => {
    const value = success()
    value.operations!.lists = { ...counts(1), completed: 0, failed: 1 }
    expect(validateCollectionRestoreResult(value, selected)).toBeNull()
    expect(validateCollectionRestoreResult({ ...success(), membershipsRestored: 1 }, selected)).toBeNull()
    expect(validateCollectionRestoreResult({ ...success(), success: false }, selected)).toBeNull()
  })

  it.each(['failed', 'unresolved', 'notAttempted'] as const)('rejects success:true with internally reconciled %s work', state => {
    const value = success()
    value.membershipsRestored = 1
    value.membershipsFailed = state === 'failed' ? 1 : 0
    value.operations!.memberships = { ...counts(2), completed: 1, attempted: state === 'notAttempted' ? 1 : 2, [state]: 1 }
    expect(validateCollectionRestoreResult(value, selected)).toBeNull()
    expect(validateCollectionRestoreResult({ ...value, success: false, error: 'incomplete' }, selected)?.success).toBe(false)
  })

  it('accepts legacy success only when all selected operations are acknowledged', () => {
    const legacy = { ...success(), operations: undefined }
    expect(validateCollectionRestoreResult(legacy, selected)?.operations?.memberships).toEqual(counts(2))
    expect(validateCollectionRestoreResult({ ...legacy, membershipsRestored: 1 }, selected)).toBeNull()
    expect(validateCollectionRestoreResult({ ...legacy, success: false, error: 'interrupted' }, selected)).toBeNull()
  })

  it('preserves confirmed list success and membership failure, then accepts repaired retry', () => {
    const partial = { ...success(), success: false, error: 'rejected', membershipsRestored: 0, membershipsFailed: 2 }
    partial.operations!.memberships = { ...counts(2), completed: 0, failed: 2 }
    expect(validateCollectionRestoreResult(partial, selected)).toMatchObject({ success: false, listsRestored: 1, membershipsFailed: 2 })
    expect(validateCollectionRestoreResult(success(), selected)?.success).toBe(true)
  })

  it('represents malformed responses as unresolved without inventing confirmed failures', () => {
    for (const value of [null, {}, { ...success(), operations: null }]) {
      expect(validateCollectionRestoreResult(value, selected)).toBeNull()
      const fallback = unconfirmedCollectionRestoreResult(selected)
      expect(fallback.success).toBe(false)
      for (const c of Object.values(fallback.operations!)) {
        expect(c.selected).toBe(c.completed + c.failed + c.unresolved + c.notAttempted + c.skipped)
        expect(c.attempted).toBe(c.completed + c.failed + c.unresolved)
        expect(c.failed).toBe(0)
        expect(c.unresolved).toBe(c.selected)
      }
    }
  })
})

describe('history logical operation accounting', () => {
  it('excludes 501 exact replay skips from attempted while preserving successful repeat', async () => {
    const batches: number[] = []
    const result = await restoreHistoryBatches(events, async batch => {
      batches.push(batch.length)
      return { success: true, restored: 0, skipped: batch.length, failed: 0, error: null }
    })
    expect(batches).toEqual([500, 1])
    expect(result).toMatchObject({ selected: 501, attempted: 0, restored: 0, skipped: 501, failed: 0, unresolved: 0, notAttempted: 0, success: true })
  })

  it('retains all 501 events as not attempted when the first batch preflight cannot start writes', async () => {
    const result = await restoreHistoryBatches(events, async batch => ({ success: false, restored: 0, skipped: 0, failed: 0,
      notAttempted: batch.length, error: 'No write attempted.' }))
    expect(result).toMatchObject({ selected: 501, attempted: 0, failed: 0, unresolved: 0, notAttempted: 501, success: false })
  })

  it('accounts for a committed batch with lost reply and partial retry using exact skips', async () => {
    const saved = new Set<string>()
    let loseReply = true
    const batch = async (events: VaultExportProgressEvent[]) => {
      const restored = events.filter(e => !saved.has(e.id)).length
      events.forEach(e => saved.add(e.id))
      if (loseReply) { loseReply = false; throw new Error('Lost acknowledgement') }
      return { success: true, restored, skipped: events.length - restored, failed: 0, error: null }
    }
    expect(await restoreHistoryBatches(events, batch)).toMatchObject({ success: false, attempted: 500, unresolved: 500, notAttempted: 1 })
    const retry = await restoreHistoryBatches(events, batch)
    expect(retry).toMatchObject({ success: true, selected: 501, attempted: 1, restored: 1, skipped: 500 })
    expect(saved.size).toBe(501)
    expect(retry.selected).toBe(retry.restored + retry.skipped + retry.failed + retry.unresolved + retry.notAttempted)
    expect(retry.attempted).toBe(retry.restored + retry.failed + retry.unresolved)
  })
})
