import 'server-only'

import { projectMetadataRecord } from '../metadata-rights'
import { getOwnedWorkLinks } from './work-links'
import { requireCurrentUser } from '../auth/dal'
import { usesChapterProgress, type MediaItemRecord, type NormalizedMediaItemWriteInput } from '../media'
import { isMissingColumnError, isMissingUserIdError } from './ownership'
import { createSupabaseServerClient } from '../supabase/server'
import type { CatalogIdentity } from '../catalog-identity'
import { readAllOwnedBackupItems } from './backup-items'
import { getPublicItemsByUserId, publicItemRecords, publicItemSelectFields, sortRecentItems } from './public-items'
export { getPublicItemsByUserId } from './public-items'

const fullItemSelectFieldsWithSource =
  'id, user_id, title, type, status, progress, total_progress, last_progress_at, rating, image_url, notes, started_at, completed_at, favorite, genres, external_rating_label, external_rating_value, external_source, external_id, created_at'
const metadataItemSelectFieldsWithSource =
  'id, user_id, title, type, status, progress, total_progress, rating, image_url, notes, started_at, completed_at, favorite, genres, external_rating_label, external_rating_value, external_source, external_id, created_at'
const fullItemSelectFields =
  'id, user_id, title, type, status, progress, total_progress, last_progress_at, rating, image_url, notes, started_at, completed_at, favorite, genres, external_rating_label, external_rating_value, created_at'
const metadataItemSelectFields =
  'id, user_id, title, type, status, progress, total_progress, rating, image_url, notes, started_at, completed_at, favorite, genres, external_rating_label, external_rating_value, created_at'
const fullItemSelectFieldsWithVolume = fullItemSelectFieldsWithSource + ', volume_progress'
const compatibilityItemSelectFields =
  'id, user_id, title, type, status, progress, total_progress, rating, image_url, notes, started_at, completed_at, favorite, genres, created_at'
const legacyItemSelectFields = 'id, title, type, status, progress, rating, image_url, created_at'
const discoveryExtendedSelectFields =
  'id, user_id, title, type, status, progress, total_progress, last_progress_at, rating, image_url, notes, started_at, completed_at, favorite, genres, external_rating_label, external_rating_value, created_at'
const discoveryExtendedSelectFieldsWithVolume = discoveryExtendedSelectFields + ', volume_progress'
const discoveryMetadataSelectFields =
  'id, user_id, title, type, status, progress, total_progress, rating, image_url, notes, started_at, completed_at, favorite, genres, external_rating_label, external_rating_value, created_at'
const discoveryCompatibilitySelectFields =
  'id, user_id, title, type, status, progress, total_progress, rating, image_url, notes, started_at, completed_at, favorite, genres, created_at'

type OrderableQuery<T> = {
  order: (
    column: string,
    options?: {
      ascending?: boolean
      nullsFirst?: boolean
    }
  ) => T
}

interface DiscoveryQueryBuilderShim extends OrderableQuery<DiscoveryQueryBuilderShim> {
  contains: (column: string, value: readonly string[]) => DiscoveryQueryBuilderShim
  eq: (column: string, value: unknown) => DiscoveryQueryBuilderShim
  gte: (column: string, value: unknown) => DiscoveryQueryBuilderShim
  ilike: (column: string, pattern: string) => DiscoveryQueryBuilderShim
  in: (column: string, values: readonly unknown[]) => DiscoveryQueryBuilderShim
  lte: (column: string, value: unknown) => DiscoveryQueryBuilderShim
  or: (filters: string) => DiscoveryQueryBuilderShim
}

type OwnedProgressSnapshot = {
  id: string
  last_progress_at?: string | null
  progress?: number | null
  type?: string | null
  volume_progress?: number | null
}

export type DiscoveryHubDateAdded = 'all' | '7d' | '30d' | 'year'
export type DiscoveryHubPreset = 'all' | 'masters' | 'consuming' | 'recent'
export type DiscoveryHubSort = 'recent' | 'title' | 'rating' | 'year'

