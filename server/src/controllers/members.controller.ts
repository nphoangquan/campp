import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { Server, type IServer } from '../models/Server';
import { User } from '../models/User';
import { Role } from '../models/Role';
import { Message } from '../models/Message';
import { AuditLog } from '../models/AuditLog';
import {
  getMemberAccess,
  notifyPermissionsChanged,
  outranks,
  removeFromServerRooms,
  ROLE_RANK,
  type MemberAccess,
} from '../utils/memberPermissions';
import { Permissions } from '../utils/permissions';
import { escapeRegex } from '../utils/paging';
import { grantable } from './role.controller';

const PAGE = 50;
const MOD_PERMS = [
  Permissions.KICK_MEMBERS,
  Permissions.BAN_MEMBERS,
  Permissions.MUTE_MEMBERS,
  Permissions.MANAGE_ROLES,
];

async function staffOnly(req: Request, res: Response): Promise<{ server: IServer; access: MemberAccess } | null> {
  const server = await Server.findById(req.params.serverId);
  if (!server) {
    res.status(404).json({ error: 'Server not found' });
    return null;
  }
  const access = await getMemberAccess(server, req.user!.userId);
  if (!MOD_PERMS.some((p) => access.can(p))) {
    res.status(403).json({ error: 'You need a moderation permission to manage members' });
    return null;
  }
  return { server, access };
}

const rankOfMember = (server: IServer, m: IServer['members'][number]) =>
  String(m.userId) === String(server.ownerId) ? 99 : (ROLE_RANK[m.role] ?? 1);

/**
 * GET /servers/:serverId/members/manage?q=&role=&sort=&offset=
 * A page of members for moderators, searched and filtered on the server (big servers never send
 * everyone to the browser), with how each joined and when they last wrote.
 * role: all | staff | admin | moderator | member | <custom role id>; sort: role | newest | oldest | name
 */
export async function listMembers(req: Request, res: Response): Promise<void> {
  try {
    const ctx = await staffOnly(req, res);
    if (!ctx) return;
    const { server } = ctx;
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 50) : '';
    const role = typeof req.query.role === 'string' ? req.query.role : 'all';
    const sort = typeof req.query.sort === 'string' ? req.query.sort : 'role';
    const offset = Math.max(0, Math.min(100_000, parseInt(String(req.query.offset ?? '0'), 10) || 0));

    let list = server.members.filter((m) => {
      if (role === 'all') return true;
      if (role === 'staff') return m.role !== 'member' || String(m.userId) === String(server.ownerId);
      if (role === 'admin' || role === 'moderator' || role === 'member') return m.role === role;
      return (m.customRoleIds ?? []).some((id) => String(id) === role);
    });
    if (q) {
      const re = new RegExp(escapeRegex(q), 'i');
      const hits = new Set(
        (
          await User.find({ _id: { $in: list.map((m) => m.userId) }, $or: [{ displayName: re }, { username: re }] })
            .select('_id')
            .lean()
        ).map((u) => String(u._id))
      );
      list = list.filter((m) => hits.has(String(m.userId)) || m.nickname?.toLowerCase().includes(q.toLowerCase()));
    }
    const total = list.length;

    let page: typeof list;
    if (sort === 'name') {
      const ordered = await User.find({ _id: { $in: list.map((m) => m.userId) } })
        .collation({ locale: 'en', strength: 1 })
        .sort({ displayName: 1 })
        .skip(offset)
        .limit(PAGE)
        .select('_id')
        .lean();
      const byId = new Map(list.map((m) => [String(m.userId), m]));
      page = ordered.map((u) => byId.get(String(u._id))!).filter(Boolean);
    } else {
      const time = (m: (typeof list)[number]) => new Date(m.joinedAt).getTime();
      list.sort((a, b) =>
        sort === 'newest'
          ? time(b) - time(a)
          : sort === 'oldest'
            ? time(a) - time(b)
            : rankOfMember(server, b) - rankOfMember(server, a) || time(a) - time(b)
      );
      page = list.slice(offset, offset + PAGE);
    }

    const ids = page.map((m) => m.userId);
    const inviterIds = page.map((m) => m.joinedVia?.inviterId).filter(Boolean) as mongoose.Types.ObjectId[];
    const [users, inviters, lastMessages] = await Promise.all([
      User.find({ _id: { $in: ids } })
        .select('username displayName avatar createdAt')
        .lean(),
      User.find({ _id: { $in: inviterIds } })
        .select('displayName')
        .lean(),
      Message.aggregate<{ _id: mongoose.Types.ObjectId; at: Date }>([
        { $match: { serverId: server._id, authorId: { $in: ids }, deleted: { $ne: true } } },
        { $group: { _id: '$authorId', at: { $max: '$createdAt' } } },
      ]),
    ]);
    const userOf = new Map(users.map((u) => [String(u._id), u]));
    const inviterOf = new Map(inviters.map((u) => [String(u._id), u.displayName]));
    const lastOf = new Map(lastMessages.map((x) => [String(x._id), x.at]));

    res.json({
      total,
      offset,
      hasMore: offset + page.length < total,
      members: page.map((m) => {
        const u = userOf.get(String(m.userId));
        return {
          userId: String(m.userId),
          username: u?.username ?? 'unknown',
          displayName: u?.displayName ?? 'Unknown',
          avatar: u?.avatar ?? '',
          accountCreatedAt: u?.createdAt ?? null,
          role: m.role,
          customRoleIds: (m.customRoleIds ?? []).map(String),
          nickname: m.nickname,
          joinedAt: m.joinedAt,
          mutedUntil: m.mutedUntil,
          joinedVia: m.joinedVia
            ? {
                kind: m.joinedVia.kind,
                code: m.joinedVia.code,
                inviterName: m.joinedVia.inviterId ? (inviterOf.get(String(m.joinedVia.inviterId)) ?? null) : null,
              }
            : null,
          lastMessageAt: lastOf.get(String(m.userId)) ?? null,
          isOwner: String(m.userId) === String(server.ownerId),
        };
      }),
    });
  } catch (error) {
    console.error('List members error:', error);
    res.status(500).json({ error: 'Failed to load members' });
  }
}

