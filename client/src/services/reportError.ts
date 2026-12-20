/**
 * Hands errors to the error reporter (services/errorReporting.ts) once it has loaded. It loads only
 * when the build has VITE_SENTRY_DSN, after the first paint; errors from before that wait here.
 */
type Send = (error: unknown) => void;

let send: Send | null = null;
const waiting: unknown[] = [];

export function reportError(error: unknown): void {
  if (send) send(error);
  // shortcut: without a reporter the first few wait forever (a few objects), never sent anywhere
  else if (waiting.length < 10) waiting.push(error);
}

export function setErrorSender(fn: Send): void {
  send = fn;
  for (const error of waiting.splice(0)) fn(error);
}
