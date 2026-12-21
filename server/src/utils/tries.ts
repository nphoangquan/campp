/**
 * Limits guessing of passwords and codes per account, whatever address the guesses come from. A try
 * is counted before it is checked, so guesses sent all at once can't slip past the limit.
 * shortcut: kept in this process's memory; move to Redis when Camp runs more than one.
 */
const WINDOW_MS = 15 * 60 * 1000;
const tries = new Map<string, { count: number; until: number }>();

export const TOO_MANY_TRIES = 'Too many wrong tries. For your safety, wait 15 minutes before trying again.';

export function isLocked(key: string, max: number, now = Date.now()): boolean {
  const t = tries.get(key);
  return !!t && now < t.until && t.count >= max;
}

/** Uses up one try; false when there are none left (they come back 15 minutes after the last one). */
export function takeTry(key: string, max: number, now = Date.now()): boolean {
  if (isLocked(key, max, now)) return false;
  const t = tries.get(key);
  tries.set(key, { count: t && now < t.until ? t.count + 1 : 1, until: now + WINDOW_MS });
  return true;
}

/** It was right: the count starts over. */
export const clearTries = (key: string): boolean => tries.delete(key);

setInterval(() => {
  const now = Date.now();
  for (const [k, t] of tries) if (now >= t.until) tries.delete(k);
}, 60_000).unref();
