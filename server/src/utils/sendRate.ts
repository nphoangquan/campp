/**
 * Burst limit for sending (channel messages and DMs, separately): up to 5 in 5 seconds. Returns
 * 0 when the send may go, else how many seconds until it can, so the person is told plainly
 * when to try again instead of a bare "rate limit".
 */
const LIMIT = 5;
const WINDOW_MS = 5000;
const buckets = new Map<string, { count: number; resetAt: number }>();

export function sendWait(key: string, now = Date.now()): number {
  const entry = buckets.get(key);
  if (!entry || now >= entry.resetAt) {
    buckets.set(key, { count: 1, resetAt: now + WINDOW_MS });
    return 0;
  }
  if (entry.count >= LIMIT) return Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
  entry.count++;
  return 0;
}

export const slowDownMessage = (seconds: number) =>
  `You're sending messages a bit fast. Take a breath, you can send again in ${seconds} second${seconds === 1 ? '' : 's'}.`;

// forget idle buckets so the map doesn't grow forever
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of buckets) if (now >= v.resetAt) buckets.delete(k);
}, 60_000).unref();
