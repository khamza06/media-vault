'use server'

import { getHistoryForBackupExport } from '../../lib/data/backup-history'
import { parseBackupWorkIdentity } from '../../lib/independent-work'
import { revalidatePath } from 'next/cache'
import { isBackupId } from '../../lib/backup-collections'
import { getOwnedWorkLinks } from '../../lib/data/work-links'
import { independentWorkKey } from '../../lib/independent-work'

import { getCurrentUser } from '../../lib/auth/dal'
import { createBackupPayload, getBackupExternalKey, getBackupTrackingError, type VaultExportItem } from '../../lib/backup'
import { readAllOwnedBackupItems } from '../../lib/data/backup-items'
import { getItemsForBackupExport } from '../../lib/data/items'
import { getCollectionsForBackupExport } from '../../lib/data/backup-collections'
import {
  getAllowedStatuses,
  isMovieType,
  isVolumeProgress,
  mediaTypes,
  usesChapterProgress,
  toMediaItem,
  type MediaItemRecord,
  type MediaType,
} from '../../lib/media'
import { shelfDefinitions } from '../../lib/shelves'
import { createSupabaseServerClient } from '../../lib/supabase/server'

export type BackupRestoreResult = {
  alreadyRestored: number
  conflicted: number
  error: string | null
  failed: number
  invalid: number
  restored: number
  skipped: number
  success: boolean
  usedExternalIdColumns: boolean
}

type ExistingItemLookup = {
  id: string
  external_id?: string | null
  external_source?: string | null
  title?: string | null
  type?: string | null
}

type ValidatedBackupRestoreItem = {
  sourceId: string
  completedAt: string | null
  createdAt: string | null
  externalId: string | null
  externalRatingLabel: string | null
  externalRatingValue: number | null
  externalSource: string | null
  favorite: boolean
  genres: string[]
  imageUrl: string | null
  lastProgressAt: string | null
  notes: string
  progress: number
  rating: number | null
  startedAt: string | null
  status: string
  title: string
  totalProgress: number | null
  type: MediaType
  volumeProgress?: number | null
}

type RestoreInsertRow = {
  id: string
  completed_at: string | null
  created_at?: string
  external_rating_label: string | null
  external_rating_value: number | null
  favorite: boolean
  genres: string[]
  image_url: string | null
  last_progress_at: string | null
  notes: string
  progress: number
  rating: number | null
  started_at: string | null
  status: string
  title: string
  total_progress: number | null
  type: MediaType
  user_id: string
  volume_progress?: number | null
}

const MAX_RESTORE_ITEMS = 2000

function sanitizeText(value: unknown, options?: { maxLength?: number; preserveWhitespace?: boolean }) {
  if (typeof value !== 'string') {
    return ''
  }

  const text = options?.preserveWhitespace ? value : value.trim()
  return options?.maxLength ? text.slice(0, options.maxLength) : text
}

function normalizeDate(value: unknown) {
  if (typeof value !== 'string' || !value.trim()) {
    return null
  }

  const timestamp = new Date(value).getTime()
  return Number.isNaN(timestamp) ? null : value
}

function normalizeInteger(value: unknown, options: { max?: number; min: number }) {
  if (value === null || value === undefined || value === '') {
    return null
  }

  const number = typeof value === 'number' ? value : Number(value)

  if (!Number.isInteger(number) || number < options.min) {
    return null
  }

  if (typeof options.max === 'number' && number > options.max) {
    return null
  }

  return number
}

function normalizeNumber(value: unknown, options: { max: number; min: number }) {
  if (value === null || value === undefined || value === '') {
    return null
  }

  const number = typeof value === 'number' ? value : Number(value)

  if (!Number.isFinite(number) || number < options.min || number > options.max) {
    return null
  }

  return number
}

function normalizeBoolean(value: unknown) {
  return value === true
}

function normalizeGenres(value: unknown) {
  if (!Array.isArray(value)) {
    return []
  }

  return value
    .map((genre) => (typeof genre === 'string' ? genre.trim() : ''))
    .filter(Boolean)
    .slice(0, 24)
}

