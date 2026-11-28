'use server'

import { revalidatePath } from 'next/cache'
import { getCurrentUser } from '../../lib/auth/dal'
import { getBackupTrackingError, type VaultExportItem } from '../../lib/backup'
import {
  mapBackupItemIds, normalizeBackupName, parseBackupCollections, planBackupMemberships,
  MAX_BACKUP_RESTORE_BYTES, MAX_BACKUP_RESTORE_ITEMS, MAX_BACKUP_RESTORE_LINKS, MAX_BACKUP_RESTORE_LISTS,
  type VaultExportList,
} from '../../lib/backup-collections'
import { readAllOwnedBackupItems, readAllOwnedBackupRows } from '../../lib/data/backup-items'
import { getAllowedStatuses, mediaTypes, type MediaType } from '../../lib/media'
import { createSupabaseServerClient } from '../../lib/supabase/server'
import { restoreBackupItemsAction } from './backup'
import type { IndependentWorkIdentity } from '../../lib/independent-work'
import { countRestoreOperations, isConfirmedRestoreRejection, type RestoreOperationCounts, type RestoreOperationState } from '../../lib/backup-restore-reporting'

type ItemResult = Awaited<ReturnType<typeof restoreBackupItemsAction>>
export type CollectionRestoreResult = ItemResult & {
  listsRestored: number; listsSkipped: number; listsFailed: number
  listsAlreadyRestored: number; membershipsAlreadyRestored: number
  membershipsRestored: number; membershipsSkipped: number; membershipsFailed: number
  warnings: string[]
  operations?: { lists: RestoreOperationCounts; memberships: RestoreOperationCounts }
}
type OwnedItem = { id: string; title: string; type: string; external_source?: string | null; external_id?: string | null; work_identity?: IndependentWorkIdentity }

function emptyResult(): CollectionRestoreResult {
  return { alreadyRestored: 0, conflicted: 0, listsAlreadyRestored: 0, membershipsAlreadyRestored: 0, error: null, failed: 0, invalid: 0, restored: 0, skipped: 0, success: false, usedExternalIdColumns: true,
    listsRestored: 0, listsSkipped: 0, listsFailed: 0, membershipsRestored: 0, membershipsSkipped: 0, membershipsFailed: 0, warnings: [] }
}

