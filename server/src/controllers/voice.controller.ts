import { Request, Response } from 'express';
import { env } from '../config/env';

/** Without TURN, people behind strict networks (offices, schools, some mobile data) can't connect. */
const STUN_ONLY = { iceServers: [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }] };

/**
 * GET /api/voice/ice — the ICE servers for a call. With TURN_KEY_ID / TURN_KEY_API_TOKEN set
 * (Cloudflare Realtime TURN, see .env.example), each caller gets their own short-lived TURN
 * login, so the relay can't be reused by anyone else. Otherwise STUN only.
 */
export async function getIceServers(_req: Request, res: Response): Promise<void> {
  if (!env.TURN_KEY_ID || !env.TURN_KEY_API_TOKEN) {
    res.json(STUN_ONLY);
    return;
  }
  try {
    const r = await fetch(
      `https://rtc.live.cloudflare.com/v1/turn/keys/${env.TURN_KEY_ID}/credentials/generate-ice-servers`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${env.TURN_KEY_API_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ttl: 86400 }), // longer than any call
        signal: AbortSignal.timeout(5000),
      }
    );
    if (!r.ok) throw new Error(`TURN ${r.status}`);
    const data = (await r.json()) as { iceServers: unknown[] };
    res.json({ iceServers: data.iceServers });
  } catch (error) {
    // a call without TURN still works for most people: don't block joining
    console.error('TURN credentials error:', error);
    res.json(STUN_ONLY);
  }
}