export type DiscoveryHubFilters = {
  dateAdded: DiscoveryHubDateAdded
  genres: string[]
  preset: DiscoveryHubPreset
  query: string
  ratingMax: number | null
  ratingMin: number | null
  sortBy: DiscoveryHubSort
  status: string | null
  types: string[]
}

export type DiscoveryHubItemsResult = {
  data: MediaItemRecord[] | null
  error: { message?: string | null } | null
  filteredCount: number
  totalCount: number
}

type DiscoveryPage = { data: MediaItemRecord[] | null; error: { message: string } | null; count: number | null }
type DiscoveryPageQuery = {
  order: (field: string, options: { ascending: boolean }) => DiscoveryPageQuery
  range: (from: number, to: number) => PromiseLike<DiscoveryPage>
}

async function readDiscoveryPages(input: unknown): Promise<DiscoveryPage> {
  // Keep every filter/order from the caller; UUID is a stable final tie-breaker.
  const query = (input as DiscoveryPageQuery).order('id', { ascending: true })
  const rows: MediaItemRecord[] = []
  let count: number | null = null
  for (;;) {
    const result = await query.range(rows.length, rows.length + 499)
    if (result.error) return { ...result, data: null }
    count = result.count
    if (!result.data?.length) return { data: rows, error: null, count }
    rows.push(...result.data)
  }
}

function isExtendedSchemaError(message?: string | null) {
  return isMissingColumnError(message, 'last_progress_at')
}

function isMetadataColumnError(message?: string | null) {
  return (
    isMissingColumnError(message, 'total_progress') ||
    isMissingColumnError(message, 'notes') ||
    isMissingColumnError(message, 'started_at') ||
    isMissingColumnError(message, 'completed_at') ||
    isMissingColumnError(message, 'favorite') ||
    isMissingColumnError(message, 'genres') ||
    isMissingColumnError(message, 'external_rating_label') ||
    isMissingColumnError(message, 'external_rating_value')
  )
}

function isExternalSourceColumnError(message?: string | null) {
  return (
    isMissingColumnError(message, 'external_source') ||
    isMissingColumnError(message, 'external_id')
  )
}

function sanitizeDiscoveryQuery(value: string) {
  return value
    .trim()
    .replace(/[%*,()[\]{}]/g, ' ')
    .replace(/\s+/g, ' ')
}

function getDiscoveryCutoff(dateAdded: DiscoveryHubDateAdded) {
  const now = new Date()

  switch (dateAdded) {
    case '7d':
      now.setDate(now.getDate() - 7)
      return now.toISOString()
    case '30d':
      now.setDate(now.getDate() - 30)
      return now.toISOString()
    case 'year':
      return new Date(now.getFullYear(), 0, 1).toISOString()
    case 'all':
    default:
      return null
  }
}

function expandDiscoveryTypes(types: string[]) {
  const expanded = new Set<string>()

  for (const type of types) {
    switch (type) {
      case 'Anime':
        expanded.add('Anime')
        break
      case 'Manga':
        expanded.add('Manga')
        expanded.add('Manhwa')
        expanded.add('Manhua')
        break
      case 'Movie':
        expanded.add('Movie')
        break
      case 'Series':
        expanded.add('TV Series')
        break
      case 'Book':
        expanded.add('Book')
        break
      default:
        break
    }
  }

  return [...expanded]
}

