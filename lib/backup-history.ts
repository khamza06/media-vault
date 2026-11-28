import { mediaTypes } from './media'

export type VaultExportProgressEvent = {
  id: string
  user_id: string
  item_id: string
  media_type: string
  from_progress: number
  to_progress: number
  occurred_at: string
}

export type BackupHistory = {
  source_user_id: string
  progress_events: VaultExportProgressEvent[]
}

export const MAX_HISTORY_BATCH = 500
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function validTimestamp(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}:\d{2})$/.exec(value)
  if (!match) return false
  const [, yearText, monthText, dayText, hourText, minuteText, secondText, , zone] = match
  const year = Number(yearText), month = Number(monthText), day = Number(dayText)
  const hour = Number(hourText), minute = Number(minuteText), second = Number(secondText)
  const days = [31, (year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > days[month - 1] || hour > 23 || minute > 59 || second > 59) return false
  if (zone !== 'Z') {
    const offset = /[+-](\d{2}):(\d{2})$/.exec(zone)!
    if (Number(offset[1]) > 15 || Number(offset[2]) > 59) return false
  }
  return Number.isFinite(Date.parse(value))
}

export function parseBackupHistory(value: unknown): { history: BackupHistory | null; error: string | null } {
  if (!record(value) || value.version !== 3) return { history: null, error: null }
  const fail = (error: string) => ({ history: null, error })
  if (value.app !== 'Media Vault' || !Array.isArray(value.items) || !Array.isArray(value.lists)) {
    return fail('Backup v3 must contain Media Vault items, lists, and history.')
  }
  if (record(value.metadata_policy) && value.metadata_policy.scope === 'share-export') {
    return fail('Share exports cannot contain private progress history.')
  }
  if (!record(value.history) || typeof value.history.source_user_id !== 'string' || !UUID.test(value.history.source_user_id)) return fail('Backup history needs a valid source user ID.')
  if (!Array.isArray(value.history.progress_events)) return fail('Backup history needs a progress events array.')
  const events = value.history.progress_events
  if (events.length > 50000) return fail('Backup history exceeds the 50,000 event import limit.')
  const items = new Map<string, string>()
  for (const item of value.items) {
    if (!record(item) || typeof item.id !== 'string' || !UUID.test(item.id) || items.has(item.id) || typeof item.type !== 'string' || !(mediaTypes as readonly string[]).includes(item.type)) {
      return fail('Backup v3 items need unique valid IDs and supported media types.')
    }
    items.set(item.id, item.type)
  }
  const sourceId = value.history.source_user_id as string
  const ids = new Set<string>()
  const progressEvents: VaultExportProgressEvent[] = []
  const fields = ['id', 'user_id', 'item_id', 'media_type', 'from_progress', 'to_progress', 'occurred_at']
  for (const event of events) {
    if (!record(event) || Object.keys(event).length !== fields.length || fields.some(field => !Object.hasOwn(event, field))) {
      return fail('Backup history events must use the supported fields only.')
    }
    if (typeof event.id !== 'string' || !UUID.test(event.id) || ids.has(event.id)) return fail('Backup history event IDs must be unique valid IDs.')
    if (event.user_id !== sourceId) return fail('Backup history contains an event from another user.')
    if (typeof event.item_id !== 'string' || !items.has(event.item_id)) return fail('Backup history references an item missing from this backup.')
    // Historical type is a snapshot: a user may since have corrected the item's classification.
    if (typeof event.media_type !== 'string' || !(mediaTypes as readonly string[]).includes(event.media_type)) return fail('Backup history has an unsupported media type.')
    if (typeof event.from_progress !== 'number' || !Number.isInteger(event.from_progress) || event.from_progress < 0 || event.from_progress > 2147483647 ||
        typeof event.to_progress !== 'number' || !Number.isInteger(event.to_progress) || event.to_progress < 0 || event.to_progress > 2147483647 || event.from_progress === event.to_progress) {
      return fail('Backup history progress values must be different nonnegative integers.')
    }
    if (!validTimestamp(event.occurred_at)) return fail('Backup history timestamps must be valid ISO dates with a timezone.')
    ids.add(event.id)
    progressEvents.push({ id: event.id, user_id: event.user_id as string, item_id: event.item_id, media_type: event.media_type as string, from_progress: event.from_progress, to_progress: event.to_progress, occurred_at: event.occurred_at })
  }
  return { history: { source_user_id: sourceId, progress_events: progressEvents }, error: null }
}
