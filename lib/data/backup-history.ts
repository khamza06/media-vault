import 'server-only'

import { getCurrentUser } from '../auth/dal'
import { createSupabaseServerClient } from '../supabase/server'
import { readAllOwnedBackupRows } from './backup-items'
import { parseBackupHistory, type BackupHistory, type VaultExportProgressEvent } from '../backup-history'

export async function getHistoryForBackupExport(items: Array<{ id: string; type: string }>): Promise<{ history: BackupHistory | undefined; error: string | null }> {
  const user = await getCurrentUser()
  if (!user) return { history: undefined, error: 'Sign in to export private progress history.' }
  const supabase = createSupabaseServerClient(user.accessToken)
  const rows = await readAllOwnedBackupRows<VaultExportProgressEvent>(supabase, user.id,
    'id, user_id, item_id, media_type, from_progress, to_progress, occurred_at', 'progress_events')
  if (rows.error) return { history: undefined, error: 'Could not read all progress history. Private JSON export is disabled to avoid an incomplete backup.' }
  const history: BackupHistory = { source_user_id: user.id, progress_events: rows.data ?? [] }
  const parsed = parseBackupHistory({ app: 'Media Vault', version: 3, items, lists: [], history })
  if (parsed.error) return { history: undefined, error: 'Your vault history changed during export or contains unsupported records. Refresh and review before exporting.' }
  return { history: parsed.history ?? undefined, error: null }
}