function validateBackupRestoreItem(value: unknown): ValidatedBackupRestoreItem | null {
  if (getBackupTrackingError(value)) return null
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }

  const item = value as Partial<VaultExportItem>
  const title = sanitizeText(item.title)
  const type = sanitizeText(item.type)

  if (!title || !mediaTypes.includes(type as MediaType)) {
    return null
  }

  const allowedStatuses = getAllowedStatuses(type)
  const status = sanitizeText(item.status)

  if (!allowedStatuses.includes(status as (typeof allowedStatuses)[number])) {
    return null
  }
  if (item.volume_progress != null && (!usesChapterProgress(type) || !isVolumeProgress(item.volume_progress))) return null

  const progress = normalizeInteger(item.progress, { min: 0 }) ?? 0
  const totalProgress = normalizeInteger(item.total_progress, { min: 1 })
  const movieTotalProgress = isMovieType(type) ? 1 : totalProgress
  const nextProgress =
    typeof movieTotalProgress === 'number' && movieTotalProgress > 0
      ? Math.min(progress, movieTotalProgress)
      : progress
  const nextStatus = isMovieType(type) && nextProgress >= 1 ? 'Completed' : status

  return {
    sourceId: sanitizeText(item.id).toLowerCase(),
    completedAt: normalizeDate(item.completed_at),
    createdAt: normalizeDate(item.created_at),
    externalId: sanitizeText(item.external_id ?? '', { maxLength: 120 }) || null,
    externalRatingLabel:
      sanitizeText(item.external_rating_label ?? '', { maxLength: 40 }) || null,
    externalRatingValue: normalizeNumber(item.external_rating_value, { max: 10, min: 0 }),
    externalSource:
      sanitizeText(item.external_source ?? '', { maxLength: 40 }).toLocaleLowerCase('en-US') ||
      null,
    favorite: normalizeBoolean(item.favorite),
    genres: normalizeGenres(item.genres),
    imageUrl: sanitizeText(item.image_url ?? '', { maxLength: 1000 }) || null,
    lastProgressAt: normalizeDate(item.last_progress_at),
    notes: sanitizeText(item.notes ?? '', { preserveWhitespace: true }),
    progress: nextProgress,
    rating: normalizeInteger(item.rating, { max: 10, min: 1 }),
    startedAt: normalizeDate(item.started_at),
    status: nextStatus,
    title,
    totalProgress: movieTotalProgress,
    ...(Object.prototype.hasOwnProperty.call(item, 'volume_progress')
      ? { volumeProgress: isVolumeProgress(item.volume_progress) && usesChapterProgress(type) ? item.volume_progress : null }
      : {}),
    type: type as MediaType,
  }
}

function toRestoreInsertRow(item: ValidatedBackupRestoreItem, userId: string): RestoreInsertRow {
  return {
    id: item.sourceId,
    completed_at: item.completedAt,
    ...(item.createdAt ? { created_at: item.createdAt } : {}),
    external_rating_label: item.externalRatingLabel,
    external_rating_value: item.externalRatingValue,
    favorite: item.favorite,
    genres: item.genres,
    image_url: item.imageUrl,
    last_progress_at: item.lastProgressAt,
    notes: item.notes,
    progress: item.progress,
    rating: item.rating,
    started_at: item.startedAt,
    status: item.status,
    title: item.title,
    total_progress: item.totalProgress,
    type: item.type,
    user_id: userId,
    ...(item.volumeProgress !== undefined ? { volume_progress: item.volumeProgress } : {}),
  }
}

async function revalidateBackupRestorePaths(userId: string) {
  try {
    for (const path of ['/', '/backup', '/import', '/library', '/lists', '/stats', '/summary']) revalidatePath(path)
    revalidatePath(`/public/${userId}`)
    revalidatePath(`/share/${userId}`)
    for (const shelf of shelfDefinitions) revalidatePath(`/shelves/${shelf.slug}`)
  } catch {
    console.warn('Backup restore saved, but view invalidation was unavailable.')
  }
}

