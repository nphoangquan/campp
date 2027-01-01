/**
 * @file two-servers.test.ts
 * @description Chạy hai server Camp thật (hai tiến trình) chung một MongoDB và một Redis: tin nhắn,
 * giới hạn, phòng thoại, đuổi người và đăng xuất phải đúng dù mỗi người nối vào server khác nhau;
 * một server chết thì người của nó offline và rời phòng thoại.
 * Cần TEST_REDIS_URL (CI có sẵn); không đặt thì bỏ qua.
 */
import { spawn, type ChildProcess } from 'child_process';
import path from 'path';
import bcrypt from 'bcrypt';
import { createClient } from 'redis';
import { io, type Socket } from 'socket.io-client';
import { Channel } from '../../../src/models/Channel';
import { Server } from '../../../src/models/Server';
import { Session } from '../../../src/models/Session';
import { User } from '../../../src/models/User';
import { signAccessToken } from '../../../src/utils/jwt';
import { buildWorld, connectTestDb, disconnectTestDb, workerUri, type World } from '../../helpers/world';

const REDIS = process.env.TEST_REDIS_URL;
const PORTS = [5071, 5072];
const PASSWORD = 'two-servers-test-1';
type Reply = { success: boolean; error?: string; message?: { _id: string } };

let w: World;
let servers: ChildProcess[] = [];
const sockets: Socket[] = [];
const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const url = (n: number) => `http://127.0.0.1:${PORTS[n]}`;

async function until(what: string, check: () => unknown, ms = 10_000) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(50)) if (await check()) return;
  throw new Error(`Timed out: ${what}`);
}

/** A tab connected to server 0 or 1, remembering everything it is sent */
async function tab(token: string, server: number) {
  const s = io(url(server), { auth: { token }, transports: ['websocket'], forceNew: true, reconnection: false });
  sockets.push(s);
  const got: { event: string; data: Record<string, unknown> }[] = [];
  s.onAny((event, data) => got.push({ event, data }));
  await until('connect', () => got.some((g) => g.event === 'initialStatus'));
  s.emit('joinServer', w.serverId); // what the app does on opening a server
  const ask = (event: string, data: unknown) =>
    new Promise<Reply & { users?: unknown[] }>((ok) => s.emit(event, data, ok));
  const seen = (event: string, match: (d: Record<string, unknown>) => boolean = () => true) =>
    got.filter((g) => g.event === event && match(g.data)).length;
  return { s, ask, seen, got };
}

const post = (server: number, route: string, body: object, token = '') =>
  fetch(url(server) + route, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });

