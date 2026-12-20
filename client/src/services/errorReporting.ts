import * as Sentry from '@sentry/react';
import type { Breadcrumb, ErrorEvent, ExhaustiveDataCollection } from '@sentry/react';
import { setErrorSender } from './reportError';

/** Drops the query string: search text and invite or reset codes live there. */
const noQuery = (url: string) => url.split('?')[0].split('#')[0];

function scrub(event: ErrorEvent): ErrorEvent {
  if (event.request) {
    if (event.request.url) event.request.url = noQuery(event.request.url);
    delete event.request.query_string;
    delete event.request.cookies;
    delete event.request.data;
  }
  delete event.user;
  return event;
}

function keepBreadcrumb(b: Breadcrumb): Breadcrumb | null {
  // console lines can hold message text; the rest only keeps paths, never query strings
  if (b.category === 'console') return null;
  if (b.data?.url) b.data.url = noQuery(String(b.data.url));
  if (b.data?.from) b.data.from = noQuery(String(b.data.from));
  if (b.data?.to) b.data.to = noQuery(String(b.data.to));
  return b;
}

/**
 * Error reporting in the browser (docs/monitoring.md): crashes, unhandled errors and what
 * ErrorBoundary catches, with nothing personal attached. Loaded from main.tsx only when the
 * build has VITE_SENTRY_DSN.
 */
export function startErrorReporting(dsn: string): void {
  Sentry.init({
    dsn,
    environment: import.meta.env.MODE,
    release: import.meta.env.VITE_SENTRY_RELEASE || undefined,
    // `satisfies` makes the build fail when an SDK update adds a new kind of data to decide on
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: { request: { allow: ['user-agent'] }, response: false },
      httpBodies: [],
      urlQueryParams: false,
      graphQL: { document: false, variables: false },
      genAI: { inputs: false, outputs: false },
      mcp: { inputs: false, outputs: false },
      databaseQueryData: false,
      queues: false,
      stackFrameVariables: false,
      frameContextLines: 5,
    } satisfies ExhaustiveDataCollection,
    beforeSend: scrub,
    beforeBreadcrumb: keepBreadcrumb,
  });
  setErrorSender((error) => Sentry.captureException(error));
}
