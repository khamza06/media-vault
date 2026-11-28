'use server'

import { revalidatePath } from 'next/cache'
import { getCurrentUser } from '../../lib/auth/dal'
import { createSupabaseServerClient } from '../../lib/supabase/server'
import { readAllOwnedBackupItems } from '../../lib/data/backup-items'
import { mapBackupItemIds, MAX_BACKUP_RESTORE_BYTES, MAX_BACKUP_RESTORE_ITEMS } from '../../lib/backup-collections'
import { MAX_HISTORY_BATCH, parseBackupHistory, type VaultExportProgressEvent } from '../../lib/backup-history'
import type { VaultExportItem } from '../../lib/backup'
import { isConfirmedRestoreRejection } from '../../lib/backup-restore-reporting'

type HistoryItemReference = Pick<VaultExportItem, 'id' | 'title' | 'type' | 'external_source' | 'external_id' | 'work_identity'>
export type HistoryRestoreResult = { restored: number; skipped: number; failed: number; unresolved?: number; notAttempted?: number; error: string | null; success: boolean }

export async function restoreBackupHistoryAction(input: {
  sourceUserId: string; items: HistoryItemReference[]; events: VaultExportProgressEvent[]
}): Promise<HistoryRestoreResult> {
  const selected = Array.isArray(input?.events) ? input.events.length : 0
  const result: HistoryRestoreResult = { restored: 0, skipped: 0, failed: 0, unresolved: 0, notAttempted: selected, error: null, success: false }
  let writeAttempted = false
  try {
    const user = await getCurrentUser()
    if (!user) return { ...result, error: 'Please sign in before restoring progress history.' }
    if (!input || !Array.isArray(input.items) || !Array.isArray(input.events) || input.items.length > MAX_BACKUP_RESTORE_ITEMS ||
      input.events.length > MAX_HISTORY_BATCH || new TextEncoder().encode(JSON.stringify(input)).byteLength > MAX_BACKUP_RESTORE_BYTES) {
      return { ...result, error: 'History selection is too large or invalid. Restore in smaller batches.' }
    }
    const parsed = parseBackupHistory({ app: 'Media Vault', version: 3, items: input.items, lists: [],
      history: { source_user_id: input.sourceUserId, progress_events: input.events } })
    if (parsed.error || !parsed.history) return { ...result, error: parsed.error ?? 'Invalid progress history.' }
    if (!parsed.history.progress_events.length) return { ...result, success: true }

    const supabase = createSupabaseServerClient(user.accessToken)
    const owned = await readAllOwnedBackupItems<HistoryItemReference>(supabase, user.id, 'id, title, type, external_source, external_id')
    if (owned.error) return { ...result, error: 'Could not verify owned history targets. No history was restored.' }
    const mapping = mapBackupItemIds(input.items, owned.data ?? [])
    const events = parsed.history.progress_events.map(event => ({
      id: event.id, item_id: mapping.get(event.item_id), media_type: event.media_type,
      from_progress: event.from_progress, to_progress: event.to_progress, occurred_at: event.occurred_at,
    }))
    // Do not silently attach ambiguous identities or discard an event on a partial map.
    if (events.some(event => !event.item_id)) return { ...result,
      error: 'Some history items could not be mapped uniquely to your vault. No history was restored.' }
    writeAttempted = true
    result.notAttempted = 0
    const saved = await supabase.rpc('restore_progress_events', { p_events: events })
    if (saved.error) return { ...result, failed: isConfirmedRestoreRejection(saved.error) ? events.length : 0,
      unresolved: isConfirmedRestoreRejection(saved.error) ? 0 : events.length,
      error: 'Progress history restore was rejected or unavailable. Check the history migration and event identities before retrying.' }
    const counts = saved.data as { restored?: unknown; skipped?: unknown } | null
    if (!counts || !Number.isInteger(counts.restored) || !Number.isInteger(counts.skipped) ||
      Number(counts.restored) < 0 || Number(counts.skipped) < 0 || Number(counts.restored) + Number(counts.skipped) !== events.length) {
      return { ...result, failed: 0, unresolved: events.length, error: 'History result could not be confirmed. Refresh and retry; exact events are duplicate-safe.' }
    }
    result.restored = Number(counts.restored)
    result.skipped = Number(counts.skipped)
    result.failed = 0
    result.success = true
    if (result.restored) {
      try { for (const path of ['/', '/backup', '/stats', '/summary']) revalidatePath(path) }
      catch { /* A cache failure must not disguise a committed history batch. */ }
    }
    return result
  } catch {
    return { ...result, failed: 0, unresolved: writeAttempted ? selected : 0,
      error: writeAttempted
        ? 'History restore was interrupted. Some events may have saved. Refresh and retry; existing events are never overwritten.'
        : 'History restore was not started. Could not verify access or owned targets. Check your connection and retry.' }
  }
}
