import type { Server } from 'socket.io';
import { createAdapter } from '@socket.io/redis-streams-adapter';
import { lost, orWithout, redis } from '../config/redis';
import { Channel } from '../models/Channel';
import { Server as ServerModel } from '../models/Server';
import { Session } from '../models/Session';
import { User } from '../models/User';
import { checkRooms } from '../utils/memberPermissions';
import { listenEveryNode, onEveryNode } from './everyNode';
import { NODE_ID } from './nodeId';
import { presenceRooms } from './handlers/presence.handler';
import { dropFromVoice, emitVoiceState, refreshVoiceSpeak } from './handlers/voice.handler';
import { allVoice, leaveVoice } from './voiceStore';

/**
 * Running several Camp servers side by side (docs/scaling.md). Events reach people on the other
 * servers through a Redis stream; every server keeps a heartbeat and the list of people connected
 * to it in Redis, so when one dies the others can show its people offline and free their calls.
 */
const NODES = 'camp:nodes';
const onlineOn = (node: string) => `camp:online:${node}`;
const BEAT_MS = 5000;
const DEAD_AFTER_S = 20;

/** Connects Socket.IO on this server to the others. */
export function joinCluster(io: Server): void {
  listenEveryNode(io);
  if (!redis) return;
  // the adapter's own readers wait for Redis to come back (failing at once, they'd spin)
  const duplicate = redis.duplicate.bind(redis);
  redis.duplicate = (() => duplicate({ disableOfflineQueue: false, commandOptions: {} })) as typeof redis.duplicate;
  // plain text: its binary format would break the ids in messages, and Camp sends no binary
  io.adapter(createAdapter(redis, { onlyPlaintext: true, maxLen: 5000, streamName: 'camp:events' }));
  const adapter = io.sockets.adapter as unknown as { doPublish: (message: unknown) => Promise<string> };
  const publish = adapter.doPublish.bind(adapter);
  adapter.doPublish = (message) =>
    publish(message).catch((err) => {
      lost.any = true;
      throw err;
    });
}

// ---------------------------------------------------------------- who is connected

const connectedHere = (io: Server, userId: string) => !!io.sockets.adapter.rooms.get(`user:${userId}`)?.size;

const CONNECTED = `
for _, id in ipairs(redis.call('ZRANGE', KEYS[1], 0, -1)) do
  if redis.call('SISMEMBER', 'camp:online:' .. id, ARGV[1]) == 1 then return 1 end
end
return 0`;

/** Whether someone has Camp open, on any server */
export async function isConnected(io: Server, userId: string): Promise<boolean> {
  if (connectedHere(io, userId)) return true;
  return orWithout(
    async (r) => (await r.eval(CONNECTED, { keys: [NODES], arguments: [userId] })) === 1,
    () => false
  );
}

/** Call after a socket of theirs joined or left their user room. */
export async function noteConnection(io: Server, userId: string): Promise<void> {
  const here = connectedHere(io, userId);
  await orWithout(
    async (r) => void (await (here ? r.sAdd(onlineOn(NODE_ID), userId) : r.sRem(onlineOn(NODE_ID), userId))),
    () => {}
  );
}

export async function showOffline(io: Server, userId: string): Promise<void> {
  const gone = await User.updateOne({ _id: userId, status: { $ne: 'offline' } }, { status: 'offline' });
  if (!gone.modifiedCount) return;
  const rooms = await presenceRooms(userId);
  if (rooms.length) io.to(rooms).emit('userStatusChanged', { userId, status: 'offline' });
}

// ---------------------------------------------------------------- after Redis was away

/**
 * A kick, a sign-out or a permission change sent while Redis was away never reached the other
 * servers. Once it is back, each one checks the people connected to it against the database, and
 * then tabs reload what they show (catchUp).
 */
const recheck = onEveryNode('recheck', async (io) => {
  const sockets = [...io.sockets.sockets.values()].filter((s) => s.data.sid);
  const sids = [...new Set(sockets.map((s) => String(s.data.sid)))];
  const open = new Set((await Session.find({ _id: { $in: sids } }).distinct('_id')).map(String));
  for (const s of sockets) {
    if (open.has(String(s.data.sid))) continue;
    s.emit('sessionRevoked');
    s.disconnect(true);
  }
  for (const room of [...io.sockets.adapter.rooms.keys()]) {
    if (room.startsWith('server:')) await checkRooms(io, room.slice('server:'.length), '');
  }
  const calls = (await allVoice()).filter((e) => e.node === NODE_ID);
  for (const serverId of new Set(calls.map((e) => e.serverId))) {
    const members = new Set((await ServerModel.findById(serverId).lean())?.members.map((m) => String(m.userId)));
    const channels = new Set((await Channel.find({ serverId }).distinct('_id')).map(String));
    await dropFromVoice(io, 'removed', (e) => e.serverId === serverId && !members.has(e.userId));
    await dropFromVoice(io, 'deleted', (e) => e.serverId === serverId && !channels.has(e.channelId));
    await refreshVoiceSpeak(io, serverId);
  }
});

