import type { Options, Store } from 'express-rate-limit';
import { orWithout } from '../config/redis';

/**
 * Counting for every limit in Camp (sending, guessing, cooldowns, requests). Kept in Redis so two
 * servers share one count; without Redis, each server counts in its own memory.
 */
export interface Hit {
  /** Within the limit, so this one was counted */
  ok: boolean;
  count: number;
  /** Until the count starts over */
  waitMs: number;
}

const memory = new Map<string, { count: number; until: number }>();
const keyOf = (key: string) => `camp:limit:${key}`;

// one script, so checking and counting can't be split by a request on the other server
const HIT = `
local n = tonumber(redis.call('GET', KEYS[1]) or '0')
if n >= tonumber(ARGV[1]) then return {0, n, redis.call('PTTL', KEYS[1])} end
n = redis.call('INCR', KEYS[1])
if n == 1 or ARGV[3] == '1' then redis.call('PEXPIRE', KEYS[1], ARGV[2]) end
return {1, n, redis.call('PTTL', KEYS[1])}`;

/** Counts one use, unless `max` is reached. `sliding`: the window starts over with every use. */
export function hit(key: string, max: number, windowMs: number, sliding = false): Promise<Hit> {
  return orWithout(
    async (r) => {
      const args = [String(max), String(windowMs), sliding ? '1' : '0'];
      const [ok, count, waitMs] = (await r.eval(HIT, { keys: [keyOf(key)], arguments: args })) as number[];
      return { ok: ok === 1, count, waitMs: Math.max(0, waitMs) };
    },
    () => {
      const now = Date.now();
      const old = memory.get(key);
      const t = old && now < old.until ? old : { count: 0, until: now + windowMs };
      const ok = t.count < max;
      if (ok) {
        t.count++;
        if (sliding) t.until = now + windowMs;
        memory.set(key, t);
      }
      return { ok, count: t.count, waitMs: t.until - now };
    }
  );
}

/** Uses counted so far, without adding one */
export function countOf(key: string): Promise<number> {
  return orWithout(
    async (r) => Number((await r.get(keyOf(key))) ?? 0),
    () => {
      const t = memory.get(key);
      return t && Date.now() < t.until ? t.count : 0;
    }
  );
}

export async function clearHits(key: string): Promise<void> {
  memory.delete(key);
  await orWithout(
    async (r) => void (await r.del(keyOf(key))),
    () => {}
  );
}

/** For work on a timer: true on one server only, however many run. */
export const myTurn = async (job: string, everyMs: number): Promise<boolean> =>
  (await hit(`job:${job}`, 1, everyMs - 1000)).ok;

/** express-rate-limit's counter, on the same counts */
export function requestCounter(name: string): Store {
  let windowMs = 60_000;
  return {
    prefix: name,
    init: (options: Options) => void (windowMs = options.windowMs),
    increment: async (key) => {
      const h = await hit(`http:${name}:${key}`, Number.MAX_SAFE_INTEGER, windowMs);
      return { totalHits: h.count, resetTime: new Date(Date.now() + h.waitMs) };
    },
    decrement: () => {}, // only used when some answers don't count; here they all do
    resetKey: (key) => clearHits(`http:${name}:${key}`),
  };
}

// forget what has run out, so the map doesn't grow forever
setInterval(() => {
  const now = Date.now();
  for (const [k, t] of memory) if (now >= t.until) memory.delete(k);
}, 60_000).unref();
