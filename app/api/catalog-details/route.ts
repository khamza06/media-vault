import { getCurrentUser } from '../../../lib/auth/dal'
import { getTmdbCandidateById } from '../../../lib/catalog-search'
import { getRequestMetadataLanguage } from '../../../lib/metadata-language-server'
import { resolveMetadataLanguage } from '../../../lib/metadata-language'
import { parseProviderMediaId } from '../../../lib/provider-ids'

const headers = { 'Cache-Control': 'private, no-store' }

export async function POST(request: Request) {
  const user = await getCurrentUser()
  if (!user) {
    return Response.json({ error: 'Unauthorized' }, { status: 401, headers })
  }
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return Response.json({ error: 'Invalid request body.' }, { status: 400, headers })
  }
  const input = body as { id?: unknown; type?: unknown; metadataLanguage?: unknown } | null
  if (!input || typeof input.id !== 'string' || (input.type !== 'movie' && input.type !== 'series')) {
    return Response.json({ error: 'Invalid catalog item.' }, { status: 400, headers })
  }
  const type = input.type === 'movie' ? 'movie' : 'tv'
  const id = parseProviderMediaId(input.id, 'tmdb', type)
  if (!id) return Response.json({ error: 'Invalid catalog item.' }, { status: 400, headers })
  try {
    const data = await getTmdbCandidateById(id, type, resolveMetadataLanguage(input.metadataLanguage ?? await getRequestMetadataLanguage()), request.signal, user.id)
    return data ? Response.json({ data }, { headers }) : Response.json({ error: 'Provider details are unavailable. You can still review this title before saving.' }, { status: 502, headers })
  } catch (error) {
    const limited = error instanceof Error && 'status' in error && error.status === 429
    const retryAfter = limited && 'retryAfter' in error ? Number(error.retryAfter) : 0
    const responseHeaders = Number.isSafeInteger(retryAfter) && retryAfter > 0
      ? { ...headers, 'Retry-After': String(retryAfter) } : headers
    return Response.json({ error: 'Provider details are unavailable. You can still review this title before saving.' }, { status: limited ? 429 : 503, headers: responseHeaders })
  }
}
