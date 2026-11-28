import { getCurrentUser } from '../../../lib/auth/dal'
import { isMetadataLanguage, resolveMetadataLanguage } from '../../../lib/metadata-language'
import { getRequestMetadataLanguage } from '../../../lib/metadata-language-server'
import { parseProviderMediaId } from '../../../lib/provider-ids'
import { getTmdbCollectionParts, getTmdbSeasonEpisodes } from '../../../lib/tmdb'

const headers = { 'Cache-Control': 'private, no-store' }

export async function GET(request: Request) {
  const user = await getCurrentUser()
  if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401, headers })

  const params = new URL(request.url).searchParams
  const kind = params.get('kind')
  const id = params.get('id')
  const season = params.get('season')
  const language = params.get('language')
  const mediaId = kind === 'season'
    ? parseProviderMediaId(id, 'tmdb', 'tv')
    : id && /^[1-9]\d{0,9}$/.test(id) ? parseProviderMediaId(id, 'tmdb', 'movie') : null
  if (!mediaId || (kind !== 'season' && kind !== 'collection') ||
    (kind === 'season' ? season === null || !/^(?:0|[1-9]\d?|100)$/.test(season) : season !== null) ||
    (language !== null && !isMetadataLanguage(language))) {
    return Response.json({ error: 'Invalid related title request.' }, { status: 400, headers })
  }

  try {
    const metadataLanguage = resolveMetadataLanguage(language ?? await getRequestMetadataLanguage())
    const data = kind === 'season'
      ? await getTmdbSeasonEpisodes(mediaId, Number(season), metadataLanguage, request.signal, user.id)
      : await getTmdbCollectionParts(mediaId, metadataLanguage, request.signal, user.id)
    return data ? Response.json({ data }, { headers })
      : Response.json({ error: 'These details are unavailable.' }, { status: 404, headers })
  } catch (error) {
    const limited = error instanceof Error && 'status' in error && error.status === 429
    const retryAfter = limited && 'retryAfter' in error ? Number(error.retryAfter) : 0
    const responseHeaders = Number.isSafeInteger(retryAfter) && retryAfter > 0
      ? { ...headers, 'Retry-After': String(retryAfter) } : headers
    return Response.json({ error: 'These details are temporarily unavailable.' }, { status: limited ? 429 : 503, headers: responseHeaders })
  }
}
