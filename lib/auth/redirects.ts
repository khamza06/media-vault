import type { EmailOtpType } from '@supabase/supabase-js'

import { getSafeInternalPath } from '../navigation'
export const AUTH_LINK_HEADERS = {
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
}
const emailOtpTypes: readonly EmailOtpType[] = [
  'email', 'signup', 'recovery', 'invite', 'magiclink', 'email_change',
]

export function getSafeAuthNextPath(value: string | null) {
  return getSafeInternalPath(value) ?? '/'
}

export function getEmailOtpType(value: string | null): EmailOtpType | null {
  return emailOtpTypes.find((type) => type === value) ?? null
}
