import { afterEach, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
import { logCatalogDiagnostic } from '../lib/catalog-diagnostics'
import { wikidataErrorStatus, WikidataDiscoveryError } from '../lib/catalog-errors'
afterEach(() => vi.restoreAllMocks())
it('logs only fixed status diagnostics, excluding exception, query and credentials', () => {
  const log = vi.spyOn(console, 'info').mockImplementation(() => {})
  logCatalogDiagnostic('11111111-1111-4111-8111-111111111111', {
    stage: 'search', outcome: 'error', code: 'raw-private-query', status: 503, durationMs: 5.8,
    ...{ query: 'private query', token: 'private token', message: 'private exception' },
  })
  expect(log).toHaveBeenCalledWith('[catalog]', { requestId:'11111111-1111-4111-8111-111111111111',stage:'search',outcome:'error',code:'unknown',status:503,durationMs:6 })
  expect(JSON.stringify(log.mock.calls)).not.toContain('private')
})
it.each([
  ['wikidata-worker-auth',503],['wikidata-rpc',503],['wikidata-busy',503],
  ['wikidata-rate-limited',429],['wikidata-timeout',504],['wikidata-upstream',502],
  ['wikidata-network',502],['catalog-unauthorized',401],['wikidata-cancelled',499],
] as const)('keeps %s independently classifiable without a fabricated cooldown', (code,status) => {
  expect(wikidataErrorStatus(code)).toBe(status)
  expect(new WikidataDiscoveryError(code).retryAfter).toBe(0)
})
