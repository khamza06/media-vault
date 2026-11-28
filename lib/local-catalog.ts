import 'server-only'

import { createSupabaseServerClient } from './supabase/server'
import { withVerifiedAnimeIdentities } from './catalog-anime-identity'
import { getDefaultStatus } from './media'
import type { CatalogSearchCandidate, CatalogSearchPage } from './catalog-types'
import { isCatalogSearchType, mapCatalogSearchTypeToMediaType, type CatalogSearchType } from './search-safety'

const mediaTypes = new Set(['Anime', 'Manga', 'Manhwa', 'Manhua', 'Movie', 'TV Series', 'Book'])
const workKinds = new Set(['work', 'adaptation', 'season', 'edition'])
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export class LocalCatalogUnavailableError extends Error {
  readonly code = 'local-catalog-unavailable'

  constructor() {
    super('Local catalog search is unavailable.')
    this.name = 'LocalCatalogUnavailableError'
  }
}

type LocalCatalogRow = {
  id: string
  title: string
  media_type: string
  work_kind: string
  alternative_titles: string[]
}

function validRow(value: unknown): value is LocalCatalogRow {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const row = value as Record<string, unknown>
  return typeof row.id === 'string' && uuidPattern.test(row.id) &&
    typeof row.title === 'string' && row.title.trim().length > 0 && row.title.length <= 300 &&
    typeof row.media_type === 'string' && mediaTypes.has(row.media_type) &&
    typeof row.work_kind === 'string' && workKinds.has(row.work_kind) &&
    Array.isArray(row.alternative_titles) && row.alternative_titles.length <= 16 &&
    row.alternative_titles.every(title => typeof title === 'string' && title.length > 0 && title.length <= 300)
}

export async function searchLocalCatalog(
  query: string,
  type?: CatalogSearchType,
  page = 1,
  pageSize = 20
): Promise<CatalogSearchPage> {
  const trimmedQuery = typeof query === 'string' ? query.trim() : ''
  if (trimmedQuery.length < 2 || trimmedQuery.length > 200 ||
      (type !== undefined && (typeof type !== 'string' || !isCatalogSearchType(type))) ||
      !Number.isInteger(page) || page < 1 || page > 100 ||
      !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 20) {
    throw new LocalCatalogUnavailableError()
  }

  try {
    const { data, error } = await createSupabaseServerClient().rpc('search_local_catalog', {
      p_query: trimmedQuery,
      p_type: type ? mapCatalogSearchTypeToMediaType(type) : null,
      p_limit: pageSize + 1,
      p_offset: (page - 1) * pageSize,
    })
    if (error || !Array.isArray(data) || data.length > pageSize + 1 || !data.every(validRow)) {
      throw new LocalCatalogUnavailableError()
    }

    const hasMore = data.length > pageSize
    const candidates: CatalogSearchCandidate[] = data.slice(0, pageSize).map(row => ({
      id: `local:${row.id}`,
      provider: 'Local',
      type: row.media_type,
      title: row.title,
      alternativeTitles: row.alternative_titles,
      subtitle: row.work_kind,
      ...(row.media_type === 'Anime' && row.work_kind === 'season' ? { animeFormat: 'season' as const } : {}),
      score: 1,
      status: getDefaultStatus(row.media_type),
      description: '',
      imageUrl: '',
      genres: '',
      totalProgress: '',
      year: null,
    }))
    return { data: await withVerifiedAnimeIdentities(candidates), hasMore, page, provider: 'Local' }
  } catch {
    throw new LocalCatalogUnavailableError()
  }
}