export async function restoreBackupItemsAction(candidates: VaultExportItem[]): Promise<BackupRestoreResult> {
  const result: BackupRestoreResult = { alreadyRestored: 0, conflicted: 0, error: null,
    failed: 0, invalid: 0, restored: 0, skipped: 0, success: false, usedExternalIdColumns: true }
  const user = await getCurrentUser()
  if (!user) return { ...result, error: 'Please sign in before restoring a backup.' }
  if (!Array.isArray(candidates) || !candidates.length || candidates.length > MAX_RESTORE_ITEMS) {
    return { ...result, error: 'Select between 1 and 2000 backup items.' }
  }
  // Persist source identity in the existing primary key. Never use import/title
  // heuristics or a new random UUID: separate requests must resolve the same row.
  const ids = new Set<string>()
  const valid: Array<{ item: ValidatedBackupRestoreItem; candidate: VaultExportItem }> = []
  for (const candidate of candidates) {
    const item = validateBackupRestoreItem(candidate)
    if (!item) { result.invalid++; continue }
    if (!isBackupId(item.sourceId) || candidate.id !== item.sourceId || ids.has(item.sourceId)) { result.conflicted++; continue }
    ids.add(item.sourceId)
    valid.push({ item, candidate })
  }
  // Do not partially process a malformed/ambiguous selection.
  if (result.invalid || result.conflicted) return { ...result,
    error: 'Restore selection has invalid or repeated/missing source UUIDs. Resolve these conflicts before retrying.' }
  const supabase = createSupabaseServerClient(user.accessToken)
  const existing = await readAllOwnedBackupItems<ExistingItemLookup>(supabase, user.id, 'id, title, type, external_source, external_id').catch(() => ({data: null, error: {message: 'Unavailable'}}))
  if (existing.error) return { ...result, failed: valid.length, error: 'Could not verify owned restore identities. Nothing was restored.' }
  const owned = new Map((existing.data ?? []).map(row => [row.id, row]))
  const workLinks = valid.some(row => row.candidate.work_identity) ? await getOwnedWorkLinks().catch(() => ({links: [], error: {message: 'Unavailable'}})) : { links: [], error: null }
  if (workLinks.error) return { ...result, failed: valid.length, error: 'Could not verify owned work identities. Nothing was restored.' }
  const links = [...workLinks.links]
  for (const { item, candidate } of valid) {
    try {
      const identity = candidate.work_identity ? parseBackupWorkIdentity(candidate.work_identity, item.type) : null
      const link = links.find(link => link.itemId === item.sourceId)
      const otherLink = identity && links.find(link => link.identity.mediaType === identity.mediaType &&
        independentWorkKey(link.identity) === independentWorkKey(identity) && link.itemId !== item.sourceId)
      if (otherLink || (link && (!identity || independentWorkKey(link.identity) !== independentWorkKey(identity))) ||
        (identity && owned.has(item.sourceId) && owned.get(item.sourceId)?.type !== item.type)) {
        result.conflicted++; continue
      }
      const existed = owned.has(item.sourceId)
      const key = getBackupExternalKey(candidate)
      // Old restores used random IDs. A plausible pre-existing match is a
      // conflict, never proof of identity (and never a reason to overwrite).
      if (!existed && (existing.data ?? []).some(row => {
        if (ids.has(row.id)) return false // A known different source UUID, including a partial restore.
        const otherKey = getBackupExternalKey(row)
        return (key && otherKey === key) || (row.type === item.type &&
          row.title?.normalize('NFKC').trim().toLowerCase() === item.title.normalize('NFKC').trim().toLowerCase() &&
          (!key || !otherKey))
      })) { result.conflicted++; continue }
      if (!existed) {
        const saved = await supabase.from('items').insert({ ...toRestoreInsertRow(item, user.id),
          external_source: item.externalSource, external_id: item.externalId }).select('id').single()
        if (saved.error || saved.data?.id !== item.sourceId) {
          // A global UUID collision may belong to another account. Do not inspect
          // that row or retry with another identity. Also safe after lost replies.
          if (saved.error?.code === '23505') result.conflicted++
          else result.failed++
          continue
        }
        owned.set(item.sourceId, { id: item.sourceId, type: item.type })
      }
      if (identity && !link) {
        const savedLink = await supabase.from('item_work_links').insert({ item_id: item.sourceId,
          user_id: user.id, source: identity.source, work_id: identity.id, media_type: item.type }).select('item_id').single()
        if (savedLink.error || savedLink.data?.item_id !== item.sourceId) {
          if (savedLink.error?.code === '23505') result.conflicted++
          else result.failed++
          continue
        }
        links.push({ itemId: item.sourceId, identity })
      }
      if (existed) result.alreadyRestored++
      else result.restored++
    } catch {
      result.failed++ // Commit may have happened. Retry uses the same persisted UUID.
    }
  }
  result.success = result.failed === 0 && result.conflicted === 0
  if (!result.success) result.error = 'Restore is incomplete. Resolve UUID/work-identity conflicts or retry failed records. Some changes may have saved; existing records were not overwritten.'
  // A linkage/transport failure can follow a committed item insert.
  await revalidateBackupRestorePaths(user.id)
  return result
}

export async function previewBackupAction() {
  const result = await getItemsForBackupExport({includeWorkIdentity:true})
  if (result.error) {
    throw new Error(result.error.message)
  }

  const items = ((result.data ?? []) as MediaItemRecord[]).map(toMediaItem)
  const collections = await getCollectionsForBackupExport(items.map((item) => item.id))
  if (collections.error) throw new Error(collections.error)
  const history = await getHistoryForBackupExport(items)
  if (history.error || !history.history) throw new Error(history.error ?? 'Progress history could not be confirmed. Private JSON export was cancelled.')
  return createBackupPayload(items, collections.lists, 'private-backup', history.history)
}
