import 'server-only'

export function safeWikidataTitle(value: unknown): value is string {
  return typeof value === 'string' && value === value.trim() && value.length >= 2 && value.length <= 200 &&
    !/[\x00-\x1f\x7f@]/.test(value) && !/(?:https?:|www\.|mailto:)/i.test(value)
}

export function wikidataUserAgent() {
  const contact = process.env.WIKIDATA_CONTACT ?? ''
  // Operator contact only, never a signed-in user's account address.
  if (!/^(?:https:\/\/[a-z0-9.-]+(?:\/[a-z0-9/_.-]*)?|mailto:[a-z0-9._+-]+@[a-z0-9.-]+\.[a-z]{2,})$/i.test(contact) || contact.length > 200) {
    throw new Error('Wikidata operator contact is not configured.')
  }
  return `MediaVaultDiscovery/0.4 (${contact})`
}

export function wikidataRequestInScope(url: URL, operation: string) {
  if (url.pathname !== '/w/api.php' || url.hash) return false
  const p = url.searchParams
  if ([...p.keys()].some(key => p.getAll(key).length !== 1) || p.get('format') !== 'json' || p.get('maxlag') !== '5') return false
  if (operation === 'search' && p.get('action') === 'wbsearchentities') {
    return [...p.keys()].every(key => ['action','format','maxlag','search','language','uselang','limit','type'].includes(key)) &&
      safeWikidataTitle(p.get('search')) && ['ru','en','ja','ko','zh'].includes(p.get('language') ?? '') &&
      p.get('uselang') === p.get('language') && p.get('limit') === '8' && p.get('type') === 'item'
  }
  return operation === 'details' && p.get('action') === 'wbgetentities' &&
    [...p.keys()].every(key => ['action','format','maxlag','ids','props','languages'].includes(key)) &&
    /^Q[1-9]\d{0,14}(?:\|Q[1-9]\d{0,14}){0,7}$/.test(p.get('ids') ?? '') &&
    p.get('props') === 'labels|aliases|claims|info' && p.get('languages') === 'ru|en|ja|ko|zh'
}
