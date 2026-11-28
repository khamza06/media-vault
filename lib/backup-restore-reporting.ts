import { MAX_HISTORY_BATCH, type VaultExportProgressEvent } from './backup-history'
import type { CollectionRestoreResult } from '../app/actions/backup-collections'

export type RestoreOperationState = 'completed' | 'failed' | 'unresolved' | 'notAttempted' | 'skipped'
// Counts are logical records, not SQL requests. Completed includes records
// verified as already present; failed includes explicit validation rejections.
// selected = completed + failed + unresolved + notAttempted + skipped.
// attempted = completed + failed + unresolved; these sets never overlap.
// attempted counts logical outcomes, never dispatched requests. notAttempted
// and skipped are excluded. For history, completed is named restored; exact
// replays retain the legacy skipped category and are excluded from attempted.
export type RestoreOperationCounts = {
  selected: number; attempted: number; completed: number; failed: number
  unresolved: number; notAttempted: number; skipped: number
}

export function countRestoreOperations(states: Iterable<RestoreOperationState>): RestoreOperationCounts {
  const counts: RestoreOperationCounts = { selected: 0, attempted: 0, completed: 0, failed: 0, unresolved: 0, notAttempted: 0, skipped: 0 }
  for (const state of states) { counts.selected++; counts[state]++ }
  counts.attempted = counts.completed + counts.failed + counts.unresolved
  return counts
}

type CollectionRestoreSelection = { items: number; lists: number; memberships: number }
function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
function counter(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}
function validOperationCounts(value: unknown, selected: number): value is RestoreOperationCounts {
  if (!record(value)) return false
  const fields = ['selected', 'attempted', 'completed', 'failed', 'unresolved', 'notAttempted', 'skipped'] as const
  if (!fields.every(field => counter(value[field]))) return false
  const counts = value as RestoreOperationCounts
  return counts.selected === selected &&
    counts.selected === counts.completed + counts.failed + counts.unresolved + counts.notAttempted + counts.skipped &&
    counts.attempted === counts.completed + counts.failed + counts.unresolved
}

// Validate against the submitted selection, not a response-supplied total.
// Legacy responses without operations are safe only for fully acknowledged
// success: old failure counters cannot distinguish unresolved/unstarted work.
export function validateCollectionRestoreResult(value: unknown, selected: CollectionRestoreSelection): CollectionRestoreResult | null {
  if (!record(value) || typeof value.success !== 'boolean' ||
    !(value.error === null || typeof value.error === 'string') ||
    typeof value.usedExternalIdColumns !== 'boolean' || !Array.isArray(value.warnings) ||
    !value.warnings.every(warning => typeof warning === 'string')) return null
  const required = ['restored', 'skipped', 'failed', 'invalid', 'listsRestored', 'listsSkipped', 'listsFailed',
    'membershipsRestored', 'membershipsSkipped', 'membershipsFailed'] as const
  if (!required.every(field => counter(value[field]))) return null
  const result = { ...value } as CollectionRestoreResult
  for (const field of ['alreadyRestored', 'conflicted', 'listsAlreadyRestored', 'membershipsAlreadyRestored'] as const) {
    const count = Object.hasOwn(value, field) ? value[field] : 0
    if (!counter(count)) return null
    result[field] = count
  }
  const itemTotal = result.restored + result.alreadyRestored + result.skipped + result.failed + result.invalid + result.conflicted
  if (itemTotal > selected.items) return null
  let operations = value.operations
  if (operations === undefined) {
    if (!result.success || result.listsFailed || result.membershipsFailed ||
      result.listsRestored + result.listsAlreadyRestored + result.listsSkipped !== selected.lists ||
      result.membershipsRestored + result.membershipsAlreadyRestored + result.membershipsSkipped !== selected.memberships) return null
    const legacyCounts = (total: number, completed: number, skipped: number): RestoreOperationCounts => ({
      selected: total, attempted: completed, completed, skipped, failed: 0, unresolved: 0, notAttempted: 0,
    })
    operations = {
      lists: legacyCounts(selected.lists, result.listsRestored + result.listsAlreadyRestored, result.listsSkipped),
      memberships: legacyCounts(selected.memberships, result.membershipsRestored + result.membershipsAlreadyRestored, result.membershipsSkipped),
    }
  }
  if (!record(operations) || !validOperationCounts(operations.lists, selected.lists) ||
    !validOperationCounts(operations.memberships, selected.memberships)) return null
  const { lists, memberships } = operations
  if (lists.completed !== result.listsRestored + result.listsAlreadyRestored || lists.failed !== result.listsFailed || lists.skipped !== result.listsSkipped ||
    memberships.completed !== result.membershipsRestored + result.membershipsAlreadyRestored || memberships.failed !== result.membershipsFailed || memberships.skipped !== result.membershipsSkipped) return null
  const complete = itemTotal === selected.items && result.failed + result.invalid + result.conflicted === 0 &&
    [lists, memberships].every(counts => counts.failed + counts.unresolved + counts.notAttempted === 0)
  if (result.success && (!complete || result.error !== null)) return null
  if (!result.success && complete && result.error === null) return null
  return { ...result, operations: { lists, memberships } }
}

