import { describe, expect, it } from 'vitest'
import { MAX_HISTORY_BATCH, parseBackupHistory } from '../lib/backup-history'

const user = '550e8400-e29b-41d4-a716-446655440000'
const item = '550e8400-e29b-41d4-a716-446655440001'
const event = '550e8400-e29b-41d4-a716-446655440002'
const timestamp = '2025-02-28T12:34:56.123456+05:30'
const payload = () => ({
  app: 'Media Vault', version: 3, items: [{ id: item, type: 'Anime' }], lists: [],
  history: { source_user_id: user, progress_events: [{ id: event, user_id: user, item_id: item, media_type: 'Anime', from_progress: 2, to_progress: 3, occurred_at: timestamp }] },
})

describe('parseBackupHistory', () => {
  it('projects valid history and preserves timestamp text precision and offset', () => {
    const result = parseBackupHistory(payload())
    expect(result.error).toBeNull()
    expect(result.history?.progress_events[0]).toEqual({ id: event, user_id: user, item_id: item, media_type: 'Anime', from_progress: 2, to_progress: 3, occurred_at: timestamp })
  })

  it('preserves a historical media type when the item is now classified differently', () => {
    const changed = payload()
    changed.items[0].type = 'Manga'
    const parsed = parseBackupHistory(changed)
    expect(parsed.error).toBeNull()
    expect(parsed.history?.progress_events[0].media_type).toBe('Anime')
  })

  it('keeps legacy arrays and v1/v2 backups compatible', () => {
    expect(parseBackupHistory([])).toEqual({ history: null, error: null })
    expect(parseBackupHistory({ version: 1, items: [] })).toEqual({ history: null, error: null })
    expect(parseBackupHistory({ version: 2, items: [], lists: [] })).toEqual({ history: null, error: null })
  })

  it.each([
    ['foreign user', (p: ReturnType<typeof payload>) => { p.history.progress_events[0].user_id = '550e8400-e29b-41d4-a716-446655440009' }],
    ['missing item reference', (p: ReturnType<typeof payload>) => { p.history.progress_events[0].item_id = '550e8400-e29b-41d4-a716-446655440009' }],
    ['duplicate event ID', (p: ReturnType<typeof payload>) => { p.history.progress_events.push({ ...p.history.progress_events[0] }) }],
    ['unsupported media type', (p: ReturnType<typeof payload>) => { p.history.progress_events[0].media_type = 'Invalid' }],
    ['extra event field', (p: ReturnType<typeof payload>) => { Object.assign(p.history.progress_events[0], { notes: 'private' }) }],
    ['invalid calendar date', (p: ReturnType<typeof payload>) => { p.history.progress_events[0].occurred_at = '2025-02-30T12:00:00Z' }],
    ['year zero', (p: ReturnType<typeof payload>) => { p.history.progress_events[0].occurred_at = '0000-02-28T12:00:00Z' }],
    ['fraction beyond microseconds', (p: ReturnType<typeof payload>) => { p.history.progress_events[0].occurred_at = '2025-02-28T12:00:00.1234567Z' }],
    ['timezone beyond supported offset', (p: ReturnType<typeof payload>) => { p.history.progress_events[0].occurred_at = '2025-02-28T12:00:00+16:00' }],
    ['timezone missing', (p: ReturnType<typeof payload>) => { p.history.progress_events[0].occurred_at = '2025-02-28T12:00:00' }],
  ])('rejects %s', (_name, mutate) => {
    const invalid = payload()
    mutate(invalid)
    const result = parseBackupHistory(invalid)
    expect(result.history).toBeNull()
    expect(result.error).toBeTruthy()
    expect(result.error).not.toContain('550e8400')
  })

  it('enforces the separate event import limit and exposes the export batch size', () => {
    expect(MAX_HISTORY_BATCH).toBe(500)
    const large = payload()
    large.history.progress_events = Array.from({ length: 50001 }, (_, i) => ({ ...large.history.progress_events[0], id: `550e8400-e29b-41d4-a716-${String(i).padStart(12, '0')}` }))
    expect(parseBackupHistory(large).error).toMatch(/50,000/)
  })

  it('rejects history in share exports', () => {
    const shared = payload() as ReturnType<typeof payload> & { metadata_policy: { scope: string } }
    shared.metadata_policy = { scope: 'share-export' }
    expect(parseBackupHistory(shared).error).toMatch(/Share exports/)
  })
})
