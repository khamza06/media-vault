import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
const migration = readFileSync('supabase/migrations/20261029185821_backup_progress_event_restore.sql', 'utf8')
const ownerPolicy = readFileSync('supabase/migrations/20261028125530_restrict_item_notes_to_owners.sql', 'utf8')
const journalPolicy = readFileSync('supabase/migrations/20261029082618_daily_progress_activity.sql', 'utf8')
const ownerIdentity = readFileSync('supabase/migrations/20261030121253_owner_scoped_progress_event_identity.sql', 'utf8')
describe('history/public authorization assumptions (static only)', () => {
  it('scopes replay uniqueness to the authenticated owner while retaining UUID ordering', () => {
    expect(ownerIdentity).toContain('PRIMARY KEY (user_id, id)')
    expect(ownerIdentity).toContain('ON CONFLICT (user_id, id) DO NOTHING')
    expect(ownerIdentity).toContain('owner_id uuid := auth.uid()')
    expect(ownerIdentity).toContain('i.id = target_id AND i.user_id = owner_id FOR KEY SHARE')
    expect(ownerIdentity).toContain('e.user_id=owner_id AND e.item_id=target_id')
    expect(ownerIdentity).not.toMatch(/\bUPDATE\s+(?:public\.)?(?:items|progress_events)\b|\bDELETE FROM\b|\bTRUNCATE\s+(?:TABLE\s+)?public\./i)
    expect(ownerIdentity).not.toMatch(/GRANT\s+(INSERT|UPDATE|DELETE|ALL)\b/i)
  })
  it('keeps private base rows owner-restricted even if an old permissive public policy remains', () => {
    expect(ownerPolicy).toContain('AS RESTRICTIVE FOR SELECT TO anon, authenticated')
    expect(ownerPolicy).toContain('USING ((SELECT auth.uid()) = user_id)')
    expect(journalPolicy).toContain('FOR SELECT TO authenticated USING ((SELECT auth.uid()) = user_id)')
  })
  it('limits the definer RPC to authenticated owned targets without opening direct table writes', () => {
    expect(migration).toContain("owner_id uuid := auth.uid()")
    expect(migration).toContain("IF owner_id IS NULL")
    expect(migration).toContain("SET search_path = ''")
    expect(migration).toContain('i.id = target_id AND i.user_id = owner_id FOR KEY SHARE')
    expect(migration).toContain('FROM PUBLIC, anon;')
    expect(migration).toContain('TO authenticated;')
    expect(migration).not.toMatch(/GRANT\s+(INSERT|UPDATE|DELETE|ALL)\b/i)
  })
  it('preserves event IDs/times, skips exact replays and never rewrites current tracking or events', () => {
    expect(migration).toContain('ON CONFLICT (id) DO NOTHING')
    expect(migration).toContain('e.user_id=owner_id AND e.item_id=target_id')
    expect(migration).toContain('e.occurred_at=event_time')
    expect(migration).not.toMatch(/\bUPDATE\s+(?:public\.)?(?:items|progress_events)\b|\bDELETE FROM\b|\bTRUNCATE\s+(?:TABLE\s+)?public\./i)
  })
})
