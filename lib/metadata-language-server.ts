import { cookies } from 'next/headers'
import 'server-only'
import { metadataLanguageCookieName,resolveMetadataLanguage } from './metadata-language'
export async function getRequestMetadataLanguage() {
  return resolveMetadataLanguage((await cookies()).get(metadataLanguageCookieName)?.value)
}
