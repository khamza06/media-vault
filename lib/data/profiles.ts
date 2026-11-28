import 'server-only'

import { createSupabaseServerClient } from '../supabase/server'

export type PublicProfileLookup = {
  displayName: string | null
  id: string
  isPublic: boolean
  username: string
}

type ProfileLookupRow = {
  display_name?: string | null
  id: string
  is_public?: boolean | null
  username: string
}

export async function getProfileByUsername(username: string): Promise<{
  data: PublicProfileLookup | null
  error: { message?: string | null } | null
}> {
  // Public lookup deliberately uses the anonymous client, never the service role.
  const supabase = createSupabaseServerClient()
  const result = await supabase
    .from('profiles')
    .select('id, display_name, username, is_public')
    .eq('username', username)
    .eq('is_public', true)
    .maybeSingle()

  if (result.error || !result.data || result.data.is_public !== true) {
    return {
      data: null,
      error: result.error,
    }
  }

  const row = result.data as ProfileLookupRow

  return {
    data: {
      displayName: row.display_name ?? null,
      id: row.id,
      isPublic: Boolean(row.is_public),
      username: row.username,
    },
    error: null,
  }
}
