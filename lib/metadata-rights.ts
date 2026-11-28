import { getPrivateCoverPath, isOwnedCoverPath } from './storage'
import type { MediaItemRecord } from './media'

export type MetadataField = 'title' | 'description' | 'genres' | 'image' | 'externalRating' | 'totalProgress'
export type MetadataSurface = 'owner' | 'public' | 'private-backup' | 'share-export'
export type ExportScope = Extract<MetadataSurface, 'private-backup' | 'share-export'>
export type MetadataRights = 'unknown' | 'restricted' | 'permitted'
export type FieldProvenance = {
  origin: 'legacy-unknown'
  rights: MetadataRights
  sourceHint: string | null
  permissionReference: string | null
}
export type MetadataProvenance = {
  version: 1
  fields: Readonly<Record<MetadataField, FieldProvenance>>
}

export const metadataFields: readonly MetadataField[] = ['title', 'description', 'genres', 'image', 'externalRating', 'totalProgress']

// Provider IDs, missing IDs, upload URLs and imported JSON claims are not field-level permission evidence.
// No caller-supplied provenance or environment flag can promote a legacy field to permitted.
export function getLegacyMetadataProvenance(record: Pick<MediaItemRecord, 'external_source'>): MetadataProvenance {
  const sourceHint = record.external_source?.trim().toLowerCase() || null
  const fields = Object.fromEntries(metadataFields.map(field => [field, {
    origin: 'legacy-unknown', rights: 'unknown', sourceHint, permissionReference: null,
  }])) as Record<MetadataField, FieldProvenance>
  return { version: 1, fields }
}

export function metadataFieldVisible(field: MetadataField, provenance: MetadataProvenance, surface: MetadataSurface): boolean {
  // Existing private labels and denominators are operational tracking references, not a reuse licence.
  if ((surface === 'owner' || surface === 'private-backup') && (field === 'title' || field === 'totalProgress')) return true
  const evidence = provenance.fields[field]
  return evidence.rights === 'permitted' && Boolean(evidence.permissionReference)
}

const knownTypes = new Set(['Anime', 'Manga', 'Manhwa', 'Manhua', 'Movie', 'TV Series', 'Book'])
export function neutralMetadataTitle(type: string) {
  return `Saved ${knownTypes.has(type) ? type : 'item'}`
}

/** Read/export projection only. Never pass a projected record to a database update or full edit form. */
export function projectMetadataRecord(record: MediaItemRecord, surface: MetadataSurface): MediaItemRecord {
  const provenance = getLegacyMetadataProvenance(record)
  const projected = { ...record }
  if (!metadataFieldVisible('title', provenance, surface)) projected.title = neutralMetadataTitle(record.type)
  if (!metadataFieldVisible('totalProgress', provenance, surface)) {
    projected.total_progress = null
    projected.total_episodes = null
    projected.total_pages = null
  }
  if (!metadataFieldVisible('genres', provenance, surface)) projected.genres = []
  if (!metadataFieldVisible('image', provenance, surface)) {
    const path = getPrivateCoverPath(record.image_url)
    const personalReference = path && (surface === 'private-backup' || (surface === 'owner' && record.user_id && isOwnedCoverPath(path, record.user_id)))
    if (!personalReference) projected.image_url = null
  }
  if (!metadataFieldVisible('externalRating', provenance, surface)) {
    projected.external_rating_label = null
    projected.external_rating_value = null
  }
  if (surface === 'public' || surface === 'share-export') {
    delete projected.work_identity
    delete projected.notes
    projected.external_source = null
    projected.external_id = null
  }
  // Description is not currently a stored item column; reject accidental future over-fetches as well.
  const optional = projected as MediaItemRecord & { description?: unknown; synopsis?: unknown; metadata_provenance?: unknown }
  delete optional.description
  delete optional.synopsis
  delete optional.metadata_provenance
  return projected
}

export function metadataExportNotice(scope: ExportScope) {
  return { version: 1 as const, scope, legacy_rights: 'unknown' as const,
    omitted: scope === 'share-export' ? ['title', 'total_progress', 'notes', 'image_url', 'genres', 'external_rating', 'external_identifiers'] : ['image_url', 'genres', 'external_rating'] }
}
