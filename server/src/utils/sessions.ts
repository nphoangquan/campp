import { Request } from 'express';
import mongoose from 'mongoose';
import { Session } from '../models/Session';
import { signAccessToken, signRefreshToken, type TokenPayload } from './jwt';
import { getIO } from '../socket';

/** Matches the refresh cookie's lifetime: a device unused this long is signed out. */
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const deviceOf = (req: Request) => ({
  userAgent: String(req.headers['user-agent'] ?? '').slice(0, 512),
  ip: String(req.ip ?? '').slice(0, 64),
});

type Who = { _id: mongoose.Types.ObjectId | string; email: string; tokenVersion?: number };

export function issueTokens(user: Who, sid: string) {
  const payload: TokenPayload = {
    userId: String(user._id),
    email: user.email,
    tokenVersion: user.tokenVersion ?? 0,
    sid,
  };
  return {
    accessToken: signAccessToken(payload),
    refreshToken: signRefreshToken({ ...payload, tokenVersion: payload.tokenVersion! }),
  };
}

/** A new signed-in device (login, sign-up). */
export async function startSession(req: Request, user: Who) {
  const session = await Session.create({
    userId: user._id,
    ...deviceOf(req),
    expiresAt: new Date(Date.now() + SESSION_TTL_MS),
  });
  return issueTokens(user, String(session._id));
}

/** On refresh: the session must still exist (not signed out); it's kept alive for another week. */
export async function touchSession(req: Request, sid: string | undefined, userId: string): Promise<string | null> {
  if (!sid) {
    // Tokens from before sessions existed: give the device a session now
    const s = await Session.create({ userId, ...deviceOf(req), expiresAt: new Date(Date.now() + SESSION_TTL_MS) });
    return String(s._id);
  }
  if (!mongoose.isValidObjectId(sid)) return null;
  const s = await Session.findOneAndUpdate(
    { _id: sid, userId },
    { lastUsedAt: new Date(), expiresAt: new Date(Date.now() + SESSION_TTL_MS), ip: deviceOf(req).ip }
  );
  return s ? sid : null;
}

/** Signs those sessions out now: their open tabs are told and disconnected. */
export async function endSessions(userId: string, filter: { only?: string[]; except?: string } = {}): Promise<number> {
  const query: Record<string, unknown> = { userId };
  if (filter.only) query._id = { $in: filter.only.filter((id) => mongoose.isValidObjectId(id)) };
  else if (filter.except) query._id = { $ne: filter.except };
  const ended = (await Session.find(query).select('_id').lean()).map((s) => String(s._id));
  if (!ended.length) return 0;
  await Session.deleteMany({ _id: { $in: ended } });
  const io = getIO();
  if (io) {
    for (const sock of await io.in(`user:${userId}`).fetchSockets()) {
      if (ended.includes(String(sock.data.sid))) {
        sock.emit('sessionRevoked');
        sock.disconnect(true);
      }
    }
  }
  return ended.length;
}