export async function restoreBackupCollectionsAction(input: { items: VaultExportItem[]; lists: VaultExportList[] }): Promise<CollectionRestoreResult> {
  const result = emptyResult()
  const changedListIds: string[] = []
  const listStates = new Map<string, RestoreOperationState>()
  const membershipStates = new Map<string, Map<string, RestoreOperationState>>()
  function finish(error: string | null, success = false): CollectionRestoreResult {
    const lists = countRestoreOperations(listStates.values())
    const memberships = countRestoreOperations([...membershipStates.values()].flatMap(states => [...states.values()]))
    result.operations = { lists, memberships }
    result.listsFailed = lists.failed
    result.listsSkipped = lists.skipped
    result.membershipsFailed = memberships.failed
    result.membershipsSkipped = memberships.skipped
    result.success = success && [lists, memberships].every(counts => counts.failed + counts.unresolved + counts.notAttempted === 0) && result.conflicted === 0
    result.error = error
    if (memberships.skipped) result.warnings.push('Links to unselected items were skipped by selection policy.')
    if (lists.failed + memberships.failed + lists.unresolved + memberships.unresolved + lists.notAttempted + memberships.notAttempted) {
      result.warnings.push('Restore is incomplete. Unresolved operations may have saved; not-attempted operations were not started. Refresh and retry the same selection using original UUIDs.')
    }
    return result
  }
  try {
    if (!input || !Array.isArray(input.items) || !Array.isArray(input.lists) || (!input.items.length && !input.lists.length)) {
      return finish('Select items or lists to restore.')
    }
    if (input.items.length > MAX_BACKUP_RESTORE_ITEMS || input.lists.length > MAX_BACKUP_RESTORE_LISTS ||
      new TextEncoder().encode(JSON.stringify(input)).byteLength > MAX_BACKUP_RESTORE_BYTES) {
      return finish('Selection is too large. Choose fewer items/lists and restore in smaller groups.')
    }
    const parsed = parseBackupCollections({ ...input, app: 'Media Vault', version: 2 }, false)
    if (parsed.error) return finish(parsed.error)
    for (const list of parsed.lists) {
      listStates.set(list.id, 'notAttempted')
      membershipStates.set(list.id, new Map(list.item_ids.map(id => [id, 'notAttempted'])))
    }
    const linksCount = parsed.lists.reduce((sum, list) => sum + list.item_ids.length, 0)
    if (linksCount > MAX_BACKUP_RESTORE_LINKS) return finish('Select fewer lists: at most 20,000 membership references per restore.')
    // Selection accounting uses only validated input, independently of auth.
    // No owner lookup or write is permitted until authentication succeeds.
    let user
    try { user = await getCurrentUser() }
    catch { return finish('Could not verify your session. No restore operations were started. Please sign in and retry.') }
    if (!user) return finish('Please sign in before restoring a backup.')
    const supabase = createSupabaseServerClient(user.accessToken)
    const existingLists = parsed.lists.length ? await readAllOwnedBackupRows<{ id: string; name: string }>(supabase, user.id, 'id, name', 'lists') : { data: [], error: null }
    if (existingLists.error) return finish('Could not check your lists. Check the Lists setup before restoring. Nothing was restored.')

    // Keep the established, independently validated item restore path.
    if (input.items.length) {
      Object.assign(result, await restoreBackupItemsAction(input.items))
      if (!result.success) {
        result.warnings.push('List restore was not started. Review item results and refresh your vault before retrying.')
        return finish(result.error)
      }
    }
    if (!parsed.lists.length) return finish(null, true)
    let itemIds = new Map<string, string>()
    if (input.items.length && linksCount) {
      const fields = result.usedExternalIdColumns ? 'id, title, type, external_source, external_id' : 'id, title, type'
      const owned = await readAllOwnedBackupItems<OwnedItem>(supabase, user.id, fields)
      if (owned.error) return finish('Items were processed, but list item mapping could not be checked. No lists were restored.')
      const valid = input.items.filter((item) => !getBackupTrackingError(item) && typeof item.title === 'string' && item.title.trim() &&
        mediaTypes.includes(item.type as MediaType) && getAllowedStatuses(item.type).includes(item.status as ReturnType<typeof getAllowedStatuses>[number]))
      itemIds = mapBackupItemIds(valid, owned.data ?? [])
      if (valid.some(item => !itemIds.has(item.id))) {
        result.conflicted++
        return finish('Some selected source UUIDs have no owned target. No lists were restored.')
      }
    }
    const existingIds = new Set((existingLists.data ?? []).map(list => list.id))
    const selectedListIds = new Set(parsed.lists.map(list => list.id))
    for (const list of parsed.lists) {
      if (!existingIds.has(list.id) && (existingLists.data ?? []).some(row =>
        !selectedListIds.has(row.id) && normalizeBackupName(row.name) === normalizeBackupName(list.name))) {
        result.conflicted++; listStates.set(list.id, 'failed'); continue
      }
      const plan = planBackupMemberships(list, itemIds)
      // Omitted items are an explicit selection policy, never a guessed mapping.
      const members = membershipStates.get(list.id)!
      for (const id of list.item_ids) if (!itemIds.has(id)) members.set(id, 'skipped')
      const listId = list.id
      if (existingIds.has(listId)) { result.listsAlreadyRestored++; listStates.set(listId, 'completed') }
      else {
        listStates.set(listId, 'unresolved')
        changedListIds.push(listId) // A lost response can still follow a committed insert.
        const created = await supabase.from('lists').insert({ id: listId, name: list.name, description: list.description, user_id: user.id, is_public: false, slug: null }).select('id').single()
        if (created.error || created.data?.id !== listId) {
          if (isConfirmedRestoreRejection(created.error)) listStates.set(listId, 'failed')
          if (created.error?.code === '23505') result.conflicted++
          continue
        }
        existingIds.add(listId)
        result.listsRestored++
        listStates.set(listId, 'completed')
      }
      if (!changedListIds.includes(listId)) changedListIds.push(listId)
      const before = await readAllOwnedBackupRows<{ id: string; item_id: string }>(supabase, user.id, 'id, item_id', 'list_items', { listId })
      if (before.error) continue // No membership writes started; the list remains confirmed.
      const present = new Set((before.data ?? []).map(row => row.item_id))
      result.membershipsAlreadyRestored += plan.itemIds.filter(id => present.has(id)).length
      for (const id of plan.itemIds) if (present.has(id)) members.set(id, 'completed')
      const missing = plan.itemIds.filter(id => !present.has(id))
      for (let start = 0; start < missing.length; start += 500) {
        const ids = missing.slice(start, start + 500)
        const rows = ids.map((itemId) => ({ list_id: listId, item_id: itemId, user_id: user.id }))
        for (const id of ids) members.set(id, 'unresolved')
        const added = await supabase.from('list_items').upsert(rows, { onConflict: 'list_id,item_id', ignoreDuplicates: true }).select('item_id')
        if (added.error) {
          if (isConfirmedRestoreRejection(added.error)) for (const id of ids) members.set(id, 'failed')
          continue
        }
        // Re-read after INSERT ON CONFLICT DO NOTHING: concurrent/retried
        // links may not appear in RETURNING, but must exist before success.
        const after = await readAllOwnedBackupRows<{ id: string; item_id: string }>(supabase, user.id, 'id, item_id', 'list_items', { listId })
        if (after.error) continue // Write may have committed; no confirmation is available.
        const confirmed = new Set((after.data ?? []).map(row => row.item_id))
        result.membershipsRestored += ids.filter(id => confirmed.has(id)).length
        for (const id of ids) members.set(id, confirmed.has(id) ? 'completed' : 'failed')
      }
    }
    const incomplete = [...listStates.values(), ...[...membershipStates.values()].flatMap(states => [...states.values()])]
      .some(state => state !== 'completed' && state !== 'skipped')
    return finish(incomplete || result.conflicted ? 'Some lists or memberships could not be confirmed. Successfully restored items/lists remain in your vault.' : null, true)
  } catch {
    return finish('Connection interrupted. Some changes may have saved. Refresh and review your vault and lists before retrying.')
  } finally {
    if (changedListIds.length) {
      try {
        for (const path of ['/', '/backup', '/lists', ...changedListIds.map((id) => `/lists/${id}`)]) revalidatePath(path)
      } catch { console.warn('Backup lists saved, but view invalidation was unavailable.') }
    }
  }
}
