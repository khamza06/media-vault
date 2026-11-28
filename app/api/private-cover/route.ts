import { getCurrentUser } from '../../../lib/auth/dal'
import { createSupabaseServerClient } from '../../../lib/supabase/server'
import { ALLOWED_COVER_MIME_TYPES, getPrivateCoverPath, isOwnedCoverPath, MAX_COVER_FILE_SIZE, MEDIA_COVERS_BUCKET } from '../../../lib/storage'

export const dynamic = 'force-dynamic'
const headers = {
  'Cache-Control': 'private, no-store, max-age=0',
  'Vary': 'Cookie',
  'X-Content-Type-Options': 'nosniff',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'none'; sandbox",
}

// Every byte read requires a current session and owner-scoped Storage RLS.
// Never redirect to a bearer URL or send the image through Next's shared optimizer.
export async function GET(request: Request) {
  const user = await getCurrentUser()
  if (!user) return new Response(null, { status: 401, headers })
  const path = getPrivateCoverPath(new URL(request.url).searchParams.get('reference'))
  if (!path || !isOwnedCoverPath(path, user.id)) return new Response(null, { status: 404, headers })
  const result = await createSupabaseServerClient(user.accessToken).storage.from(MEDIA_COVERS_BUCKET).download(path)
  if (result.error || !result.data) return new Response(null, { status: 404, headers })
  if (result.data.size > MAX_COVER_FILE_SIZE || !ALLOWED_COVER_MIME_TYPES.some(type => type === result.data.type)) {
    return new Response(null, { status: 415, headers })
  }
  return new Response(result.data, { headers: { ...headers, 'Content-Type': result.data.type } })
}
