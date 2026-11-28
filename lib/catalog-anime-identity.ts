import 'server-only'

import type { AnimeFormat, CatalogSearchCandidate } from './catalog-types'
import { isAnimeMangaType, parseIndependentWork, type IndependentWorkIdentity } from './independent-work'
import { requireCurrentUser } from './auth/dal'
import { createSupabaseServerClient } from './supabase/server'
import verifiedCatalog from './verified-anime-manga.json'

type Client = ReturnType<typeof createSupabaseServerClient>
type AnimeMangaMapping = {
  qid: string
  workId: string
  type: string
  workKind: string
}

const maxMappings = 40
const reviewedWorks = new Map(verifiedCatalog.works.map(work => [work.qid, work]))

async function readMappings(client: Client, column: 'work_id' | 'external_id', ids: string[]) {
  if (ids.length === 0) return []
  const { data, error } = await client.from('catalog_external_ids')
    .select('work_id, external_id, catalog_works!inner(media_type, work_kind)')
    .eq('namespace', 'wikidata').eq('entity_kind', 'item').in(column, ids).limit(maxMappings + 1).abortSignal(AbortSignal.timeout(2500))
  if (error || !Array.isArray(data) || data.length > maxMappings) {
    throw new Error('Catalog identity lookup unavailable.')
  }
  return data.map((row): AnimeMangaMapping => {
    // PostgREST returns the referenced work as a to-one object.
    const work: unknown = row.catalog_works
    if (!work || typeof work !== 'object' || !('media_type' in work) || !('work_kind' in work) ||
      typeof work.media_type !== 'string' || typeof work.work_kind !== 'string' ||
      !parseIndependentWork(`local:${row.work_id}`, work.media_type) ||
      !parseIndependentWork(`wikidata:${row.external_id}`, work.media_type)) {
      throw new Error('Catalog identity could not be verified.')
    }
    return { workId: row.work_id, qid: row.external_id, type: work.media_type, workKind: work.work_kind }
  })
}

async function verifiedMappings(client: Client, identities: IndependentWorkIdentity[]) {
  const local = identities.filter(item => item.source === 'local').map(item => item.id)
  const qids = identities.filter(item => item.source === 'wikidata').map(item => item.id)
  const external = await readMappings(client, 'external_id', qids)
  // Check the reverse direction too. Two QIDs pointing to one UUID are ambiguous.
  const all = await readMappings(client, 'work_id', [...new Set([...local, ...external.map(row => row.workId)])])
  const counts = new Map<string, number>()
  for (const row of all) counts.set(row.workId, (counts.get(row.workId) ?? 0) + 1)
  return all.filter(row => counts.get(row.workId) === 1)
}

function mappingFor(rows: AnimeMangaMapping[], identity: IndependentWorkIdentity) {
  return rows.find(row => row.type === identity.mediaType &&
    (identity.source === 'local' ? row.workId === identity.id : row.qid === identity.id))
}

function verifiedFormat(value: unknown): AnimeFormat | undefined {
  return value === 'film' || value === 'series' || value === 'season' ? value : undefined
}

async function readCatalogAnimeFormats(client: Client, ids: string[]) {
  const formats = new Map<string, AnimeFormat>()
  if (!ids.length) return formats
  try {
    const { data, error } = await client.from('catalog_works').select('id, anime_format, work_kind')
      .eq('media_type', 'Anime').in('id', ids).abortSignal(AbortSignal.timeout(2500))
    if (error) return formats
    for (const row of data ?? []) {
      const format = verifiedFormat(row.anime_format) ?? (row.work_kind === 'season' ? 'season' : undefined)
      if (format) formats.set(row.id, format)
    }
  } catch {
    // An older catalog or an unavailable read still supports existing discovery.
  }
  return formats
}

