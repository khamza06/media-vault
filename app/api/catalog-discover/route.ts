import { getCurrentUser } from '../../../lib/auth/dal'
import { rankLibraryRecommendations } from '../../../lib/catalog-recommendations'
import { getTmdbDiscovery } from '../../../lib/catalog-search'
import { isMetadataLanguage, resolveMetadataLanguage } from '../../../lib/metadata-language'
import { getRequestMetadataLanguage } from '../../../lib/metadata-language-server'
import { createSupabaseServerClient } from '../../../lib/supabase/server'
import type { TmdbDiscoveryCategory } from '../../../lib/tmdb'

const feeds = [
  'trending', 'popular', 'top_rated', 'upcoming', 'now_playing', 'on_the_air',
  'genre', 'similar', 'recommendations', 'for_you',
] as const satisfies readonly (TmdbDiscoveryCategory | 'for_you')[]

const headers = { 'Cache-Control': 'private, no-store' }

function positiveInteger(value: string | null, max: number) {
  if (value === null || !/^[1-9]\d{0,9}$/.test(value)) return undefined
  const number = Number(value)
  return number <= max ? number : undefined
}

export async function GET(request: Request) {
  const user = await getCurrentUser()
  if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401, headers })

  const params = new URL(request.url).searchParams
  const kind = params.get('kind')
  const rawFeed = params.get('feed')
  const feed = feeds.find(candidate => candidate === rawFeed)
  const page = positiveInteger(params.get('page') ?? '1', 500)
  const genreId = positiveInteger(params.get('genre'), 2147483647)
  const year = positiveInteger(params.get('year'), new Date().getUTCFullYear() + 10)
  const id = positiveInteger(params.get('id'), 2147483647)
  const language = params.get('language')
  const related = feed === 'similar' || feed === 'recommendations'
  if ((kind !== 'movie' && kind !== 'tv') || !feed || !page ||
    (params.has('year') && (!year || year < 1870)) ||
    (language !== null && !isMetadataLanguage(language)) ||
    (feed === 'genre' ? !genreId : params.has('genre')) ||
    (related ? !id : params.has('id')) ||
    ((feed === 'upcoming' || feed === 'now_playing') && kind !== 'movie') ||
    (feed === 'on_the_air' && kind !== 'tv')) {
    return Response.json({ error: 'Invalid discovery filters.' }, { status: 400, headers })
  }
  const metadataLanguage = resolveMetadataLanguage(language ?? await getRequestMetadataLanguage())

  try {
    // The provider receives the same public feed request for all viewers. Personalization occurs here.
    const found = await getTmdbDiscovery(feed === 'for_you' ? 'popular' : feed, kind, {
      page, year, metadataLanguage, genreId, id, signal: request.signal, userKey: user.id,
    })
    if (feed !== 'for_you') return Response.json(found, { headers })

    const library = await createSupabaseServerClient(user.accessToken)
      .from('items').select('external_source, external_id, genres, status, rating, favorite')
      .eq('user_id', user.id).eq('type', kind === 'movie' ? 'Movie' : 'TV Series')
      .order('created_at', { ascending: false }).limit(200)
    if (library.error) return Response.json({ error: 'Library recommendations are unavailable.' }, { status: 503, headers })
    return Response.json({
      ...found, data: rankLibraryRecommendations(found.data, library.data ?? [], kind),
    }, { headers })
  } catch (error) {
    const limited = error instanceof Error && 'status' in error && error.status === 429
    const retryAfter = limited && 'retryAfter' in error ? Number(error.retryAfter) : 0
    const responseHeaders = Number.isSafeInteger(retryAfter) && retryAfter > 0
      ? { ...headers, 'Retry-After': String(retryAfter) } : headers
    return Response.json({
      error: limited ? 'TMDB is busy. Try again later.' : 'This feed is unavailable. You can still search the Local Catalog.',
    }, { status: limited ? 429 : 503, headers: responseHeaders })
  }
}
