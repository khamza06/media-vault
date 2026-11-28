import 'server-only'
import { requireCurrentUser } from '../auth/dal'
import { createSupabaseServerClient } from '../supabase/server'
import { readAllOwnedBackupRows } from './backup-items'
import { parseIndependentWork, type IndependentWorkIdentity } from '../independent-work'
type Link = { id: string; item_id: string; source: string; work_id: string; media_type: string }
export async function getOwnedWorkLinks() {
  const user=await requireCurrentUser()
  const result=await readAllOwnedBackupRows<Link>(createSupabaseServerClient(user.accessToken),user.id,'id,item_id,source,work_id,media_type','item_work_links')
  const missing = /42P01|PGRST205|does not exist|Could not find the table/i.test(result.error?.message ?? '')
  const links: Array<{ itemId:string; identity:IndependentWorkIdentity }>=[]
  for (const row of result.data ?? []) {
    const identity=parseIndependentWork(`${row.source}:${row.work_id}`,row.media_type)
    if (identity) links.push({itemId:row.item_id,identity})
  }
  return { links, error:result.error, schemaReady:!missing }
}
