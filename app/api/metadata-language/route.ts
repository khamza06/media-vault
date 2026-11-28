import { cookies } from 'next/headers'
import { isMetadataLanguage, metadataLanguageCookieName } from '../../../lib/metadata-language'

export async function POST(request: Request) {
  let payload: unknown
  try { payload = await request.json() } catch { return Response.json({ error: 'Invalid request body.' }, { status: 400 }) }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) || !('metadataLanguage' in payload) || !isMetadataLanguage(payload.metadataLanguage)) {
    return Response.json({ error: 'Choose a supported metadata language.' }, { status: 400 })
  }
  const store = await cookies()
  store.set(metadataLanguageCookieName, payload.metadataLanguage, { httpOnly: false, maxAge: 31536000, path: '/', sameSite: 'lax', secure: process.env.NODE_ENV === 'production' })
  return Response.json({ success: true, metadataLanguage: payload.metadataLanguage }, { headers: { 'Cache-Control': 'private, no-store' } })
}