/** Take people out of the server (kick / prune): membership, their server list, live rooms. */
async function removeMembers(server: IServer, userIds: string[], reason: 'kicked') {
  if (!userIds.length) return;
  const gone = new Set(userIds);
  await Server.updateOne({ _id: server._id }, { $pull: { members: { userId: { $in: userIds } } } });
  server.members = server.members.filter((m) => !gone.has(String(m.userId)));
  await User.updateMany({ _id: { $in: userIds } }, { $pull: { servers: server._id } });
  removeFromServerRooms(server._id, userIds, reason, server.name);
}

const bulkSchema = z.object({
  action: z.enum(['kick', 'add_role', 'remove_role']),
  userIds: z
    .array(z.string().refine((v) => mongoose.isValidObjectId(v), 'Invalid member'))
    .min(1)
    .max(100, 'Up to 100 at a time'),
  roleId: z
    .string()
    .refine((v) => mongoose.isValidObjectId(v), 'Invalid role')
    .optional(),
});

/**
 * POST /servers/:serverId/members/bulk — kick, or add/remove a custom role, for many at once.
 * Each person is checked like a single action (rank, permission); the ones you can't touch are
 * skipped and counted, never half-applied.
 */
export async function bulkMembers(req: Request, res: Response): Promise<void> {
  const parsed = bulkSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0].message });
    return;
  }
  const { action, userIds, roleId } = parsed.data;
  const me = req.user!.userId;
  try {
    const ctx = await staffOnly(req, res);
    if (!ctx) return;
    const { server, access } = ctx;
    const unique = [...new Set(userIds)];
    const targets = unique.filter(
      (id) => id !== me && server.members.some((m) => String(m.userId) === id) && outranks(access, server, id)
    );
    const skipped = unique.length - targets.length;

    if (action === 'kick') {
      if (!access.can(Permissions.KICK_MEMBERS)) {
        res.status(403).json({ error: 'You need Kick Members to do that' });
        return;
      }
      await removeMembers(server, targets, 'kicked');
      if (targets.length) {
        await AuditLog.insertMany(
          targets.map((t) => ({
            serverId: server._id,
            action: 'MEMBER_KICK',
            moderatorId: me,
            targetId: t,
            reason: 'Bulk kick',
          }))
        );
      }
      res.json({ done: targets.length, skipped });
      return;
    }

    if (!access.can(Permissions.MANAGE_ROLES)) {
      res.status(403).json({ error: 'You need Manage Roles to do that' });
      return;
    }
    const role = roleId ? await Role.findOne({ _id: roleId, serverId: server._id }) : null;
    if (!role || role.isSystemRole) {
      res.status(400).json({ error: 'Pick one of this server’s custom roles' });
      return;
    }
    if ((role.permissions & ~grantable(access)) !== 0) {
      res.status(403).json({ error: "You can't hand out a role with permissions you don't have" });
      return;
    }
    const filter = { _id: server._id };
    const op =
      action === 'add_role'
        ? { $addToSet: { 'members.$[m].customRoleIds': role._id } }
        : { $pull: { 'members.$[m].customRoleIds': role._id } };
    await Server.updateOne(filter, op, {
      arrayFilters: [{ 'm.userId': { $in: targets.map((t) => new mongoose.Types.ObjectId(t)) } }],
    });
    if (targets.length) {
      await AuditLog.insertMany(
        targets.map((t) => ({
          serverId: server._id,
          action: action === 'add_role' ? 'ROLE_ASSIGN' : 'ROLE_REMOVE',
          moderatorId: me,
          targetId: t,
          reason: role.name,
        }))
      );
      notifyPermissionsChanged(server._id);
    }
    res.json({ done: targets.length, skipped });
  } catch (error) {
    console.error('Bulk members error:', error);
    res.status(500).json({ error: 'Failed to update members' });
  }
}

