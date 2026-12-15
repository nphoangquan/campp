import * as Sentry from '@sentry/node';
import type { ExhaustiveDataCollection } from '@sentry/node';
import { env } from './config/env';
import { scrubEvent } from './utils/scrubEvent';

/**
 * Error reporting (docs/monitoring.md). Off unless SENTRY_DSN is set. When on, every
 * console.error that carries an Error (the 500 handler, socket handlers, crashes) is sent to
 * Sentry, stripped of personal data by scrubEvent. Imported first in server.ts.
 */
if (env.SENTRY_DSN) {
  Sentry.init({
    dsn: env.SENTRY_DSN,
    environment: env.NODE_ENV,
    release: env.SENTRY_RELEASE,
    // Collect nothing personal. `satisfies ExhaustiveDataCollection` makes the build fail when an SDK
    // update adds a new kind of data, so each one is decided here instead of defaulting to "on".
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: { request: { allow: ['user-agent', 'content-type'] }, response: false },
      httpBodies: [],
      urlQueryParams: false,
      graphQL: { document: false, variables: false },
      genAI: { inputs: false, outputs: false },
      mcp: { inputs: false, outputs: false },
      databaseQueryData: false,
      queues: false,
      // local variables can hold passwords or message text
      stackFrameVariables: false,
      frameContextLines: 5,
    } satisfies ExhaustiveDataCollection,
    integrations: [Sentry.captureConsoleIntegration({ levels: ['error'] })],
    beforeSend: scrubEvent,
    // console lines and outgoing request URLs (push endpoints, signed links) stay out of reports
    beforeBreadcrumb: (b) => (b.category === 'console' || b.category === 'http' ? null : b),
  });
}
