import 'server-only'
import { getCurrentUser } from './auth/dal'
import { createSupabaseServerClient } from './supabase/server'
import type { CatalogDiagnostics } from './catalog-diagnostics'

export class WikidataBudgetError extends Error {
  constructor(readonly retryAfter = 0, readonly reason = 'rpc') { super('Catalog access could not be checked. Please try again later.') }
}
// Ordinary owner JWT only. Do not cancel reservation SQL with a browser signal:
// a lost commit acknowledgement must remain fail-closed, not reopen the budget.
export async function reserveWikidataDiscovery(diagnostics?: CatalogDiagnostics) {
  const deny = (reason: string, retryAfter = 0): never => {
    diagnostics?.({ stage: 'reserve', outcome: 'denied', code: reason })
    throw new WikidataBudgetError(retryAfter, reason)
  }
  const secret = process.env.WIKIDATA_WORKER_SECRET
  if (!secret || !/^[a-f0-9]{64}$/.test(secret)) return deny('unconfigured')
  const user = await getCurrentUser()
  if (!user) return deny('session')
  const client = createSupabaseServerClient(user.accessToken)
  const started = Date.now()
  let result
  try {
    result = await client.rpc('reserve_wikidata_discovery_v2', { p_worker_secret: secret }).abortSignal(AbortSignal.timeout(3000))
  } catch { return deny('rpc') }
  if (Date.now() - started > 3000) return deny('rpc')
  const { data, error } = result
  if (error) return deny(error.code === '42501' ? 'worker-auth' : ['PGRST301', 'PGRST302'].includes(error.code) ? 'session' : 'rpc')
  if (!data || typeof data !== 'object' || typeof data.allowed !== 'boolean') return deny('rpc')
  if (!data.allowed) {
    const reason = data.reason === 'cooldown' ? 'cooldown' : data.reason === 'busy' ? 'busy' : data.reason === 'unconfirmed' ? 'recovery' : 'limit'
    return deny(reason, Number.isFinite(data.retry_after) ? Math.min(86400, Math.max(1, Math.ceil(data.retry_after))) : 20)
  }
  if (typeof data.lease !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(data.lease)) return deny('rpc')
  diagnostics?.({ stage: 'reserve', outcome: 'ok', durationMs: Date.now() - started })
  const lease = data.lease
  return { signal: AbortSignal.timeout(Math.max(1, 15000 - (Date.now() - started))), release: async (cooldownUntil: string | null = null) => {
    const finishStarted = Date.now()
    // Independent cleanup deadline, never the cancelled caller's signal.
    try {
      const finished = await client.rpc('finish_wikidata_discovery_v2', { p_worker_secret: secret, p_lease: lease, p_cooldown_until: cooldownUntil }).abortSignal(AbortSignal.timeout(2000))
      diagnostics?.({ stage: 'finish', outcome: finished?.error ? 'error' : 'ok', code: finished?.error ? 'rpc' : undefined, durationMs: Date.now() - finishStarted })
    } catch { diagnostics?.({ stage: 'finish', outcome: 'error', code: 'rpc', durationMs: Date.now() - finishStarted }) }
    // Failure retains the unconfirmed reservation. No local fallback/recovery.
  } }
}
