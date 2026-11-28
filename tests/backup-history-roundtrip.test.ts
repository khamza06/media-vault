import { describe, expect, it } from 'vitest'
import { createBackupPayload, isBackupPayload, serializeVaultExportJson } from '../lib/backup'
import { parseBackupHistory } from '../lib/backup-history'
import type { VaultExportItem } from '../lib/backup'

const user = '550e8400-e29b-41d4-a716-446655440000'
const itemId = '550e8400-e29b-41d4-a716-446655440001'
const eventId = '550e8400-e29b-41d4-a716-446655440002'
const timestamp = '2025-02-28T12:34:56.123456+05:30'
const item = { id: itemId, title: 'Example', type: 'Manga', image_url: null, completed_at: null, created_at: null, external_rating_label: null, external_rating_value: null, favorite: false, genres: [], last_progress_at: null, notes: '', progress: 1, rating: null, started_at: null, status: 'Reading', total_progress: null } as VaultExportItem
const history = {
  source_user_id: user,
  progress_events: [{ id: eventId, user_id: user, item_id: itemId, media_type: 'Anime', from_progress: 0, to_progress: 1, occurred_at: timestamp }],
}

describe('backup history round trip', () => {
  it('serializes private history as canonical v3 and parses it back intact', () => {
    const serialized = serializeVaultExportJson([item], [], 'private-backup', history)
    const parsed = JSON.parse(serialized)
    expect(parsed.version).toBe(3)
    expect(parsed.history).toEqual(history)
    expect(parseBackupHistory(parsed).history).toEqual(history)
    expect(isBackupPayload(parsed)).toBe(true)
  })

  it('keeps legacy v1/v2 payloads when history is omitted', () => {
    expect(createBackupPayload([item]).version).toBe(1)
    expect(createBackupPayload([item], []).version).toBe(2)
  })

  it('omits history and keeps share exports outside restorable formats', () => {
    const parsed = JSON.parse(serializeVaultExportJson([item], [], 'share-export', history))
    expect(parsed.version).toBe(2)
    expect(parsed).not.toHaveProperty('history')
    expect(isBackupPayload(parsed)).toBe(false)
  })

  it('fails rather than serializing incomplete or foreign history', () => {
    const foreign = { ...history, progress_events: [{ ...history.progress_events[0], user_id: '550e8400-e29b-41d4-a716-446655440009' }] }
    expect(() => createBackupPayload([item], [], 'private-backup', foreign)).toThrow(/complete private history backup/)
  })
})