(REDIS ? describe : describe.skip)('two servers, one Redis', () => {
  beforeAll(async () => {
    await connectTestDb();
    w = await buildWorld();
    const r = createClient({ url: REDIS });
    await r.connect();
    for await (const keys of r.scanIterator({ MATCH: 'camp:*' })) if (keys.length) await r.del(keys);
    await r.close();
    servers = PORTS.map((port) =>
      spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
        cwd: path.resolve(__dirname, '../../..'),
        env: { ...process.env, PORT: String(port), REDIS_URL: REDIS, MONGODB_URI: workerUri(process.env.MONGODB_URI!) },
        stdio: process.env.DEBUG_SERVERS ? 'inherit' : 'ignore',
      })
    );
    for (const n of [0, 1])
      await until(
        `server ${n}`,
        () =>
          fetch(`${url(n)}/api/health`).then(
            (h) => h.ok,
            () => false
          ),
        60_000
      );
  }, 90_000);

  afterAll(async () => {
    sockets.forEach((s) => s.disconnect());
    servers.forEach((p) => p.kill('SIGKILL'));
    await disconnectTestDb();
  });

  it('delivers messages and unread signals across, with the ids intact', async () => {
    const [a, b, c] = [await tab(w.tokens.owner, 0), await tab(w.tokens.admin, 1), await tab(w.tokens.mod, 1)];
    a.s.emit('joinChannel', w.general);
    b.s.emit('joinChannel', w.general);
    await wait(500);
    const r = await a.ask('sendMessage', { channelId: w.general, serverId: w.serverId, content: 'hello over there' });
    expect(r.success).toBe(true);
    await until('message', () => b.seen('messageReceived'));
    await until('signal', () => c.seen('channelActivity', (d) => d.channelId === w.general));
    const m = b.got.find((g) => g.event === 'messageReceived')!.data as { _id: string; authorId: { _id: string } };
    expect(m._id).toMatch(/^[0-9a-f]{24}$/);
    expect(m.authorId._id).toBe(w.ids.owner);
    await wait(300);
    expect([a.seen('messageReceived'), b.seen('messageReceived'), c.seen('channelActivity')]).toEqual([1, 1, 1]);
  });

  it('counts sending and password guesses once, whichever server takes them', async () => {
    const tabs = [await tab(w.tokens.member, 0), await tab(w.tokens.member, 1)];
    const sends = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        tabs[i % 2].ask('sendMessage', { channelId: w.general, serverId: w.serverId, content: `m${i}` })
      )
    );
    expect(sends.filter((r) => r.success)).toHaveLength(5);
    const guess = (i: number) =>
      post(i % 2, '/api/auth/login', { email: 'admin@test.local', password: 'wrong-guess-1' }).then((r) => r.status);
    const answers = await Promise.all(Array.from({ length: 14 }, (_, i) => guess(i)));
    expect(answers.filter((s) => s === 401)).toHaveLength(10);
    expect(answers.filter((s) => s === 429)).toHaveLength(4);
  });

  it('keeps a call to 8 people when 12 join at once from both servers, and connects them', async () => {
    const people = await User.insertMany(
      Array.from({ length: 12 }, (_, i) => ({
        username: `v${i}`,
        email: `v${i}@test.local`,
        passwordHash: 'x',
        displayName: `v${i}`,
      }))
    );
    await Server.updateOne(
      { _id: w.serverId },
      { $push: { members: { $each: people.map((p) => ({ userId: p._id, role: 'member' })) } } }
    );
    const room = String((await Channel.create({ name: 'talk', type: 'voice', serverId: w.serverId, position: 2 }))._id);
    const tabs = await Promise.all(
      people.map((p, i) => tab(signAccessToken({ userId: String(p._id), email: p.email }), i % 2))
    );
    const replies = await Promise.all(tabs.map((t) => t.ask('joinVoice', room)));
    const inside = tabs.filter((_, i) => replies[i].success);
    expect(inside).toHaveLength(8);

    const on = (n: number) => inside.find((t) => tabs.indexOf(t) % 2 === n)!;
    const outside = tabs.find((_, i) => !replies[i].success)!;
    on(0).s.emit('voiceOffer', { targetSocketId: on(1).s.id, offer: { sdp: 'x' } });
    outside.s.emit('voiceOffer', { targetSocketId: on(1).s.id, offer: { sdp: 'y' } });
    await until('offer', () => on(1).seen('voiceOffer'));
    await wait(300);
    expect(on(1).seen('voiceOffer')).toBe(1); // not the one from outside the call

    // a moderator on one server mutes someone on the other, who can't undo it
    const mod = await tab(w.tokens.owner, 0);
    const victim = String(people[tabs.indexOf(on(1))]._id);
    expect((await mod.ask('voiceModerate', { targetUserId: victim, action: 'mute' })).success).toBe(true);
    await until('told', () => on(1).seen('voiceSuppressed', (d) => d.suppressed === true));
    on(1).s.emit('voiceToggleMute', false);
    await wait(300);
    const states = await new Promise<Record<string, { userId: string; muted: boolean }[]>>((ok) =>
      mod.s.emit('getVoiceStates', w.serverId, ok)
    );
    expect(states[room]).toHaveLength(8);
    expect(states[room].find((u) => u.userId === victim)!.muted).toBe(true);
  });

  it('a kick or sign-out on one server takes effect on the other', async () => {
    const [watcher, kicked] = [await tab(w.tokens.owner, 0), await tab(w.tokens.target, 1)];
    kicked.s.emit('joinChannel', w.general);
    await wait(400);
    const res = await post(0, `/api/moderation/${w.serverId}/kick/${w.ids.target}`, {}, w.tokens.owner);
    expect(res.status).toBeLessThan(300);
    await until('told', () => kicked.seen('removedFromServer'));
    const r = await watcher.ask('sendMessage', { channelId: w.general, serverId: w.serverId, content: 'after' });
    expect(r.success).toBe(true);
    await wait(500);
    expect(kicked.seen('messageReceived') + kicked.seen('channelActivity')).toBe(0);

    await User.updateOne({ _id: w.ids.mod }, { passwordHash: await bcrypt.hash(PASSWORD, 4) });
    const login = async (n: number) =>
      (
        (await (await post(n, '/api/auth/login', { email: 'mod@test.local', password: PASSWORD })).json()) as {
          accessToken: string;
        }
      ).accessToken;
    const [phone, laptop] = [await login(0), await login(1)];
    const [phoneTab, laptopTab] = [await tab(phone, 1), await tab(laptop, 0)];
    await fetch(`${url(0)}/api/auth/sessions`, { method: 'DELETE', headers: { Authorization: `Bearer ${laptop}` } });
    await until('signed out', () => phoneTab.seen('sessionRevoked') && !phoneTab.s.connected);
    expect(laptopTab.s.connected).toBe(true);
  });

  it('a kick or sign-out that Redis never delivered still takes effect once it works again', async () => {
    const room = String((await Channel.findOne({ type: 'voice', serverId: w.serverId }))!._id);
    const kicked = await tab(w.tokens.target2, 1);
    kicked.s.emit('joinChannel', w.general);
    const session = await Session.create({ userId: w.ids.mod, expiresAt: new Date(Date.now() + 3600_000) });
    const phone = await tab(
      signAccessToken({ userId: w.ids.mod, email: 'mod@test.local', sid: String(session._id) }),
      1
    );
    const caller = await User.findOne({ username: 'v1' });
    await wait(300);

    const r = createClient({ url: REDIS });
    await r.connect();
    try {
      await r.sendCommand(['ACL', 'SETUSER', 'default', '-xadd']); // everything between servers is lost
      expect((await post(0, `/api/moderation/${w.serverId}/kick/${w.ids.target2}`, {}, w.tokens.owner)).status).toBe(
        200
      );
      await post(0, `/api/moderation/${w.serverId}/kick/${String(caller!._id)}`, {}, w.tokens.owner);
      const res = await fetch(`${url(0)}/api/auth/sessions/${String(session._id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${w.tokens.mod}` },
      });
      expect(res.status).toBe(200);
      await wait(500); // long enough for every message about it to fail
    } finally {
      await r.sendCommand(['ACL', 'SETUSER', 'default', '+xadd']);
      await r.close();
    }
    await until('told about the kick', () => kicked.seen('removedFromServer'), 15_000);
    await until('signed out', () => phone.seen('sessionRevoked') && !phone.s.connected, 15_000);
    await wait(300);
    const watcher = await tab(w.tokens.owner, 1);
    const sent = await watcher.ask('sendMessage', { channelId: w.general, serverId: w.serverId, content: 'later' });
    expect(sent.success).toBe(true);
    await wait(500);
    expect(kicked.seen('messageReceived') + kicked.seen('channelActivity')).toBe(0);
    const states = await new Promise<Record<string, { userId: string }[]>>((ok) =>
      watcher.s.emit('getVoiceStates', w.serverId, ok)
    );
    expect((states[room] ?? []).some((u) => u.userId === String(caller!._id))).toBe(false);
  }, 60_000);

  it('a server that dies leaves nobody online or in a call, except who is also on the other', async () => {
    const room = String((await Channel.findOne({ type: 'voice', serverId: w.serverId }))!._id);
    const before = await User.countDocuments({ username: /^v\d+$/, status: 'online' });
    expect(before).toBe(12);
    const watcher = await tab(w.tokens.owner, 0);
    const second = await tab(w.tokens.owner, 1);
    servers[1].kill('SIGKILL');
    await until(
      'offline',
      async () => (await User.countDocuments({ username: /^v\d+$/, status: 'online' })) === 6,
      45_000
    );
    await until('freed', () => watcher.seen('voiceStateUpdate', (d) => d.channelId === room));
    const states = await new Promise<Record<string, { userId: string }[]>>((ok) =>
      watcher.s.emit('getVoiceStates', w.serverId, ok)
    );
    const gone = new Set((await User.find({ username: /^v\d+$/, status: 'offline' })).map((u) => String(u._id)));
    expect(states[room].length).toBeGreaterThan(0);
    expect(states[room].filter((u) => gone.has(u.userId))).toHaveLength(0);
    expect(second.s.connected).toBe(false);
    expect((await User.findById(w.ids.owner))!.status).toBe('online');
  }, 70_000);
});