function applyDiscoverySorting<T>(
  builder: T,
  sortBy: DiscoveryHubSort,
  options?: {
    supportsLastProgressAt?: boolean
    supportsStartedAt?: boolean
  }
): T {
  const query = builder as unknown as DiscoveryQueryBuilderShim
  const supportsLastProgressAt = options?.supportsLastProgressAt ?? true
  const supportsStartedAt = options?.supportsStartedAt ?? true

  switch (sortBy) {
    case 'title':
      return query.order('title', { ascending: true }) as unknown as T
    case 'rating':
      return query
        .order('rating', { ascending: false, nullsFirst: false })
        .order('title', { ascending: true }) as unknown as T
    case 'year':
      if (supportsStartedAt) {
        return query
          .order('started_at', { ascending: false, nullsFirst: false })
          .order('created_at', { ascending: false }) as unknown as T
      }

      return query.order('created_at', { ascending: false }) as unknown as T
    case 'recent':
    default:
      if (supportsLastProgressAt) {
        return query
          .order('last_progress_at', { ascending: false, nullsFirst: false })
          .order('created_at', { ascending: false }) as unknown as T
      }

      return query.order('created_at', { ascending: false }) as unknown as T
  }
}

function applyDiscoveryFilters<T>(
  builder: T,
  filters: DiscoveryHubFilters,
  options?: {
    supportsGenres?: boolean
    supportsLastProgressAt?: boolean
    supportsNotes?: boolean
    supportsRatings?: boolean
    supportsStartedAt?: boolean
  }
) {
  const queryBuilder = builder as unknown as DiscoveryQueryBuilderShim
  const supportsGenres = options?.supportsGenres ?? true
  const supportsLastProgressAt = options?.supportsLastProgressAt ?? true
  const supportsNotes = options?.supportsNotes ?? true
  const supportsRatings = options?.supportsRatings ?? true
  const supportsStartedAt = options?.supportsStartedAt ?? true
  const query = sanitizeDiscoveryQuery(filters.query)
  const expandedTypes = expandDiscoveryTypes(filters.types)
  const cutoff = getDiscoveryCutoff(filters.dateAdded)
  let nextBuilder = queryBuilder

  if (query) {
    if (supportsNotes) {
      nextBuilder = nextBuilder.or(`title.ilike.*${query}*,notes.ilike.*${query}*`)
    } else {
      nextBuilder = nextBuilder.ilike('title', `*${query}*`)
    }
  }

  if (expandedTypes.length > 0) {
    nextBuilder = nextBuilder.in('type', expandedTypes)
  }

  if (supportsGenres && filters.genres.length > 0) {
    nextBuilder = nextBuilder.contains('genres', filters.genres)
  }

  if (filters.status) {
    nextBuilder = nextBuilder.eq('status', filters.status)
  }

  if (supportsRatings && filters.ratingMin !== null) {
    nextBuilder = nextBuilder.gte('rating', filters.ratingMin)
  }

  if (supportsRatings && filters.ratingMax !== null) {
    nextBuilder = nextBuilder.lte('rating', filters.ratingMax)
  }

  if (cutoff) {
    nextBuilder = nextBuilder.gte('created_at', cutoff)
  }

  switch (filters.preset) {
    case 'masters':
      if (supportsRatings) nextBuilder = nextBuilder.gte('rating', 10).lte('rating', 10)
      break
    case 'consuming':
      nextBuilder = nextBuilder.in('status', ['Watching', 'Reading'])
      break
    case 'recent':
      nextBuilder = nextBuilder.gte(
        'created_at',
        getDiscoveryCutoff('30d') ?? new Date().toISOString()
      )
      break
    case 'all':
    default:
      break
  }

  const sortBy = !supportsRatings && filters.sortBy === 'rating' ? 'recent' : filters.sortBy
  return applyDiscoverySorting(nextBuilder, sortBy, {
    supportsLastProgressAt,
    supportsStartedAt,
  }) as T
}

function toDatabasePayload(input: NormalizedMediaItemWriteInput) {
  return {
    completed_at: input.completed_at,
    external_rating_label: input.external_rating_label,
    external_rating_value: input.external_rating_value,
    favorite: input.favorite,
    genres: input.genres,
    image_url: input.image_url,
    last_progress_at: input.last_progress_at,
    notes: input.notes,
    progress: input.progress,
    rating: input.rating,
    started_at: input.started_at,
    status: input.status,
    title: input.title,
    total_progress: input.total_progress,
    type: input.type,
    ...(input.volume_progress !== undefined ? { volume_progress: input.volume_progress } : {}),
  }
}

