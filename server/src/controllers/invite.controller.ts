import crypto from 'crypto';
import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { Server, type IServer } from '../models/Server';
import { Invite, type IInvite } from '../models/Invite';
import { User } from '../models/User';
import { getMemberAccess, Permissions } from '../utils/memberPermissions';

/** Lifetimes and use limits offered in the app (seconds; 0 = never / unlimited). */
export const INVITE_MAX_AGES = [1800, 3600, 21600, 43200, 86400, 604800, 0];
export const INVITE_MAX_USES = [0, 1, 5, 10, 25, 50, 100];

type Resolved = { ok: true; server: IServer; invite: IInvite | null } | { ok: false; status: 404 | 410; error: string };

const isUsable = (inv: IInvite) =>
  (!inv.expiresAt || inv.expiresAt.getTime() > Date.now()) && (inv.maxUses === 0 || inv.uses < inv.maxUses);

/** A code is either an Invite or a server's permanent link. Expired / used-up invites are 410. */
export async function resolveInvite(code: string): Promise<Resolved> {
  const invite = await Invite.findOne({ code });
  if (invite) {
    if (!isUsable(invite)) return { ok: false, status: 410, error: 'This invite has expired or reached its limit' };
    const server = await Server.findById(invite.serverId);
    if (!server) return { ok: false, status: 404, error: 'Invalid invite code' };
    return { ok: true, server, invite };
  }
  const server = await Server.findOne({ inviteCode: code });
  if (!server) return { ok: false, status: 404, error: 'Invalid invite code' };
  return { ok: true, server, invite: null };
}

/**
 * Count one use, atomically: only succeeds while the invite is still valid, so a 1-use invite
 * can't be spent twice by two people joining at the same moment.
 */
export async function consumeInvite(invite: IInvite): Promise<boolean> {
  const now = new Date();
  const updated = await Invite.findOneAndUpdate(
    {
      _id: invite._id,
      $and: [
        { $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }] },
        { $or: [{ maxUses: 0 }, { $expr: { $lt: ['$uses', '$maxUses'] } }] },
      ],
    },
    { $inc: { uses: 1 } },
    { returnDocument: 'after' }
  );
  return !!updated;
}

export async function getInvitePreview(req: Request, res: Response): Promise<void> {
  const code = String(req.params.code);

  try {
    const r = await resolveInvite(code);
    if (!r.ok) {
      res.status(r.status).json({ error: r.error });
      return;
    }
    const { server, invite } = r;
    const memberIds = server.members.map((m) => m.userId);
    const onlineCount = await User.countDocuments({
      _id: { $in: memberIds },
      status: { $in: ['online', 'idle', 'dnd'] },
    });
    res.json({
      name: server.name,
      description: server.description || '',
      icon: server.icon,
      banner: server.banner || '',
      memberCount: memberIds.length,
      onlineCount,
      expiresAt: invite?.expiresAt ?? null,
    });
  } catch (error) {
    console.error('Invite preview error:', error);
    res.status(500).json({ error: 'Failed to load invite' });
  }
}

const toDto = (inv: IInvite & { createdBy: unknown }) => ({
  code: inv.code,
  createdBy: inv.createdBy,
  expiresAt: inv.expiresAt,
  maxUses: inv.maxUses,
  uses: inv.uses,
  createdAt: inv.createdAt,
});

/** Any member can make an invite (Discord's default). Body: { maxAgeSeconds, maxUses }. */
export async function createInvite(req: Request, res: Response): Promise<void> {
  const serverId = String(req.params.serverId);
  const userId = req.user!.userId;
  const maxAge = Number(req.body?.maxAgeSeconds ?? 604800);
  const maxUses = Number(req.body?.maxUses ?? 0);
  if (!INVITE_MAX_AGES.includes(maxAge) || !INVITE_MAX_USES.includes(maxUses)) {
    res.status(400).json({ error: 'Pick one of the offered expiry and use limits' });
    return;
  }

  try {
    const server = await Server.findById(serverId).select('members.userId');
    if (!server) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }
    if (!server.members.some((m) => m.userId.toString() === userId)) {
      res.status(403).json({ error: 'You are not a member of this server' });
      return;
    }
    // A handful of tries in case of a (very unlikely) code clash
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        const invite = await Invite.create({
          code: crypto.randomBytes(6).toString('base64url'),
          serverId,
          createdBy: userId,
          expiresAt: maxAge ? new Date(Date.now() + maxAge * 1000) : null,
          maxUses,
        });
        res.status(201).json({ invite: toDto(invite) });
        return;
      } catch (err) {
        if ((err as { code?: number }).code !== 11000) throw err;
      }
    }
    res.status(500).json({ error: 'Failed to create invite' });
  } catch (error) {
    console.error('Create invite error:', error);
    res.status(500).json({ error: 'Failed to create invite' });
  }
}

/** Active invites of a server (Manage Server). */
export async function listInvites(req: Request, res: Response): Promise<void> {
  const serverId = String(req.params.serverId);
  try {
    const server = await Server.findById(serverId);
    if (!server) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }
    if (!(await getMemberAccess(server, req.user!.userId)).can(Permissions.MANAGE_SERVER)) {
      res.status(403).json({ error: 'You need Manage Server to see invites' });
      return;
    }
    const invites = await Invite.find({ serverId: new mongoose.Types.ObjectId(serverId) })
      .sort({ createdAt: -1 })
      .populate('createdBy', 'username displayName avatar');
    res.json({ invites: invites.filter(isUsable).map((i) => toDto(i)) });
  } catch (error) {
    console.error('List invites error:', error);
    res.status(500).json({ error: 'Failed to load invites' });
  }
}

/** Revoke an invite: whoever made it, or anyone with Manage Server. */
export async function revokeInvite(req: Request, res: Response): Promise<void> {
  const serverId = String(req.params.serverId);
  const code = String(req.params.code);
  const userId = req.user!.userId;
  try {
    const server = await Server.findById(serverId);
    const invite = await Invite.findOne({ code, serverId });
    if (!server || !invite) {
      res.status(404).json({ error: 'Invite not found' });
      return;
    }
    const mine = invite.createdBy.toString() === userId;
    if (!mine && !(await getMemberAccess(server, userId)).can(Permissions.MANAGE_SERVER)) {
      res.status(403).json({ error: 'You need Manage Server to revoke other people’s invites' });
      return;
    }
    await invite.deleteOne();
    res.json({ message: 'Invite revoked' });
  } catch (error) {
    console.error('Revoke invite error:', error);
    res.status(500).json({ error: 'Failed to revoke invite' });
  }
}
