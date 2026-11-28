import type { VaultExportItem } from './backup'
import type { IndependentWorkIdentity } from './independent-work'

export type VaultExportList = {
  id: string
  name: string
  description: string | null
  item_ids: string[]
}

export const MAX_BACKUP_RESTORE_ITEMS = 2000
export const MAX_BACKUP_RESTORE_LISTS = 100
export const MAX_BACKUP_RESTORE_LINKS = 20000
export const MAX_BACKUP_RESTORE_BYTES = 750000
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
export const isBackupId = (value: unknown): value is string => typeof value === 'string' && uuidPattern.test(value)

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

export function normalizeBackupName(value: string) {
  return value.normalize('NFKC').trim().toLocaleLowerCase('en-US').replace(/\s+/g, ' ')
}

// Files have a complete graph; a selected restore may intentionally omit items.
export function parseBackupCollections(value: unknown, checkReferences = true): {
  lists: VaultExportList[]; error: string | null
} {
  const fail = (error: string) => ({ lists: [], error })
  if (isRecord(value) && isRecord(value.metadata_policy) && value.metadata_policy.scope === 'share-export') return fail('Share exports are not recovery backups.')
  if (!isRecord(value) || (value.version !== 2 && value.version !== 3)) return { lists: [], error: null }
  if (value.app !== 'Media Vault' || !Array.isArray(value.items) || !Array.isArray(value.lists)) {
    return fail('Backup v2 must contain Media Vault items and lists.')
  }
  const itemIds = new Set<string>()
  for (const item of value.items) {
    if (!isRecord(item) || !isBackupId(item.id) || itemIds.has(item.id)) {
      return fail('Backup v2 items need unique valid IDs. No data was restored.')
    }
    itemIds.add(item.id)
  }
  const listIds = new Set<string>()
  const lists: VaultExportList[] = []
  for (const row of value.lists) {
    if (!isRecord(row) || !isBackupId(row.id) || listIds.has(row.id)) return fail('Backup lists need unique valid IDs.')
    if (typeof row.name !== 'string' || !row.name.trim() || row.name.trim().length > 80) return fail('List names must contain 1-80 characters.')
    if (row.description !== null && row.description !== undefined && (typeof row.description !== 'string' || row.description.length > 500)) return fail('List descriptions must be text of 500 characters or fewer.')
    if (!Array.isArray(row.item_ids)) return fail('Each backup list needs an item_ids array.')
    const refs = new Set<string>()
    for (const id of row.item_ids) {
      if (!isBackupId(id) || refs.has(id)) return fail('List item references must be unique valid IDs.')
      if (checkReferences && !itemIds.has(id)) return fail('A list references an item missing from this backup.')
      refs.add(id)
    }
    listIds.add(row.id)
    // Explicit projection excludes owner, public visibility, slugs and arbitrary columns.
    lists.push({ id: row.id, name: row.name.trim(), description: typeof row.description === 'string' ? row.description : null, item_ids: [...refs] })
  }
  return { lists, error: null }
}

type BackupIdentity = { id: string; title?: string | null; type?: string | null; external_source?: string | null; external_id?: string | null; work_identity?:IndependentWorkIdentity }

export function mapBackupItemIds(selected: Pick<VaultExportItem, 'id' | 'type' | 'title' | 'external_source' | 'external_id' | 'work_identity'>[], owned: BackupIdentity[]) {
  // Callers supply owner-filtered rows. The original UUID is persisted by item
  // restore; labels, provider IDs and work references cannot substitute for it.
  const ownedIds = new Set(owned.map(row => row.id))
  const counts = new Map<string, number>()
  for (const item of selected) counts.set(item.id, (counts.get(item.id) ?? 0) + 1)
  return new Map(selected.filter(item => isBackupId(item.id) && counts.get(item.id) === 1 && ownedIds.has(item.id))
    .map(item => [item.id, item.id]))
}

export function planBackupMemberships(list: VaultExportList, itemIds: Map<string, string>) {
  const ids = new Set<string>()
  let skipped = 0
  for (const oldId of list.item_ids) {
    const id = itemIds.get(oldId)
    if (!id || ids.has(id)) { skipped++; continue }
    ids.add(id)
  }
  return { itemIds: [...ids], skipped }
}
