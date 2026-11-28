'use server'

import { revalidatePath } from 'next/cache'

import { getCurrentUser, requireCurrentUser } from '../../lib/auth/dal'
import {
  createItem,
  deleteItem,
  incrementItemProgress,
  updateItem,
  updateItemFavorite,
} from '../../lib/data/items'
import { deleteOwnedCoverByPublicUrl } from '../../lib/data/storage'
import {
  getAllowedStatuses,
  MAX_MEDIA_NOTES_LENGTH,
  isMovieType,
  isVolumeProgress,
  usesChapterProgress,
  normalizeMediaItemInput,
  usesPageProgress,
  type MediaItemInput,
} from '../../lib/media'
import { shelfDefinitions } from '../../lib/shelves'
import { createSupabaseServerClient } from '../../lib/supabase/server'
import { getCatalogIdentity } from '../../lib/catalog-identity'
import { isAnimeMangaType, parseIndependentWork } from '../../lib/independent-work'
import { animeWorkSaveTarget } from '../../lib/catalog-anime-identity'

type ActionResult = {
  error: string | null
  itemId?: string
  success: boolean
  alreadyExists?: boolean
}

type BulkDeleteActionResult = ActionResult & {
  deleted: number
  deletedIds?: string[]
  failed: number
}

const MAX_BULK_DELETE_ITEMS = 500

type QuickUpdateItemInput = {
  notes?: string
  progress?: number | null
  volumeProgress?: number | null
  rating?: number | null
  status?: string
}

type QuickUpdatePayload = {
  last_progress_at?: string | null
  notes?: string | null
  progress?: number
  volume_progress?: number | null
  rating?: number | null
  status?: string
}

async function revalidateVaultPaths(itemId?: string) {
  try {
  const user = await requireCurrentUser()

  revalidatePath('/')
  revalidatePath('/backup')
  revalidatePath('/discover')
  revalidatePath('/import')
  revalidatePath('/library')
  revalidatePath('/lists')
  revalidatePath('/stats')
  revalidatePath('/summary')
  revalidatePath(`/share/${user.id}`)

  for (const shelf of shelfDefinitions) {
    revalidatePath(`/shelves/${shelf.slug}`)
  }

  if (itemId) {
    revalidatePath(`/items/${itemId}`)
    revalidatePath(`/items/${itemId}/edit`)
  }
  } catch { console.warn('Item saved, but view invalidation was unavailable.') }
}

export async function createItemAction(input: MediaItemInput, catalogId?: string): Promise<ActionResult> {
  const user = await getCurrentUser()
  if (!user) return { error: 'Sign in to add items to your vault.', success: false }
  const normalized = normalizeMediaItemInput(input)
  if (normalized.error || !normalized.data) {
    return { error: normalized.error ?? 'Invalid input.', success: false }
  }

  const independent = parseIndependentWork(catalogId,input.type)
  if (independent) {
    const supabase = createSupabaseServerClient(user.accessToken)
    let target = independent
    if (isAnimeMangaType(independent.mediaType)) {
      try {
        const result = await animeWorkSaveTarget(supabase, user.id, independent)
        if (result.alreadySaved) return { success: true, error: null, itemId: result.alreadySaved, alreadyExists: true }
        target = result.target
      } catch {
        return { success: false, error: 'Could not verify this catalog identity. Try again or add the title manually.' }
      }
    }
    const saved = await supabase.rpc('create_independent_item', {
      p_item: normalized.data, p_source: target.source, p_work_id: target.id,
    })
    const row = Array.isArray(saved.data) ? saved.data[0] : null
    if (saved.error || !row || typeof row.item_id !== 'string' || typeof row.already_exists !== 'boolean')
      return { success:false, error:'Could not save the work association. Check the catalog identity migration, then retry. No manual duplicate was created.' }
    await revalidateVaultPaths()
    return { success:true,error:null,itemId:row.item_id,alreadyExists:row.already_exists }
  }
  const identity = catalogId === undefined ? null : getCatalogIdentity(catalogId, input.type)
  if (catalogId !== undefined && !identity) return { error: 'This catalog selection is invalid. Select the title again.', success: false }
  if (identity) {
    const supabase = createSupabaseServerClient(user.accessToken)
    const sameTypes = ['Manga', 'Manhwa', 'Manhua'].includes(input.type) ? ['Manga', 'Manhwa', 'Manhua'] : [input.type]
    const existing = await supabase.from('items').select('id').eq('user_id', user.id)
      .in('external_source', identity.source === 'jikan' ? ['jikan', 'myanimelist'] : [identity.source]).in('external_id', [identity.id, String(catalogId)])
      .in('type', sameTypes).limit(1).maybeSingle()
    if (existing.error) return { error: 'Could not check this catalog item. Please try again.', success: false }
    if (existing.data) return { error: null, itemId: existing.data.id, success: true, alreadyExists: true }
  }
  const result = await createItem(normalized.data, identity)
  if (result.error) {
    return { error: 'Could not save this item. Please try again and check your database setup if this continues.', success: false }
  }

  await revalidateVaultPaths()
  return { error: null, itemId: result.data?.id, success: true }
}

