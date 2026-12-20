/**
 * @file voice-ice.test.ts
 * @description GET /voice/ice: STUN khi chưa có TURN key, lấy TURN từ Cloudflare khi có, và quay về
 * STUN (không chặn vào phòng) khi Cloudflare lỗi.
 */
import type { Request, Response } from 'express';
import { env } from '../../../src/config/env';
import { getIceServers } from '../../../src/controllers/voice.controller';

const run = async () => {
  const json = jest.fn();
  await getIceServers({} as Request, { json } as unknown as Response);
  return json.mock.calls[0][0] as { iceServers: { urls: string[]; username?: string }[] };
};
const isStunOnly = (r: { iceServers: { urls: string[] }[] }) =>
  r.iceServers.every((s) => s.urls.every((u) => u.startsWith('stun:')));

describe('getIceServers', () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
    env.TURN_KEY_ID = undefined;
    env.TURN_KEY_API_TOKEN = undefined;
    jest.restoreAllMocks();
  });

  it('gives STUN only without a TURN key', async () => {
    global.fetch = jest.fn();
    expect(isStunOnly(await run())).toBe(true);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it('passes Cloudflare ICE servers through', async () => {
    env.TURN_KEY_ID = 'kid';
    env.TURN_KEY_API_TOKEN = 'secret';
    const iceServers = [
      { urls: ['stun:stun.cloudflare.com:3478'] },
      { urls: ['turn:turn.cloudflare.com:3478?transport=udp'], username: 'u', credential: 'c' },
    ];
    global.fetch = jest.fn().mockResolvedValue({ ok: true, status: 201, json: async () => ({ iceServers }) });
    expect(await run()).toEqual({ iceServers });
    const [url, init] = (global.fetch as jest.Mock).mock.calls[0];
    expect(url).toBe('https://rtc.live.cloudflare.com/v1/turn/keys/kid/credentials/generate-ice-servers');
    expect(init.headers.Authorization).toBe('Bearer secret');
  });

  it('falls back to STUN when Cloudflare fails', async () => {
    env.TURN_KEY_ID = 'kid';
    env.TURN_KEY_API_TOKEN = 'secret';
    jest.spyOn(console, 'error').mockImplementation(() => {});
    global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 401 });
    expect(isStunOnly(await run())).toBe(true);
    global.fetch = jest.fn().mockRejectedValue(new Error('timeout'));
    expect(isStunOnly(await run())).toBe(true);
  });
});