async function getExistingOwnedProgressSnapshot(
  supabase: ReturnType<typeof createSupabaseServerClient>,
  userId: string,
  id: string
): Promise<{ data: OwnedProgressSnapshot | null; error: { message?: string | null } | null }> {
  const readSnapshot = (fields: string) => supabase
    .from('items')
    .select(fields)
    .eq('id', id)
    .eq('user_id', userId)
    .maybeSingle()

  let fullSnapshot = await readSnapshot('id, type, progress, last_progress_at, volume_progress')
  if (isMissingColumnError(fullSnapshot.error?.message, 'volume_progress')) {
    fullSnapshot = await readSnapshot('id, type, progress, last_progress_at')
  }

  if (!fullSnapshot.error || !isExtendedSchemaError(fullSnapshot.error?.message)) {
    return { data: fullSnapshot.data as unknown as OwnedProgressSnapshot | null, error: fullSnapshot.error }
  }

  const legacySnapshot = await supabase
    .from('items')
    .select('id, type, progress')
    .eq('id', id)
    .eq('user_id', userId)
    .maybeSingle()

  return {
    data: legacySnapshot.data as OwnedProgressSnapshot | null,
    error: legacySnapshot.error,
  }
}

function getStoredProgressValue(
  item:
    | {
        progress?: number | null
        type?: string | null
      }
    | null
    | undefined,
  inputType?: string
) {
  void inputType
  return item?.progress ?? 0
}

function buildOwnedPayload(
  input: NormalizedMediaItemWriteInput,
  options?: {
    preserveLastProgressAt?: string | null
  }
) {
  const payload = {
    ...toDatabasePayload(input),
    last_progress_at:
      options && 'preserveLastProgressAt' in options
        ? options.preserveLastProgressAt ?? null
        : input.last_progress_at,
  }

  return payload
}

export async function getItems() {
  const user = await requireCurrentUser()
  const supabase = createSupabaseServerClient(user.accessToken)
  const selections = [fullItemSelectFieldsWithVolume, fullItemSelectFieldsWithSource, metadataItemSelectFieldsWithSource,
    fullItemSelectFields, metadataItemSelectFields, compatibilityItemSelectFields, legacyItemSelectFields]
  for (const fields of selections) {
    const result = await readAllOwnedBackupItems<MediaItemRecord>(supabase, user.id, fields)
    if (!result.error) return { ...result, data: sortRecentItems((result.data ?? []).map(row => projectMetadataRecord(row, 'owner'))) }
    const message = result.error.message
    if (isMissingUserIdError(message) || (!isExtendedSchemaError(message) &&
      !isMetadataColumnError(message) && !isExternalSourceColumnError(message) &&
      !isMissingColumnError(message, 'volume_progress'))) return result
  }
  return { data: null, error: { message: 'Library requires a supported owned-item schema.' } }
}

export async function getItemsForBackupExport(options?: { includeWorkIdentity?: boolean }) {
  const user = await requireCurrentUser()
  const supabase = createSupabaseServerClient(user.accessToken)

  const selections = [fullItemSelectFieldsWithVolume, fullItemSelectFieldsWithSource, metadataItemSelectFieldsWithSource,
    fullItemSelectFields, metadataItemSelectFields, compatibilityItemSelectFields, legacyItemSelectFields]
  for (const fields of selections) {
    const result = await readAllOwnedBackupItems<MediaItemRecord>(supabase, user.id, fields)
    if (!result.error) {
      if (!options?.includeWorkIdentity) return result
      const workLinks=await getOwnedWorkLinks()
      if (workLinks.error) return {data:null,error:{message:'Could not export complete work associations. Retry before creating a private backup.'}}
      const byItem=new Map(workLinks.links.map(link=>[link.itemId,link.identity]))
      return {...result,data:result.data?.map(row=>byItem.has(row.id)?{...row,work_identity:byItem.get(row.id)}:row) ?? null}
    }
    const message = result.error.message
    if (isMissingUserIdError(message) || (!isExtendedSchemaError(message)
      && !isMetadataColumnError(message) && !isExternalSourceColumnError(message) &&
      !isMissingColumnError(message, 'volume_progress'))) return result
  }
  return { data: null, error: { message: 'Backup export requires a supported owned-item schema.' } }
}