export async function updateItemAction(
  id: string,
  input: MediaItemInput,
  previousImageUrl?: string | null,
  options?: { preserveChapterProgress?: boolean }
): Promise<ActionResult> {
  const normalized = normalizeMediaItemInput(input)
  if (normalized.error || !normalized.data) {
    return { error: normalized.error ?? 'Invalid input.', success: false }
  }

  const result = options?.preserveChapterProgress === true
    ? await updateItem(id, normalized.data, options)
    : await updateItem(id, normalized.data)
  if (result.error) {
    return { error: result.error.message, success: false }
  }

  if (!result.data) {
    return { error: 'Item was not updated. Check that it belongs to your account.', success: false }
  }

  const nextImageUrl = normalized.data.image_url

  if (previousImageUrl && previousImageUrl !== nextImageUrl) {
    await deleteOwnedCoverByPublicUrl(previousImageUrl)
  }

  await revalidateVaultPaths(id)
  return { error: null, success: true }
}

export async function deleteItemAction(
  id: string,
  imageUrl?: string | null
): Promise<ActionResult> {
  const result = await deleteItem(id)
  if (result.error) {
    return { error: result.error.message, success: false }
  }

  if (!result.data) {
    return { error: 'Item was not deleted. Check that it belongs to your account.', success: false }
  }

  await deleteOwnedCoverByPublicUrl(imageUrl)

  await revalidateVaultPaths(id)
  return { error: null, success: true }
}

export async function deleteItemsBulkAction(itemIds: string[]): Promise<BulkDeleteActionResult> {
  const user = await getCurrentUser()

  if (!user) {
    return {
      deleted: 0,
      error: 'You must be signed in to delete items.',
      failed: Array.isArray(itemIds) ? itemIds.length : 0,
      success: false,
    }
  }

  if (!Array.isArray(itemIds)) {
    return { deleted: 0, error: 'Invalid bulk delete request.', failed: 0, success: false }
  }

  const ids = [...new Set(itemIds.filter((id) => typeof id === 'string' && id.trim().length > 0))]

  if (ids.length === 0) {
    return { deleted: 0, error: 'Select at least one item to delete.', failed: 0, success: false }
  }

  if (ids.length > MAX_BULK_DELETE_ITEMS) {
    return {
      deleted: 0,
      error: `You can delete up to ${MAX_BULK_DELETE_ITEMS} items at once.`,
      failed: ids.length,
      success: false,
    }
  }

  const supabase = createSupabaseServerClient(user.accessToken)
  const ownedItems = await supabase
    .from('items')
    .select('id, image_url')
    .eq('user_id', user.id)
    .in('id', ids)

  if (ownedItems.error) {
    return {
      deleted: 0,
      error: 'Could not verify the selected items. Please try again.',
      failed: ids.length,
      success: false,
    }
  }

  const ownedRows = ownedItems.data ?? []
  const ownedIds = ownedRows.map((item) => item.id).filter((id): id is string => typeof id === 'string')

  if (ownedIds.length === 0) {
    return {
      deleted: 0,
      error: 'No selected items belong to your account.',
      failed: ids.length,
      success: false,
    }
  }

  const deleteResult = await supabase
    .from('items')
    .delete()
    .eq('user_id', user.id)
    .in('id', ownedIds)
    .select('id')

  if (deleteResult.error) {
    return {
      deleted: 0,
      error: 'Could not delete these items. Refresh your vault before retrying.',
      failed: ids.length,
      success: false,
    }
  }

  const ownedIdSet = new Set(ownedIds)
  const deletedIds = new Set((deleteResult.data ?? []).map((item) => item.id).filter((id) => ownedIdSet.has(id)))
  const deleted = deletedIds.size
  const coverUrls = ownedRows
    .filter((item) => deletedIds.has(item.id))
    .map((item) => item.image_url)
    .filter((url): url is string => typeof url === 'string' && url.length > 0)

  for (const url of coverUrls) {
    try {
      await deleteOwnedCoverByPublicUrl(url)
    } catch {
      // Storage cleanup should never roll back the database delete.
    }
  }

  try { await revalidateVaultPaths() }
  catch { console.warn('Bulk deletion saved, but view invalidation was unavailable.') }

  return {
    deleted,
    deletedIds: [...deletedIds],
    error: deleted > 0 ? null : 'No items were deleted.',
    failed: ids.length - deleted,
    success: deleted > 0,
  }
}

export async function toggleFavoriteAction(
  id: string,
  favorite: boolean
): Promise<ActionResult> {
  const result = await updateItemFavorite(id, favorite)
  if (result.error) {
    return { error: result.error.message, success: false }
  }

  if (!result.data) {
    return {
      error: 'Favorite status was not updated. Check that the item belongs to your account.',
      success: false,
    }
  }

  await revalidateVaultPaths(id)
  return { error: null, success: true }
}

