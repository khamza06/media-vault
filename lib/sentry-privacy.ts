import type { ErrorEvent, EventHint, StackFrame } from '@sentry/nextjs'

// Keep error capture, excluding automatic HTTP/DB/console/DOM, sessions,
// tracing, Replay and feedback. New SDK integrations fail closed.
const errorIntegrations = new Set([
  'InboundFilters', 'EventFilters', 'FunctionToString', 'BrowserApiErrors',
  'GlobalHandlers', 'LinkedErrors', 'Dedupe', 'RewriteFrames',
  'DistDirRewriteFrames', 'OnUncaughtException', 'OnUnhandledRejection',
])
const errorTypes = new Set([
  'Error', 'TypeError', 'RangeError', 'ReferenceError', 'SyntaxError',
  'URIError', 'EvalError', 'AggregateError',
])

function safeFrame(frame: StackFrame): StackFrame {
  // Never send request URLs, source context, absolute machine paths or locals.
  const path = frame.filename?.replaceAll('\\', '/').split(/[?#]/, 1)[0]
  const asset = path?.match(/\/(?:_next\/static|\.next\/server)\/[^?#]*\/([^/]+\.js)$/)
  // Keep only generated chunk names, never directory segments (which can
  // contain route parameters) or arbitrary error-controlled filenames.
  const chunk = asset?.[1]
  const safeChunk = chunk && /^(?:[a-f0-9]{8,64}|[0-9]{1,8}|(?:webpack|main-app|polyfills|page|layout|route|error|global-error|not-found)-[a-f0-9]{8,64})\.js$/.test(chunk)
  return {
    ...(safeChunk && !path?.split('/').some(part => part === '..')
      ? { filename: `${path?.includes('/_next/static/') ? '/_next/static/chunks/' : '/.next/server/chunks/'}${chunk}` } : {}),
    ...(Number.isSafeInteger(frame.lineno) && frame.lineno! > 0 ? { lineno: frame.lineno } : {}),
    ...(Number.isSafeInteger(frame.colno) && frame.colno! >= 0 ? { colno: frame.colno } : {}),
  }
}

export function filterSentryEvent(event: ErrorEvent, hint: EventHint): ErrorEvent | null {
  // Attachments live in the hint, outside the event payload.
  hint.attachments = []
  if (event.type !== undefined || !event.exception?.values?.length) return null

  // Reconstruct an allowlist: error messages may contain notes, emails or API data.
  return {
    type: undefined,
    ...(event.event_id && /^[a-f0-9]{32}$/i.test(event.event_id) ? { event_id: event.event_id } : {}),
    ...(Number.isFinite(event.timestamp) ? { timestamp: event.timestamp } : {}),
    level: 'error',
    platform: 'javascript',
    exception: { values: event.exception.values.slice(0, 5).map(exception => ({
      type: errorTypes.has(exception.type ?? '') ? exception.type : 'Error',
      value: 'Error details withheld for privacy.',
      ...(exception.stacktrace?.frames ? { stacktrace: {
        frames: exception.stacktrace.frames.slice(-50).map(safeFrame),
      } } : {}),
    })) },
  }
}

export const sentryPrivacyOptions = {
  sendDefaultPii: false,
  dataCollection: {
    userInfo: false, cookies: false, httpHeaders: false, httpBodies: [],
    urlQueryParams: false, databaseQueryData: false,
    graphQL: { document: false, variables: false },
    genAI: { inputs: false, outputs: false },
    stackFrameVariables: false, frameContextLines: 0,
  },
  debug: false,
  enableLogs: false,
  enableMetrics: false,
  sendClientReports: false,
  tracesSampleRate: 0,
  replaysSessionSampleRate: 0,
  replaysOnErrorSampleRate: 0,
  maxBreadcrumbs: 0,
  integrations: <T extends { name: string }>(defaults: T[]) => defaults.filter(integration => errorIntegrations.has(integration.name)),
  beforeSend: filterSentryEvent,
  beforeBreadcrumb: () => null,
  beforeSendTransaction: () => null,
  beforeSendLog: () => null,
  beforeSendMetric: () => null,
}
