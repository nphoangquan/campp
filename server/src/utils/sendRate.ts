import { hit } from './counters';

/**
 * Burst limit for sending (channel messages and DMs, separately): up to 5 in 5 seconds. Returns
 * 0 when the send may go, else how many seconds until it can, so the person is told plainly
 * when to try again instead of a bare "rate limit".
 */
const LIMIT = 5;
const WINDOW_MS = 5000;

export async function sendWait(key: string): Promise<number> {
  const h = await hit(`send:${key}`, LIMIT, WINDOW_MS);
  return h.ok ? 0 : Math.max(1, Math.ceil(h.waitMs / 1000));
}

export const slowDownMessage = (seconds: number) =>
  `You're sending messages a bit fast. Take a breath, you can send again in ${seconds} second${seconds === 1 ? '' : 's'}.`;
