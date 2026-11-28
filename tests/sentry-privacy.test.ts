import { describe, expect, it, vi } from 'vitest'
import { NodeClient } from '@sentry/node'
import type { ErrorEvent, EventHint } from '@sentry/nextjs'
import { filterSentryEvent, sentryPrivacyOptions } from '../lib/sentry-privacy'

const mocks = vi.hoisted(() => ({ init: vi.fn(), captureRouterTransitionStart: vi.fn(), build: vi.fn((config: unknown) => config) }))
vi.mock('@sentry/nextjs', () => ({ init: mocks.init, captureRouterTransitionStart: mocks.captureRouterTransitionStart }))
vi.mock('@sentry/nextjs/config', () => ({ withSentryConfig: mocks.build }))

const secret = 'SYNTHETIC_PRIVATE_NOTE_password_cookie_token_person@example.invalid'
function sensitiveEvent(): ErrorEvent {
  return {
    type: undefined, event_id: 'a'.repeat(32), timestamp: 1234,
    message: secret, logentry: { message: secret },
    user: { email: secret, ip_address: secret, id: secret },
    request: { url: `https://example.invalid/${secret}?token=${secret}`, headers: { Cookie: secret, Authorization: secret }, data: secret, cookies: { session: secret } },
    extra: { notes: secret }, tags: { email: secret },
    contexts: { private: { body: secret } }, transaction: secret,
    breadcrumbs: [{ category: 'console', message: secret, data: { body: secret } }],
    exception: { values: [{ type: 'TypeError', value: secret,
      mechanism: { type: secret, data: { password: secret } },
      stacktrace: { frames: [{
        filename: `https://example.invalid/_next/static/chunks/app/page-ab12cd34.js?token=${secret}#${secret}`,
        lineno: 12, colno: 3, function: secret, vars: { secret },
        abs_path: secret, context_line: secret, pre_context: [secret], post_context: [secret],
      }] },
    }] },
  }
}

describe('Sentry beta privacy boundary', () => {
  it('retains error type and compiled stack coordinates, removes every free-text/context channel', () => {
    const input = sensitiveEvent()
    const hint: EventHint = { attachments: [{ filename: secret, data: secret }] }
    const output = filterSentryEvent(input, hint)
    expect(output).toEqual({ type: undefined, event_id: 'a'.repeat(32), timestamp: 1234,
      level: 'error', platform: 'javascript', exception: { values: [{ type: 'TypeError',
        value: 'Error details withheld for privacy.', stacktrace: { frames: [{
          filename: '/_next/static/chunks/page-ab12cd34.js', lineno: 12, colno: 3,
        }] },
      }] } })
    expect(JSON.stringify(output)).not.toContain(secret)
    expect(hint.attachments).toEqual([])
    expect(input.request?.data).toBe(secret) // Never mutate application error data.
  })

  it.each([
    `https://example.invalid/auth/${secret}`, `C:\\Users\\${secret}\\private.ts`,
    `/_next/static/../${secret}.js`, `/_next/static/%2e%2e/${secret}.js`,
    '/_next/static/chunks/plaintext-password.js',
  ])('rejects non-asset and traversal stack paths: %s', filename => {
    const event = sensitiveEvent()
    event.exception!.values![0] = { type: secret, value: secret, stacktrace: { frames: [{ filename, function: secret, lineno: 2 }] } }
    expect(filterSentryEvent(event, {})?.exception?.values?.[0]).toEqual({
      type: 'Error', value: 'Error details withheld for privacy.', stacktrace: { frames: [{ lineno: 2 }] },
    })
  })

  it('drops message-only events and all breadcrumbs/logs/metrics/transactions', () => {
    expect(filterSentryEvent({ type: undefined, message: secret }, {})).toBeNull()
    expect(sentryPrivacyOptions.beforeBreadcrumb()).toBeNull()
    expect(sentryPrivacyOptions.beforeSendTransaction()).toBeNull()
    expect(sentryPrivacyOptions.beforeSendLog()).toBeNull()
    expect(sentryPrivacyOptions.beforeSendMetric()).toBeNull()
  })

  it('keeps automatic error capture but denies Replay, sessions, tracing and unknown integrations', () => {
    const names = ['GlobalHandlers', 'OnUncaughtException', 'OnUnhandledRejection',
      'Replay', 'BrowserTracing', 'BrowserSession', 'RequestSession', 'Console', 'Http', 'Feedback', 'FutureIntegration']
    const integrations = names.map(name => ({ name }))
    expect(sentryPrivacyOptions.integrations(integrations).map(value => value.name)).toEqual(names.slice(0, 3))
  })

  it('applies the same restrictive configuration to browser, server and edge and keeps router transitions as a no-op', async () => {
    const clientMod = await import('../instrumentation-client')
    await import('../sentry.server.config')
    await import('../sentry.edge.config')
    expect(mocks.init).toHaveBeenCalledTimes(3)
    for (const [options] of mocks.init.mock.calls) {
      expect(options).toMatchObject({ sendDefaultPii: false, enableLogs: false, enableMetrics: false,
        debug: false, sendClientReports: false, tracesSampleRate: 0,
        replaysSessionSampleRate: 0, replaysOnErrorSampleRate: 0, maxBreadcrumbs: 0,
        dataCollection: { userInfo: false, cookies: false, httpHeaders: false, httpBodies: [],
          urlQueryParams: false, databaseQueryData: false, stackFrameVariables: false, frameContextLines: 0 } })
      expect(options.beforeSend).toBe(filterSentryEvent)
    }
    expect(mocks.init.mock.calls[1][0].includeLocalVariables).toBe(false)
    expect(typeof clientMod.onRouterTransitionStart).toBe('function')
    expect((clientMod.onRouterTransitionStart as (href: string, navigationType: string) => void)(`/items/${secret}`, 'push')).toBeUndefined()
    expect(mocks.captureRouterTransitionStart).not.toHaveBeenCalled()
  })

  it('disables source-map/code uploads, public browser maps and build telemetry', async () => {
    await import('../next.config')
    const [config, options] = mocks.build.mock.calls[0] as unknown as [Record<string, unknown>, Record<string, unknown>]
    expect(config.productionBrowserSourceMaps).toBe(false)
    expect(options).toMatchObject({ telemetry: false, sourcemaps: { disable: true },
      release: { create: false, finalize: false }, widenClientFileUpload: false,
      webpack: { automaticVercelMonitors: false } })
  })

  it('sends a sanitized error through the real SDK with a mocked transport and no attachments', async () => {
    const envelopes: unknown[] = []
    const client = new NodeClient({ ...sentryPrivacyOptions,
      dsn: 'https://public@example.invalid/1', integrations: [], stackParser: () => [],
      transport: () => ({ send: async envelope => { envelopes.push(envelope); return {} }, flush: async () => true }),
    })
    client.init()
    client.captureEvent(sensitiveEvent(), { attachments: [{ filename: 'private.txt', data: secret }] })
    expect(await client.flush(1000)).toBe(true)
    expect(envelopes).toHaveLength(1)
    const serialized = JSON.stringify(envelopes)
    expect(serialized).toContain('TypeError')
    expect(serialized).toContain('page-ab12cd34.js')
    expect(serialized).not.toContain(secret)
    expect(serialized).not.toContain('private.txt')
    await client.close(1000)
  })
})
