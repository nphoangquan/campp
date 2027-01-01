import { createClient } from 'redis';
import { env } from './env';

/**
 * Shared by every running server; null when REDIS_URL is unset (one server, state in memory).
 * Commands fail at once while Redis is away instead of waiting, so callers can carry on without it.
 */
export const redis = env.REDIS_URL
  ? createClient({
      url: env.REDIS_URL,
      disableOfflineQueue: true,
      // a Redis that hangs counts as gone, also for a command already sent
      commandOptions: { timeout: 1000, rejectInFlight: true },
      socket: {
        connectTimeout: 3000,
        reconnectStrategy: (tries) => Math.min(100 * 2 ** tries, 3000),
      },
    })
  : null;

/** Something for the other servers, or about who is in a call, got lost: cluster.ts then checks everyone again. */
export const lost = { any: false };

if (redis) {
  let down = false;
  redis.on('error', (err: Error) => {
    if (!down) console.error('Redis is unreachable, carrying on without it:', err.message);
    down = true;
  });
  redis.on('ready', () => {
    console.log('Redis connected');
    down = false;
  });
}

/** Waits a few seconds for Redis; if it stays away the server starts anyway and keeps trying. */
export async function connectRedis(): Promise<void> {
  if (!redis) return;
  const connecting = redis.connect().catch(() => {});
  await Promise.race([connecting, new Promise((ok) => setTimeout(ok, 5000))]);
}

// after a failure, left alone for a moment: asking a hanging Redis again slows every request down,
// and all it was asked meanwhile would be counted at once when it wakes up
let restUntil = 0;
export const redisUp = () => !!redis?.isReady && Date.now() >= restUntil;

/** What `run` gets from Redis, or `without()` when there is no Redis or it can't be reached. */
export async function orWithout<T>(run: (r: NonNullable<typeof redis>) => Promise<T>, without: () => T): Promise<T> {
  if (!redisUp()) return without();
  try {
    return await run(redis!);
  } catch (err) {
    restUntil = Date.now() + 2000;
    console.error('Redis command failed:', (err as Error).message);
    return without();
  }
}
