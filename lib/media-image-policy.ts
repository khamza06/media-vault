import { privateCoverDeliveryUrl } from './storage'
const tmdbImagePattern = /^https:\/\/image\.tmdb\.org\/t\/p\/(?:w(?:45|92|154|185|300|342|500|780|1280)|h632|original)\/[a-z0-9_-]+\.(?:jpg|jpeg|png|webp)$/i

export function isTmdbPreviewImage(value: string) {
  return tmdbImagePattern.test(value)
}

/** Returns the original image URL only when it belongs to an approved image source. */
export function getLegacyImageDisplayUrl(value: string | null | undefined): string | null {
  // Transport allowlisting is not content permission. Stored URLs lack field-level rights evidence.
  // A local blob is an explicit private preview and is never exported or published.
  return privateCoverDeliveryUrl(value) ?? (typeof value === 'string' && value.startsWith('blob:') ? value : null)
}

export function getAllowedMediaImageUrl(value: string | null | undefined): string | null {
  if (typeof value !== 'string' || !value.trim()) return null
  const input = value.trim()

  // Same-origin paths and temporary browser blob previews do not contact a remote host.
  if (input.startsWith('/') && !input.startsWith('//') && !input.includes('\\')) return input
  if (input.startsWith('blob:')) return input

  let url: URL
  try {
    url = new URL(input)
  } catch {
    return null
  }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null

  if (url.protocol === 'https:' && url.port) return null
  if (isTmdbPreviewImage(input)) return input

  const configuredSupabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  if (configuredSupabaseUrl) {
    try {
      const supabaseOrigin = new URL(configuredSupabaseUrl).origin
      if (url.origin === supabaseOrigin && url.pathname.startsWith('/storage/v1/object/public/media-covers/')) return input
    } catch {
      // An invalid public URL cannot authorize an image origin.
    }
  }
  return null
}
