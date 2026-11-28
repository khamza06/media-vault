import { describe, expect, it } from 'vitest'
import { getLegacyMetadataProvenance, metadataFieldVisible, metadataFields, projectMetadataRecord } from '../lib/metadata-rights'
import { createBackupPayload, extractBackupItems, serializeVaultExportCsv, serializeVaultExportJson } from '../lib/backup'
import { getLegacyImageDisplayUrl } from '../lib/media-image-policy'

const row = Object.freeze({ id: '11111111-1111-4111-8111-111111111111', user_id: 'owner', title: 'LEGACY TITLE', type: 'Anime', status: 'Watching', progress: 5, total_progress: 12, notes: '  PRIVATE **NOTES**\n', rating: 9, favorite: true, started_at: '2025-01-02', completed_at: null, last_progress_at: '2025-02-02T00:00:00Z', created_at: '2024-01-01T00:00:00Z', external_source: 'anilist', external_id: '20', genres: ['LEGACY GENRE'], image_url: 'https://image.tmdb.org/t/p/w500/legacy.jpg', external_rating_label: 'LEGACY SCORE', external_rating_value: 8.3 })
const tracking = ['id', 'status', 'progress', 'rating', 'favorite', 'started_at', 'completed_at', 'last_progress_at', 'created_at'] as const

describe('legacy metadata rights', () => {
  it.each(['anilist', 'tmdb', 'openlibrary', null, 'unknown'])('does not invent field permission from source %s or absent IDs', external_source => {
    const provenance = getLegacyMetadataProvenance({ external_source })
    for (const field of metadataFields) {
      expect(provenance.fields[field]).toMatchObject({ rights: 'unknown', origin: 'legacy-unknown', permissionReference: null })
      expect(metadataFieldVisible(field, provenance, 'public')).toBe(false)
    }
  })

  it('projects owner decoration without touching private labels, totals, identifiers or tracking', () => {
    const before = JSON.stringify(row)
    const result = projectMetadataRecord(row, 'owner')
    for (const field of tracking) expect(result[field]).toBe(row[field])
    expect(result).toMatchObject({ title: row.title, notes: row.notes, total_progress: 12, external_id: '20', image_url: null, genres: [], external_rating_value: null })
    expect(JSON.stringify(row)).toBe(before)
  })

  it('masks public metadata, notes and identifiers even if the row claims its rights are verified', () => {
    const result = projectMetadataRecord({ ...row, metadata_provenance: { rights: 'permitted', permissionReference: 'forged' } } as typeof row, 'public')
    for (const field of tracking) expect(result[field]).toBe(row[field])
    expect(result).toMatchObject({ title: 'Saved Anime', total_progress: null, image_url: null, genres: [], external_rating_label: null, external_source: null, external_id: null })
    expect(result).not.toHaveProperty('notes')
    expect(result).not.toHaveProperty('metadata_provenance')
  })

  it('retains private backup tracking and collections but omits uncertain decorations', () => {
    const item = { ...row, notes: row.notes }
    const lists = [{ id: '22222222-2222-4222-8222-222222222222', name: 'My list', description: 'PRIVATE LIST DESCRIPTION', item_ids: [row.id] }]
    const backup = createBackupPayload([item], lists)
    expect(backup.items[0]).toMatchObject({ title: row.title, total_progress: 12, notes: row.notes, external_id: '20', image_url: null, genres: [], external_rating_value: null })
    for (const field of tracking) expect(backup.items[0][field]).toBe(row[field])
    expect('lists' in backup && backup.lists).toEqual(lists)
    expect(backup.metadata_policy).toMatchObject({ scope: 'private-backup', legacy_rights: 'unknown' })
    expect(extractBackupItems(backup)).toHaveLength(1)
    expect(JSON.stringify(row)).toContain('LEGACY GENRE')
  })

  it('applies share controls identically to JSON and CSV, without a restore or extra-field bypass', () => {
    const item = { ...row, secret_overfetch: 'PRIVATE EXTRA', description: 'LEGACY SYNOPSIS' }
    const lists = [{ id: '22222222-2222-4222-8222-222222222222', name: 'My list', description: 'PRIVATE LIST DESCRIPTION', item_ids: [row.id] }]
    const json = serializeVaultExportJson([item], lists, 'share-export')
    const csv = serializeVaultExportCsv([item], 'share-export')
    for (const content of [json, csv]) {
      for (const secret of ['LEGACY TITLE', 'LEGACY GENRE', 'LEGACY SCORE', 'legacy.jpg', 'PRIVATE **NOTES**', 'PRIVATE EXTRA', 'LEGACY SYNOPSIS', 'PRIVATE LIST DESCRIPTION']) expect(content).not.toContain(secret)
      expect(content).toContain('Saved Anime')
      expect(content).toContain(row.id)
    }
    const payload = JSON.parse(json)
    expect(payload.items[0]).toMatchObject({ progress: 5, rating: 9, favorite: true, total_progress: null, notes: '' })
    expect(payload.lists[0].item_ids).toEqual([row.id])
    expect(extractBackupItems(payload)).toBeNull()
  })

  it('does not treat transport-allowlisted hosts or local optimizer URLs as legacy image permission', () => {
    for (const url of [row.image_url, 'https://covers.openlibrary.org/b/id/1-L.jpg', '/_next/image?url=https://image.tmdb.org/t/p/w500/cover.jpg', '/legacy-cover.jpg']) expect(getLegacyImageDisplayUrl(url)).toBeNull()
    expect(getLegacyImageDisplayUrl('blob:private-preview')).toBe('blob:private-preview')
  })
})
