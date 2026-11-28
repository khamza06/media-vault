import * as Sentry from '@sentry/nextjs'
import { sentryPrivacyOptions } from './lib/sentry-privacy'

Sentry.init({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  includeLocalVariables: false,
  ...sentryPrivacyOptions,
})
