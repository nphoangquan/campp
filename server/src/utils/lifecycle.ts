import mongoose from 'mongoose';
import { redis } from '../config/redis';

/** Set once a shutdown starts, so /api/health reports 503 and load balancers stop sending traffic. */
let shuttingDown = false;
const startedAt = Date.now();

export const markShuttingDown = () => {
  shuttingDown = true;
};

/** What /api/health reports. Healthy means: not shutting down and MongoDB connected. */
export function healthReport() {
  const dbConnected = mongoose.connection.readyState === 1;
  return {
    ok: !shuttingDown && dbConnected,
    status: shuttingDown ? 'shutting-down' : dbConnected ? 'ok' : 'degraded',
    db: dbConnected ? 'connected' : 'disconnected',
    // told, but not unhealthy: every server would go down with it while chat still works without
    redis: !redis ? 'off' : redis.isReady ? 'connected' : 'disconnected',
    uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
  };
}

/**
 * TRUST_PROXY → Express's "trust proxy" setting. A number is how many proxies sit in front
 * (Camp's Docker setup has one: the client container's Nginx). "true"/"false" are accepted too,
 * as is a comma-separated list of addresses/subnets. Unset: 1 in production, off otherwise.
 */
export function parseTrustProxy(raw: string | undefined, nodeEnv: string): boolean | number | string {
  if (raw === undefined || raw.trim() === '') return nodeEnv === 'production' ? 1 : false;
  const v = raw.trim().toLowerCase();
  if (v === 'false' || v === '0') return false;
  if (v === 'true') return true;
  if (/^\d+$/.test(v)) return Number(v);
  return raw.trim();
}