export async function incrementProgressAction(id: string): Promise<ActionResult> {
  const result = await incrementItemProgress(id)

  if (result.error) {
    return { error: result.error.message, success: false }
  }

  if (!result.data) {
    return {
      error: 'Progress was not updated. Check that the item belongs to your account.',
      success: false,
    }
  }

  await revalidateVaultPaths(id)
  return { error: null, success: true }
}

export async function quickUpdateItemAction(
  id: string,
  input: QuickUpdateItemInput
): Promise<ActionResult> {
  const itemId = typeof id === 'string' ? id.trim() : ''

  if (!itemId) {
    return { error: 'Invalid item id.', success: false }
  }

  // Server Actions accept untrusted serialized values despite TypeScript annotations.
  if (!input || typeof input !== 'object' || Array.isArray(input)
      || (input.status !== undefined && typeof input.status !== 'string')
      || (input.notes !== undefined && typeof input.notes !== 'string')) {
    return { error: 'Invalid item update. Status and notes must be text.', success: false }
  }

  if (input.notes !== undefined && Array.from(input.notes).length > MAX_MEDIA_NOTES_LENGTH) {
    return { error: 'Notes must be 10,000 characters or fewer.', success: false }
  }

  const user = await getCurrentUser()

  if (!user) {
    return { error: 'You must be signed in to update items.', success: false }
  }

  const supabase = createSupabaseServerClient(user.accessToken)
  const currentResult = await supabase
    .from('items')
    .select('id, type, status, progress, total_progress')
    .eq('id', itemId)
    .eq('user_id', user.id)
    .maybeSingle()

  if (currentResult.error) {
    return { error: currentResult.error.message, success: false }
  }

  const currentItem = currentResult.data

  if (!currentItem) {
    return {
      error: 'Item was not updated. Check that it belongs to your account.',
      success: false,
    }
  }

  const payload: QuickUpdatePayload = {}

  if (input.status !== undefined) {
    const status = input.status.trim()
    const allowedStatuses = getAllowedStatuses(currentItem.type ?? '')

    if (!allowedStatuses.includes(status as (typeof allowedStatuses)[number])) {
      return { error: `Status "${status}" is not allowed for ${currentItem.type}.`, success: false }
    }

    payload.status = status
  }

  if (input.rating !== undefined) {
    if (input.rating === null) {
      payload.rating = null
    } else if (Number.isInteger(input.rating) && input.rating >= 1 && input.rating <= 10) {
      payload.rating = input.rating
    } else {
      return { error: 'Rating must be a whole number from 1 to 10.', success: false }
    }
  }

  if (input.volumeProgress !== undefined) {
    if (!usesChapterProgress(currentItem.type ?? '')) {
      return { error: 'Volume progress applies to Manga, Manhwa and Manhua.', success: false }
    }
    if (input.volumeProgress !== null && !isVolumeProgress(input.volumeProgress)) {
      return { error: 'Volumes read must be a whole number from 0 to 2,147,483,647.', success: false }
    }
    payload.volume_progress = input.volumeProgress
  }

  if (input.progress !== undefined) {
    const progress = input.progress === null ? 0 : input.progress

    if (!Number.isInteger(progress) || progress < 0) {
      return { error: 'Progress must be a whole number of 0 or more.', success: false }
    }

    const totalProgress =
      isMovieType(currentItem.type ?? '') && !currentItem.total_progress
        ? 1
        : currentItem.total_progress ?? null
    const nextProgress =
      typeof totalProgress === 'number' && totalProgress > 0
        ? Math.min(progress, totalProgress)
        : progress

    if (nextProgress !== (currentItem.progress ?? 0)) {
      payload.progress = nextProgress
      payload.last_progress_at = nextProgress > 0 ? new Date().toISOString() : null
    }

    if (!payload.status) {
      if (isMovieType(currentItem.type ?? '') && nextProgress >= 1 && currentItem.status !== 'Completed') {
        payload.status = 'Completed'
      } else if (nextProgress > 0 && currentItem.status === 'Planning') {
        payload.status = usesPageProgress(currentItem.type ?? '') ? 'Reading' : 'Watching'
      }
    }
  }

  if (input.notes !== undefined) {
    payload.notes = input.notes.length > 0 ? input.notes : null
  }

  if (Object.keys(payload).length === 0) {
    return { error: null, success: true }
  }

  const updateResult = await supabase
    .from('items')
    .update(payload)
    .eq('id', itemId)
    .eq('user_id', user.id)
    .select('id')
    .maybeSingle()

  if (updateResult.error) {
    return { error: updateResult.error.message, success: false }
  }

  if (!updateResult.data) {
    return {
      error: 'Item was not updated. Check that it belongs to your account.',
      success: false,
    }
  }

  await revalidateVaultPaths(itemId)
  return { error: null, success: true }
}