const PRUNE_DAYS = [7, 30, 90, 180];

/**
 * POST /servers/:serverId/members/prune { days, dryRun }
 * Members with no role (staff or custom) who joined more than `days` ago and haven't written
 * anything since. dryRun counts them (and names a few) without removing anyone.
 */
export async function pruneMembers(req: Request, res: Response): Promise<void> {
  const days = Number(req.body?.days);
  const dryRun = req.body?.dryRun !== false;
  if (!PRUNE_DAYS.includes(days)) {
    res.status(400).json({ error: `Pick ${PRUNE_DAYS.join(', ')} days` });
    return;
  }
  const me = req.user!.userId;
  try {
    const ctx = await staffOnly(req, res);
    if (!ctx) return;
    const { server, access } = ctx;
    if (!access.can(Permissions.KICK_MEMBERS)) {
      res.status(403).json({ error: 'You need Kick Members to do that' });
      return;
    }
    const cutoff = new Date(Date.now() - days * 86_400_000);
    const active = new Set(
      (await Message.distinct('authorId', { serverId: server._id, createdAt: { $gte: cutoff } })).map(String)
    );
    const candidates = server.members
      .filter(
        (m) =>
          m.role === 'member' &&
          !(m.customRoleIds?.length ?? 0) &&
          String(m.userId) !== String(server.ownerId) &&
          String(m.userId) !== me &&
          new Date(m.joinedAt).getTime() < cutoff.getTime() &&
          !active.has(String(m.userId))
      )
      .map((m) => String(m.userId))
      .filter((id) => outranks(access, server, id));

    if (dryRun) {
      const sample = await User.find({ _id: { $in: candidates.slice(0, 5) } })
        .select('displayName')
        .lean();
      res.json({ count: candidates.length, sample: sample.map((u) => u.displayName) });
      return;
    }
    await removeMembers(server, candidates, 'kicked');
    if (candidates.length) {
      await AuditLog.create({
        serverId: server._id,
        action: 'MEMBER_PRUNE',
        moderatorId: me,
        reason: `Removed ${candidates.length} inactive for ${days}+ days`,
        metadata: { count: candidates.length, days },
      });
    }
    res.json({ removed: candidates.length });
  } catch (error) {
    console.error('Prune members error:', error);
    res.status(500).json({ error: 'Failed to prune members' });
  }
}
