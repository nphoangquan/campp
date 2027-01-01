import { lost, redis } from '../config/redis';
import { NODE_ID } from './nodeId';

/** What clients see of someone in a call */
export interface VoiceUser {
  socketId: string;
  userId: string;
  /** As they were on joining: for people in the call who have another server (or DMs) open */
  displayName?: string;
  avatar?: string;
  muted: boolean;
  deafened: boolean;
  camera: boolean;
  screenShare: boolean;
  /** No Speak permission here (channel setting or a moderator's mute): held muted */
  suppressed?: boolean;
  /** A moderator's server mute / deafen (held until lifted, even after rejoining) */
  serverMuted?: boolean;
  serverDeafened?: boolean;
}

export interface VoiceEntry extends VoiceUser {
  channelId: string;
  serverId: string;
  /** The Camp server this person is connected to, so their place is freed if it dies */
  node: string;
  /** When they joined: keeps the order of people steady */
  at: number;
}

/**
 * Who is in which call: one entry per person, so nobody can be in two. Every change is one Lua
 * script in Redis (or one synchronous step in memory), so two servers can't overfill a channel or
 * undo each other's change. Unlike limits, this throws when Redis is away: answering from memory
 * would show different calls on each server.
 * shortcut: reads everyone in voice for each change; keep a hash per channel past ~1,000 in calls.
 */
const KEY = 'camp:voice';
const memory = new Map<string, VoiceEntry>();

const JOIN = `
local prev = redis.call('HGET', KEYS[1], ARGV[1])
local old = prev and cjson.decode(prev)
local new = cjson.decode(ARGV[2])
if old and old.channelId == new.channelId then
  new.at = old.at
else
  local n = 0
  for _, v in ipairs(redis.call('HVALS', KEYS[1])) do
    if cjson.decode(v).channelId == new.channelId then n = n + 1 end
  end
  if n >= tonumber(ARGV[3]) then return {0} end
end
redis.call('HSET', KEYS[1], ARGV[1], cjson.encode(new))
return prev and {1, prev} or {1}`;

const LEAVE = `
local prev = redis.call('HGET', KEYS[1], ARGV[1])
if not prev or (ARGV[2] ~= '' and cjson.decode(prev).socketId ~= ARGV[2]) then return false end
redis.call('HDEL', KEYS[1], ARGV[1])
return prev`;

const PATCH = `
local prev = redis.call('HGET', KEYS[1], ARGV[1])
if not prev then return false end
local e = cjson.decode(prev)
if ARGV[2] ~= '' and e.socketId ~= ARGV[2] then return false end
for k, v in pairs(cjson.decode(ARGV[3])) do e[k] = v end
if e.suppressed then e.muted = true end
if e.serverDeafened then e.deafened = true end
local out = cjson.encode(e)
redis.call('HSET', KEYS[1], ARGV[1], out)
return out`;

const ask = <T>(answer: Promise<T>): Promise<T> =>
  answer.catch((err) => {
    lost.any = true;
    throw err;
  });
const run = (script: string, args: string[]) => ask(redis!.eval(script, { keys: [KEY], arguments: args }));
const parse = (raw: unknown): VoiceEntry | null => (raw ? (JSON.parse(String(raw)) as VoiceEntry) : null);

/** Takes a place in a call (leaving any other one); null when it already has `limit` people. */
export async function joinVoice(
  user: VoiceUser & { channelId: string; serverId: string },
  limit: number
): Promise<{ previous: VoiceEntry | null } | null> {
  const entry: VoiceEntry = { ...user, node: NODE_ID, at: Date.now() };
  if (redis) {
    const [ok, prev] = (await run(JOIN, [user.userId, JSON.stringify(entry), String(limit)])) as [number, string?];
    return ok ? { previous: parse(prev) } : null;
  }
  const previous = memory.get(user.userId) ?? null;
  if (previous?.channelId === user.channelId) entry.at = previous.at;
  else if ([...memory.values()].filter((e) => e.channelId === user.channelId).length >= limit) return null;
  memory.set(user.userId, entry);
  return { previous };
}

/** Takes someone out; with `socketId`, only if that is the tab they're in voice from. */
export async function leaveVoice(userId: string, socketId = ''): Promise<VoiceEntry | null> {
  if (redis) return parse(await run(LEAVE, [userId, socketId]));
  const e = memory.get(userId);
  if (!e || (socketId && e.socketId !== socketId)) return null;
  memory.delete(userId);
  return e;
}

/** Changes someone's state. Held muted or deafened by a moderator always wins. */
export async function patchVoice(
  userId: string,
  change: Partial<VoiceUser>,
  socketId = ''
): Promise<VoiceEntry | null> {
  if (redis) return parse(await run(PATCH, [userId, socketId, JSON.stringify(change)]));
  const e = memory.get(userId);
  if (!e || (socketId && e.socketId !== socketId)) return null;
  const next = { ...e, ...change };
  if (next.suppressed) next.muted = true;
  if (next.serverDeafened) next.deafened = true;
  memory.set(userId, next);
  return next;
}

export async function findVoice(userId: string): Promise<VoiceEntry | null> {
  return redis ? parse(await ask(redis.hGet(KEY, userId))) : (memory.get(userId) ?? null);
}

/** Everyone in a call, in the order they joined */
export async function allVoice(): Promise<VoiceEntry[]> {
  const all = redis ? (await ask(redis.hVals(KEY))).map((v) => parse(v)!) : [...memory.values()];
  return all.sort((a, b) => a.at - b.at || (a.userId < b.userId ? -1 : 1));
}

export function forClients(entries: VoiceEntry[]): VoiceUser[] {
  return entries.map(({ channelId: _c, serverId: _s, node: _n, at: _a, ...user }) => user);
}

export async function voiceUsersIn(channelId: string): Promise<VoiceUser[]> {
  return forClients((await allVoice()).filter((e) => e.channelId === channelId));
}
