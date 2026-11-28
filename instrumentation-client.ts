import * as Sentry from '@sentry/nextjs'
import { sentryPrivacyOptions } from './lib/sentry-privacy'

Sentry.init({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  ...sentryPrivacyOptions,
})

// Keep router navigation tracing disabled so route URLs/IDs never enter Sentry.
export function onRouterTransitionStart(): void {}
