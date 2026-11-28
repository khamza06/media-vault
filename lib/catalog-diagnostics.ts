import 'server-only'

export type CatalogDiagnostic = {
  stage: 'request' | 'reserve' | 'search' | 'details' | 'finish' | 'response'
  outcome: 'ok' | 'denied' | 'error' | 'cancelled'
  code?: string
  status?: number
  durationMs?: number
}
export type CatalogDiagnostics = (event: CatalogDiagnostic) => void

const safeCodes = new Set(['unknown','unconfigured','session','worker-auth','rpc','cooldown','busy','recovery','limit','wikidata-unavailable','wikidata-unconfigured','wikidata-rate-limited','wikidata-busy','wikidata-invalid-query','wikidata-worker-auth','wikidata-rpc','wikidata-timeout','wikidata-upstream','wikidata-network','wikidata-cancelled','catalog-unauthorized'])

// Fixed event schema only. Never accept exception messages, request bodies or URLs.
export function logCatalogDiagnostic(requestId: string, event: CatalogDiagnostic) {
  console.info('[catalog]', {
    requestId: /^[a-f0-9-]{36}$/i.test(requestId) ? requestId : undefined,
    stage: event.stage,
    outcome: event.outcome,
    code: event.code && safeCodes.has(event.code) ? event.code : 'unknown',
    status: Number.isInteger(event.status) && event.status! >= 100 && event.status! <= 599 ? event.status : undefined,
    durationMs: Number.isFinite(event.durationMs) ? Math.min(60_000, Math.max(0, Math.round(event.durationMs!))) : undefined,
  })
}