export async function withVerifiedAnimeIdentities(candidates: CatalogSearchCandidate[]) {
  const identities = candidates.flatMap(candidate => {
    const identity = parseIndependentWork(candidate.id, candidate.type)
    return identity && isAnimeMangaType(candidate.type) ? [identity] : []
  })
  if (!identities.length) return candidates
  let rows: AnimeMangaMapping[]
  let formats: Map<string, AnimeFormat>
  try {
    const client = createSupabaseServerClient()
    // Search remains usable on mapping failure. The saving path still checks it.
    rows = await verifiedMappings(client, identities).catch(() => [])
    const localAnimeIds = identities.filter(item => item.source === 'local' && item.mediaType === 'Anime').map(item => item.id)
    formats = await readCatalogAnimeFormats(client, [...new Set([
      ...localAnimeIds, ...rows.filter(row => row.type === 'Anime').map(row => row.workId),
    ])])
  } catch {
    return candidates
  }

  return candidates.map(candidate => {
    const identity = parseIndependentWork(candidate.id, candidate.type)
    if (!identity || !isAnimeMangaType(candidate.type)) return candidate
    const link = mappingFor(rows, identity)
    if (!link || (identity.source === 'wikidata' && candidate.wikidataFacts?.workKind !== link.workKind)) {
      const format = identity.source === 'local' ? formats.get(identity.id) : undefined
      return format ? { ...candidate, animeFormat: format } : candidate
    }
    const verifiedWorkAlias = identity.source === 'local' ? `wikidata:${link.qid}` : `local:${link.workId}`
    const reviewed = reviewedWorks.get(link.qid)
    const format = reviewed?.type === candidate.type && reviewed.workKind === link.workKind
      ? verifiedFormat(reviewed.animeFormat) : undefined
    return { ...candidate, verifiedWorkAlias, animeFormat: formats.get(link.workId) ?? candidate.animeFormat ?? format }
  })
}

export async function getOwnedAnimeFormat(itemId: string): Promise<AnimeFormat | undefined> {
  const user = await requireCurrentUser()
  const client = createSupabaseServerClient(user.accessToken)
  try {
    const { data, error } = await client.from('item_work_links').select('source, work_id')
      .eq('item_id', itemId).eq('user_id', user.id).eq('media_type', 'Anime')
      .abortSignal(AbortSignal.timeout(2500)).maybeSingle()
    if (error || !data) return undefined
    const identity = parseIndependentWork(`${data.source}:${data.work_id}`, 'Anime')
    if (!identity) return undefined
    const mapping = mappingFor(await verifiedMappings(client, [identity]).catch(() => []), identity)
    const localId = identity.source === 'local' ? identity.id : mapping?.workId
    const format = localId ? (await readCatalogAnimeFormats(client, [localId])).get(localId) : undefined
    const reviewed = mapping ? reviewedWorks.get(mapping.qid)
      : identity.source === 'wikidata' ? reviewedWorks.get(identity.id) : undefined
    return format ?? (reviewed?.type === 'Anime' &&
      (!mapping || reviewed.workKind === mapping.workKind) ? verifiedFormat(reviewed.animeFormat) : undefined)
  } catch {
    return undefined
  }
}

export async function animeWorkSaveTarget(
  client: Client, ownerId: string, identity: IndependentWorkIdentity,
) {
  const mapping = mappingFor(await verifiedMappings(client, [identity]), identity)
  if (!mapping) return { target: identity, alreadySaved: null }

  // Read both owner identities to preserve existing progress and personal metadata.
  const { data, error } = await client.from('item_work_links').select('item_id, source, work_id')
    .eq('user_id', ownerId).eq('media_type', identity.mediaType)
    .in('source', ['local', 'wikidata']).in('work_id', [mapping.workId, mapping.qid]).limit(2)
    .abortSignal(AbortSignal.timeout(2500))
  if (error || !Array.isArray(data)) throw new Error('Could not check existing catalog entries.')
  const existing = data.find(row => row.source === identity.source && row.work_id === identity.id) ?? data[0]
  if (existing) return { target: identity, alreadySaved: existing.item_id as string }
  // Both entry points use the same stable key and the existing atomic RPC.
  const target: IndependentWorkIdentity = { ...identity, source: 'local', id: mapping.workId }
  return { target, alreadySaved: null }
}