// ---------------------------------------------------------------- heartbeat

/**
 * Says this server is alive and returns [was I unknown, other live servers, ...dead ones]. Nobody is
 * judged right after a gap of our own: when Redis comes back, everyone's last beat looks old.
 */
const BEAT = `
local now = tonumber(redis.call('TIME')[1])
local last = tonumber(redis.call('ZSCORE', KEYS[1], ARGV[1]) or '0')
redis.call('ZADD', KEYS[1], now, ARGV[1])
local oldest = now - tonumber(ARGV[2])
local out = {last == 0 and 1 or 0, redis.call('ZCOUNT', KEYS[1], oldest, '+inf') - 1}
if now - last <= tonumber(ARGV[2]) / 2 then
  for _, id in ipairs(redis.call('ZRANGEBYSCORE', KEYS[1], '-inf', '(' .. oldest)) do out[#out + 1] = id end
end
return out`;

async function beat(io: Server): Promise<number> {
  const [unknown, others, ...dead] = (await redis!.eval(BEAT, {
    keys: [NODES],
    arguments: [NODE_ID, String(DEAD_AFTER_S)],
  })) as [number, number, ...string[]];
  // new here, or Redis lost its data: put the people connected to this server back on the list
  if (unknown) {
    // both sent before anything else can run, so nobody connecting right now is left out
    const here = [...io.sockets.sockets.values()].map((s) => String(s.data.userId));
    await Promise.all([redis!.del(onlineOn(NODE_ID)), here.length ? redis!.sAdd(onlineOn(NODE_ID), here) : 0]);
  }
  for (const id of dead) {
    console.warn(`Camp server ${id} stopped answering, taking over its people`);
    await forgetNode(io, id);
  }
  // places in calls left behind here, by a tab that closed while Redis was away
  for (const e of await allVoice()) {
    if (e.node === NODE_ID && !io.sockets.sockets.has(e.socketId)) await freeVoice(io, e.userId, e.socketId);
  }
  return others;
}

async function freeVoice(io: Server, userId: string, socketId: string): Promise<void> {
  const e = await leaveVoice(userId, socketId);
  if (!e) return;
  io.to(e.socketId).emit('voiceKicked', { channelId: e.channelId }); // in case it is still there after all
  await emitVoiceState(io, e.serverId, e.channelId);
}

/** A server is gone: free its people's calls and show them offline, unless they're back on another. */
async function forgetNode(io: Server, id: string): Promise<void> {
  for (const e of await allVoice()) if (e.node === id) await freeVoice(io, e.userId, e.socketId);
  for (const userId of await redis!.sMembers(onlineOn(id))) {
    await redis!.sRem(onlineOn(id), userId);
    if (!(await isConnected(io, userId))) await showOffline(io, userId);
  }
  await redis!.zRem(NODES, id); // last: if this stops halfway, the next beat finishes it
}

/** Starts the heartbeat. Resolves to whether this is the only server running (null: can't tell). */
export async function startHeartbeat(io: Server): Promise<{ alone: boolean | null; stop: () => Promise<void> }> {
  if (!redis) return { alone: true, stop: async () => {} };
  let alone: boolean | null = null;
  const tick = async () => {
    if (!redis!.isReady) return;
    try {
      alone = (await beat(io)) === 0;
      if (lost.any) {
        lost.any = false;
        recheck();
        io.emit('catchUp');
      }
    } catch (err) {
      console.error('Heartbeat error:', (err as Error).message);
    }
  };
  await tick();
  let running = Promise.resolve();
  const timer = setInterval(() => {
    running = running.then(tick);
  }, BEAT_MS);
  // whoever came or went while Redis was away: list this server's people afresh
  redis.on('ready', () => {
    running = running.then(async () => {
      await redis!.zRem(NODES, NODE_ID).catch(() => {});
      await tick();
    });
  });
  return {
    alone,
    stop: async () => {
      clearInterval(timer);
      await running;
      if (redis!.isReady) await forgetNode(io, NODE_ID).catch((err) => console.error('Leaving the cluster:', err));
      await redis!.close().catch(() => {});
    },
  };
}
