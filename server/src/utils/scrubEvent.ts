import type { ErrorEvent } from '@sentry/node';

/** Request headers worth keeping on an error report; everything else (cookies, tokens, IPs) is dropped. */
const KEEP_HEADERS = new Set(['user-agent', 'content-type', 'content-length', 'accept']);

/**
 * Last pass before an error report leaves the server: no cookies, tokens, request bodies,
 * query strings or console arguments, so no passwords, messages or emails reach Sentry.
 */
export function scrubEvent(event: ErrorEvent): ErrorEvent {
  const req = event.request;
  if (req) {
    delete req.cookies;
    delete req.data;
    delete req.query_string;
    if (req.url) req.url = req.url.split('?')[0];
    if (req.headers) {
      for (const k of Object.keys(req.headers)) if (!KEEP_HEADERS.has(k.toLowerCase())) delete req.headers[k];
    }
    delete req.env;
  }
  // console.error(...) arguments can hold anything; the message and stack trace stay
  if (event.extra) delete event.extra.arguments;
  delete event.user;
  return event;
}