export async function getItemById(id: string, purpose: 'display' | 'edit' = 'display'): Promise<{ data: MediaItemRecord | null; error: { message: string } | null }> {
  const user = await requireCurrentUser()
  const supabase = createSupabaseServerClient(user.accessToken)
  let fields = fullItemSelectFieldsWithVolume.split(', ')
  const optional = ['volume_progress', 'last_progress_at', 'external_source', 'external_id', 'total_progress',
    'notes', 'started_at', 'completed_at', 'favorite', 'genres',
    'external_rating_label', 'external_rating_value']
  for (;;) {
    const result = await supabase.from('items').select(fields.join(', '))
      .eq('id', id).eq('user_id', user.id).single()
    if (!result.error) return { ...result, data: purpose === 'edit' ? result.data as unknown as MediaItemRecord : projectMetadataRecord(result.data as unknown as MediaItemRecord, 'owner') }
    // Drop only the named missing optional column, keeping identity and ownership.
    const missing = optional.find((column) => fields.includes(column) &&
      isMissingColumnError(result.error?.message, column) &&
      /does not exist|could not find/i.test(result.error?.message ?? ''))
    if (!missing) return { ...result, data: null }
    fields = fields.filter((field) => field !== missing)
  }
}

export async function createItem(input: NormalizedMediaItemWriteInput, identity?: CatalogIdentity | null) {
  const user = await requireCurrentUser()
  const supabase = createSupabaseServerClient(user.accessToken)
  const sourceFields = identity ? { external_source: identity.source, external_id: identity.id } : {}

  const ownedInsert = await supabase
    .from('items')
    .insert({
      ...toDatabasePayload(input),
      ...sourceFields,
      user_id: user.id,
    })
    .select('id')
    .single()

  return ownedInsert
}

export async function updateItem(
  id: string,
  input: NormalizedMediaItemWriteInput,
  options?: { preserveChapterProgress?: boolean }
) {
  const user = await requireCurrentUser()
  const supabase = createSupabaseServerClient(user.accessToken)

  const snapshot = await getExistingOwnedProgressSnapshot(supabase, user.id, id)
  // An unsupported schema or absent/foreign row must never reach a write.
  if (snapshot.error) return { data: null, error: { message: snapshot.error.message ?? 'Could not verify item ownership.' } }
  if (!snapshot.data) return { data: null, error: null }
  const currentProgress = getStoredProgressValue(snapshot.data, input.type)
  const shouldBumpProgressTimestamp = currentProgress !== input.progress
  const existingLastProgressAt =
    'last_progress_at' in snapshot.data ? snapshot.data.last_progress_at ?? null : null
  const ownedPayload = buildOwnedPayload(input, {
    preserveLastProgressAt: shouldBumpProgressTimestamp
      ? input.progress > 0
        ? new Date().toISOString()
        : null
      : existingLastProgressAt,
  })

  if (snapshot.data.volume_progress != null && !usesChapterProgress(input.type)) {
    return { data: null, error: { message: 'Clear volumes read before changing to this media type.' } }
  }

  const { progress, total_progress, last_progress_at, ...otherFields } = ownedPayload
  const keepChapters = options?.preserveChapterProgress === true &&
    input.type === snapshot.data.type && usesChapterProgress(input.type)
  const update = keepChapters
    ? otherFields
    : { ...otherFields, progress, total_progress, last_progress_at }

  const ownedUpdate = await supabase
    .from('items')
    .update(update)
    .eq('id', id)
    .eq('user_id', user.id)
    .select('id')
    .maybeSingle()

  return ownedUpdate
}

