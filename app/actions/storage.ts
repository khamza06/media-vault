'use server'

import { randomUUID } from 'node:crypto'
import { requireCurrentUser } from '../../lib/auth/dal'
import { getCoverUploadErrorMessage, MEDIA_COVERS_BUCKET, validateCoverFile } from '../../lib/storage'
import { createSupabaseServerClient } from '../../lib/supabase/server'

// Only small metadata crosses the Server Action. Bytes go straight to Storage,
// avoiding Next's 1 MB action limit and Vercel's function request limit.
export async function prepareCoverUploadAction(file: { size: number; type: string }) {
  const user = await requireCurrentUser()
  const error = file && typeof file.type === 'string' ? validateCoverFile(file) : 'Choose an image file first.'
  if (error) return { error, data: null }
  const supabase = createSupabaseServerClient(user.accessToken)
  // Fresh server-side attestation, never a client flag or a cached rollout claim.
  // Missing migration, denied metadata access and malformed replies block signing.
  try {
    const readiness = await supabase.rpc('private_cover_upload_ready').abortSignal(AbortSignal.timeout(3000))
    if (readiness.error || readiness.data !== true) {
      return { error: 'Private cover uploads are temporarily unavailable. Your existing cover is unchanged.', data: null }
    }
  } catch {
    return { error: 'Private cover uploads are temporarily unavailable. Your existing cover is unchanged.', data: null }
  }
  const extension = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' }[file.type]
  const path = `${user.id}/${Date.now()}-${randomUUID()}.${extension}`
  const bucket = supabase.storage.from(MEDIA_COVERS_BUCKET)
  const signed = await bucket.createSignedUploadUrl(path, { upsert: false })
  if (signed.error || !signed.data) return { error: getCoverUploadErrorMessage(signed.error?.message), data: null }
  return { error: null, data: { path, token: signed.data.token, url: `private-cover:${path}` } }
}
