import 'server-only'

import type { CatalogSearchCandidate } from './catalog-types'
import { parseIndependentWork } from './independent-work'
import { parseProviderMediaId } from './provider-ids'
import { createSupabaseServerClient } from './supabase/server'

export async function verifiedLocalTmdbIds(
  candidates: CatalogSearchCandidate[],
  mediaType: 'movie' | 'tv',
): Promise<Map<number, string>> {
  const expectedType = mediaType === 'movie' ? 'Movie' : 'TV Series'
  const ids = candidates.flatMap(candidate => {
    if (candidate.subtitle === 'season' || candidate.subtitle === 'edition') return []
    const identity = parseIndependentWork(candidate.id, candidate.type)
    return identity?.source === 'local' && identity.mediaType === expectedType && candidate.provider === 'Local'
      ? [identity.id] : []
  }).slice(0, 20)
  const mapping = new Map<number, string>()
  if (ids.length === 0) return mapping
  try {
    // Table RLS admits only verified IDs belonging to visible, reviewed works.
    const { data, error } = await createSupabaseServerClient().from('catalog_external_ids')
      .select('work_id, external_id').eq('namespace', 'tmdb').eq('entity_kind', mediaType)
      .in('work_id', ids).limit(40)
    if (!error) {
      for (const row of data ?? []) {
        const id = parseProviderMediaId(row.external_id, 'tmdb', mediaType)
        if (id !== null && ids.includes(row.work_id)) mapping.set(id, `local:${row.work_id}`)
      }
    }
  } catch {
    // An unavailable identifier lookup leaves independent records distinct.
  }
  return mapping
}