export async function deleteItem(id: string) {
  const user = await requireCurrentUser()
  const supabase = createSupabaseServerClient(user.accessToken)
  const ownedDelete = await supabase
    .from('items')
    .delete()
    .eq('id', id)
    .eq('user_id', user.id)
    .select('id')
    .maybeSingle()

  return ownedDelete
}

export async function updateItemFavorite(id: string, favorite: boolean) {
  const user = await requireCurrentUser()
  const supabase = createSupabaseServerClient(user.accessToken)
  const ownedUpdate = await supabase
    .from('items')
    .update({ favorite })
    .eq('id', id)
    .eq('user_id', user.id)
    .select('id, favorite')
    .maybeSingle()

  return ownedUpdate
}

// Retained for older Server Action callers. Current daily controls send the
// exact displayed version to the JSON endpoint; no read/absolute-write fallback.
export async function incrementItemProgress(id: string) {
  const user = await requireCurrentUser()
  const supabase = createSupabaseServerClient(user.accessToken)
  const current = await supabase.from('items').select('progress,last_progress_at')
    .eq('id', id).eq('user_id', user.id).maybeSingle()
  if (current.error || !current.data) return current
  return supabase.rpc('advance_item_progress', { p_item_id: id,
    p_expected_progress: current.data.progress ?? 0,
    p_expected_last_progress_at: current.data.last_progress_at ?? null })
}

export async function getSharedItemsByUserId(userId: string) {
  return getPublicItemsByUserId(userId)
}

