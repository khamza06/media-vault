// Personal uploads stay private; this does not authorize shared catalog artwork.
export function coverUploadsEnabled(): boolean { return true }

export const MEDIA_COVERS_BUCKET = 'media-covers'
export const MAX_COVER_FILE_SIZE = 5 * 1024 * 1024
export const ALLOWED_COVER_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
] as const

export function validateCoverFile(file: { size: number; type: string }) {
  if (!Number.isSafeInteger(file.size) || file.size <= 0) return 'Choose an image file first.'
  if (file.size > MAX_COVER_FILE_SIZE) return 'Cover image must be 5 MB or smaller.'
  if (!ALLOWED_COVER_MIME_TYPES.includes(file.type as (typeof ALLOWED_COVER_MIME_TYPES)[number])) {
    return 'Only JPG, PNG, WEBP, and GIF covers are supported.'
  }
  return null
}

export function getPublicCoverPath(url: string) {
  const privatePath = getPrivateCoverPath(url)
  if (privatePath) return privatePath
  const marker = `/storage/v1/object/public/${MEDIA_COVERS_BUCKET}/`
  const markerIndex = url.indexOf(marker)

  if (markerIndex === -1) {
    return null
  }

  const path = url.slice(markerIndex + marker.length)
  try { return path.length > 0 ? decodeURIComponent(path) : null } catch { return null }
}

export function isOwnedCoverPath(path: string, userId: string) {
  return path.startsWith(`${userId}/`)
}

export function getCoverUploadErrorMessage(message?: string | null) {
  if (!message) {
    return 'Failed to upload cover image.'
  }

  const normalized = message.toLowerCase()

  if (normalized.includes('bucket') && normalized.includes('not found')) {
    return 'Storage bucket is not set up yet. Open Setup and run the storage migration.'
  }

  if (normalized.includes('mime') || normalized.includes('content type')) {
    return 'Only JPG, PNG, WEBP, and GIF covers are supported.'
  }

  return message
}

// A reference is not a bearer credential and never authorizes access by itself.
export function getPrivateCoverPath(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null
  const match = /^private-cover:([0-9a-f-]{36}\/[0-9]+-[0-9a-f-]{36}\.(?:jpg|png|webp|gif))$/.exec(value)
  return match?.[1] ?? null
}
export function privateCoverDeliveryUrl(value: string | null | undefined): string | null {
  return getPrivateCoverPath(value) ? `/api/private-cover?reference=${encodeURIComponent(value!)}` : null
}
