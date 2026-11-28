import { describe, expect, it, vi } from 'vitest'
vi.mock('@sentry/nextjs/config', () => ({ withSentryConfig: (config: unknown) => config }))
import config from '../next.config'
describe('development log privacy', () => {
  it('disables argument, authenticated URL and browser forwarding logs', () => {
    expect(config.logging).toMatchObject({serverFunctions:false,incomingRequests:false,browserToTerminal:false})
  })
})