export async function getDiscoveryHubItemsByUserId(
  userId: string,
  filters: DiscoveryHubFilters,
  viewer?: { accessToken: string; id: string } | null
): Promise<DiscoveryHubItemsResult> {
  const isOwner = viewer?.id === userId
  const supabase =
    isOwner ? createSupabaseServerClient(viewer.accessToken) : createSupabaseServerClient()

  const totalResult = await supabase
    .from(isOwner ? 'items' : 'public_items')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)

  const totalCount = totalResult.count ?? 0

  if (!isOwner) {
    if (totalResult.error) return { data: null, error: totalResult.error, filteredCount: 0, totalCount: 0 }
    const result = await readDiscoveryPages(applyDiscoveryFilters(
      supabase.from('public_items').select(publicItemSelectFields, { count: 'exact' }).eq('user_id', userId),
      { ...filters, query: '', genres: [] }, { supportsNotes: false, supportsRatings: false }
    ))
    const rows = publicItemRecords(result.data).filter(row =>
      (!filters.query || row.title.toLowerCase().includes(filters.query.toLowerCase())) && filters.genres.length === 0)
    return { data: result.error ? null : rows, error: result.error, filteredCount: rows.length, totalCount }
  }

  const buildOwnerFullQuery = (fields: string) => applyDiscoveryFilters(
    supabase
      .from('items')
      .select(fields, { count: 'exact' })
      .eq('user_id', userId),
    filters,
    {
      supportsGenres: true,
      supportsLastProgressAt: true,
      supportsNotes: true,
      supportsStartedAt: true,
    }
  )
  let fullResult = await readDiscoveryPages(buildOwnerFullQuery(discoveryExtendedSelectFieldsWithVolume))
  if (fullResult.error && isMissingColumnError(fullResult.error.message, 'volume_progress')) {
    fullResult = await readDiscoveryPages(buildOwnerFullQuery(discoveryExtendedSelectFields))
  }

  if (!fullResult.error) {
    return {
      data: ((fullResult.data ?? []) as MediaItemRecord[]).map(row => projectMetadataRecord(row, 'owner')),
      error: null,
      filteredCount: fullResult.count ?? fullResult.data?.length ?? 0,
      totalCount,
    }
  }

  if (isExtendedSchemaError(fullResult.error.message)) {
    const metadataQuery = applyDiscoveryFilters(
      supabase
        .from(isOwner ? 'items' : 'public_items')
        .select(discoveryMetadataSelectFields, { count: 'exact' })
        .eq('user_id', userId),
      filters,
      {
        supportsGenres: true,
        supportsLastProgressAt: false,
        supportsNotes: true,
        supportsStartedAt: true,
      }
    )
    const metadataResult = await readDiscoveryPages(metadataQuery)

    if (!metadataResult.error) {
      return {
        data: ((metadataResult.data ?? []) as MediaItemRecord[]).map(row => projectMetadataRecord(row, 'owner')),
        error: null,
        filteredCount: metadataResult.count ?? metadataResult.data?.length ?? 0,
        totalCount,
      }
    }

    if (
      metadataResult.error.message &&
      !isMetadataColumnError(metadataResult.error.message) &&
      !isMissingUserIdError(metadataResult.error.message)
    ) {
      return {
        data: null,
        error: metadataResult.error,
        filteredCount: 0,
        totalCount,
      }
    }

    const compatibilityQuery = applyDiscoveryFilters(
      supabase
        .from(isOwner ? 'items' : 'public_items')
        .select(discoveryCompatibilitySelectFields, { count: 'exact' })
        .eq('user_id', userId),
      filters,
      {
        supportsGenres: true,
        supportsLastProgressAt: false,
        supportsNotes: true,
        supportsStartedAt: true,
      }
    )
    const compatibilityResult = await readDiscoveryPages(compatibilityQuery)

    if (!compatibilityResult.error) {
      return {
        data: ((compatibilityResult.data ?? []) as MediaItemRecord[]).map(row => projectMetadataRecord(row, 'owner')),
        error: null,
        filteredCount: compatibilityResult.count ?? compatibilityResult.data?.length ?? 0,
        totalCount,
      }
    }

    if (
      isMissingUserIdError(compatibilityResult.error?.message) ||
      isMetadataColumnError(compatibilityResult.error?.message)
    ) {
      const legacyQuery = applyDiscoveryFilters(
        supabase.from(isOwner ? 'items' : 'public_items').select(legacyItemSelectFields, { count: 'exact' }).eq('user_id', userId),
        filters,
        {
          supportsGenres: false,
          supportsLastProgressAt: false,
          supportsNotes: false,
          supportsStartedAt: false,
        }
      )
      const legacyResult = await readDiscoveryPages(legacyQuery)

      return {
        data: ((legacyResult.data ?? []) as MediaItemRecord[]).map(row => projectMetadataRecord(row, 'owner')),
        error: legacyResult.error,
        filteredCount: legacyResult.count ?? legacyResult.data?.length ?? 0,
        totalCount,
      }
    }
  }

  if (isMissingUserIdError(fullResult.error.message) || isMetadataColumnError(fullResult.error.message)) {
    const legacyQuery = applyDiscoveryFilters(
      supabase.from(isOwner ? 'items' : 'public_items').select(legacyItemSelectFields, { count: 'exact' }).eq('user_id', userId),
      filters,
      {
        supportsGenres: false,
        supportsLastProgressAt: false,
        supportsNotes: false,
        supportsStartedAt: false,
      }
    )
    const legacyResult = await readDiscoveryPages(legacyQuery)

    return {
      data: ((legacyResult.data ?? []) as MediaItemRecord[]).map(row => projectMetadataRecord(row, 'owner')),
      error: legacyResult.error,
      filteredCount: legacyResult.count ?? legacyResult.data?.length ?? 0,
      totalCount,
    }
  }

  return {
    data: null,
    error: fullResult.error,
    filteredCount: 0,
    totalCount,
  }
}

export async function getDiscoveryHubGenresByUserId(
  userId: string,
  viewer?: { accessToken: string; id: string } | null
) {
  void userId
  void viewer
  // No stored genre has verified per-field rights evidence yet.
  return [] as string[]
}