export function unconfirmedCollectionRestoreResult(selected: CollectionRestoreSelection): CollectionRestoreResult {
  const unresolved = (total: number): RestoreOperationCounts => ({
    selected: total, attempted: total, completed: 0, failed: 0, unresolved: total, notAttempted: 0, skipped: 0,
  })
  return {
    success: false, error: 'Restore result could not be confirmed. Some changes may have saved. Refresh and retry the same selection using original UUIDs.',
    restored: 0, alreadyRestored: 0, conflicted: 0, skipped: 0, failed: 0, invalid: 0, usedExternalIdColumns: false,
    listsRestored: 0, listsAlreadyRestored: 0, listsSkipped: 0, listsFailed: 0,
    membershipsRestored: 0, membershipsAlreadyRestored: 0, membershipsSkipped: 0, membershipsFailed: 0,
    warnings: [], operations: { lists: unresolved(selected.lists), memberships: unresolved(selected.memberships) },
  }
}

// Only explicit statement rejections establish failure. Fetch errors, missing
// acknowledgements and connection/transaction-resolution errors may follow commit.
export function isConfirmedRestoreRejection(error: unknown): boolean {
  if (!error || typeof error !== 'object' || !('code' in error) || typeof error.code !== 'string') return false
  return /^(22|23|42|0A)[0-9A-Z]{3}$/.test(error.code) || /^P000[1-4]$/.test(error.code)
}

export type HistoryRestoreSummary = {
  selected: number; attempted: number; restored: number; skipped: number; failed: number
  unresolved: number; notAttempted: number; error: string | null; success: boolean
}

export function pendingHistoryRestore(selected: number): HistoryRestoreSummary {
  return { selected, attempted: 0, restored: 0, skipped: 0, failed: 0, unresolved: 0,
    notAttempted: selected, error: null, success: selected === 0 }
}

export async function restoreHistoryBatches(events: VaultExportProgressEvent[],
  restoreBatch: (batch: VaultExportProgressEvent[]) => Promise<unknown>): Promise<HistoryRestoreSummary> {
  const summary = pendingHistoryRestore(events.length)
  for (let offset = 0; offset < events.length; offset += MAX_HISTORY_BATCH) {
    const batch = events.slice(offset, offset + MAX_HISTORY_BATCH)
    try {
      const value = await restoreBatch(batch)
      const result = value && typeof value === 'object' ? value as Record<string, unknown> : null
      const fields = result ? [result.restored, result.skipped, result.failed, result.unresolved ?? 0, result.notAttempted ?? 0] : []
      const valid = result && typeof result.success === 'boolean' &&
        (result.error === null || typeof result.error === 'string') && fields.length === 5 &&
        fields.every(n => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0) &&
        fields.reduce<number>((sum, n) => sum + Number(n), 0) === batch.length &&
        (!result.success || (result.failed === 0 && (result.unresolved ?? 0) === 0 && (result.notAttempted ?? 0) === 0 && result.error === null))
      if (!valid) throw new Error('Unconfirmed history response')
      summary.restored += Number(result.restored)
      summary.skipped += Number(result.skipped)
      summary.failed += Number(result.failed)
      summary.unresolved += Number(result.unresolved ?? 0)
      summary.notAttempted -= batch.length - Number(result.notAttempted ?? 0)
      if (!result.success) {
        summary.error = typeof result.error === 'string' && result.error ? result.error : 'Progress history restore failed.'
        break
      }
    } catch {
      summary.unresolved += batch.length
      summary.notAttempted -= batch.length
      summary.error = 'History batch outcome is unknown. Some events may have saved. Refresh and retry the same selection.'
      break
    }
  }
  summary.attempted = summary.restored + summary.failed + summary.unresolved
  summary.success = summary.error === null && summary.failed === 0 && summary.unresolved === 0 && summary.notAttempted === 0
  return summary
}
