import { describe, expect, it, vi } from 'vitest'
vi.mock('@sentry/nextjs/config', () => ({ withSentryConfig: (config: unknown) => config }))
import config from '../next.config'

describe('server image restrictions', () => {
  it('rejects arbitrary optimizer sources and redirects', () => {
    expect(config.images?.maximumRedirects).toBe(0)
    const patterns = config.images?.remotePatterns ?? []
    expect(patterns.some(pattern => typeof pattern === 'object' && 'hostname' in pattern && pattern.hostname === '**')).toBe(false)
    for (const host of ['image.tmdb.org', 'covers.openlibrary.org']) {
      expect(patterns.some(pattern => typeof pattern === 'object' && 'hostname' in pattern && pattern.hostname === host)).toBe(false)
    }
  })
  it('generates an image CSP that denies disabled and unknown remote hosts', async () => {
    const rules = await config.headers!()
    const csp = rules.find(rule => rule.source === '/(.*)')?.headers.find(header => header.key === 'Content-Security-Policy')?.value
    expect(csp).toContain("img-src 'self' blob:")
    expect(csp).toContain('https://image.tmdb.org/t/p/')
    for (const host of ['covers.openlibrary.org', 'anilist', 'jikan', 'shikimori', 'kitsu', 'https: *']) expect(csp).not.toContain(host)
  })
})
