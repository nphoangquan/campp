import mongoose from 'mongoose';
import { canUsePicture, HEX_COLOR, PICTURE_ERROR } from '../utils/pictureRef';
import { escapeRegex } from '../utils/paging';
import { checkRaid, joinsPausedUntil, pausedMessage } from '../utils/safety';
import { announceJoin } from './community.controller';
import { Request, Response } from 'express';
import { Server } from '../models/Server';
import { Category } from '../models/Category';
import type { IChannel } from '../models/Channel';
import type { IServer } from '../models/Server';
import {
  canViewChannel,
  getMemberAccess,
  notifyPermissionsChanged,
  Permissions,
  removeFromServerRooms,
} from '../utils/memberPermissions';
import { AuditLog } from '../models/AuditLog';
import { consumeInvite, resolveInvite } from './invite.controller';
import { getIO } from '../socket';
import { User } from '../models/User';
import { Ban } from '../models/Ban';
import { initDefaultRoles } from './role.controller';
import crypto from 'crypto';
import { createServerSchema, updateServerSchema } from '../validators/server.validator';
import { BLUEPRINTS, BLUEPRINT_GROUPS, MODULES, mergeBlueprint } from '../config/blueprints';
import { applySnapshot, buildFromBlueprint, remixInto } from '../services/serverBuilder';
import { ServerTemplate } from '../models/ServerTemplate';
import { TEMPLATE_MISSING } from './template.controller';
import { purgeServer } from '../utils/cleanup';
import { LIMITS } from '../utils/limits';

export async function getTemplates(req: Request, res: Response): Promise<void> {
  try {
    // Blueprints and modules; the client merges them for its live preview the same way the server does
    res.json({ templates: BLUEPRINTS, modules: MODULES, groups: BLUEPRINT_GROUPS });
  } catch (error) {
    console.error('Get templates error:', error);
    res.status(500).json({ error: 'Failed to get templates' });
  }
}

export async function createServer(req: Request, res: Response): Promise<void> {
  const result = createServerSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: result.error.issues[0].message });
    return;
  }

  const userId = req.user!.userId;
  const { templateId, modules, remixFrom, fromTemplate, icon, description } = result.data;
  const blueprint = BLUEPRINTS.find((t) => t.id === templateId) ?? BLUEPRINTS[0];
  const moduleIds = (modules ?? blueprint.modules).filter((id) => MODULES.some((m) => m.id === id));

  try {
    if (icon && !(await canUsePicture(icon, userId, ['server_icon']))) {
      res.status(400).json({ error: PICTURE_ERROR });
      return;
    }
    if ((await User.findById(userId).select('servers').lean())!.servers.length >= LIMITS.SERVERS_PER_USER) {
      res
        .status(400)
        .json({ error: `You can be in up to ${LIMITS.SERVERS_PER_USER} servers. Leave one to make another.` });
      return;
    }
    const server = await Server.create({
      name: result.data.name,
      icon: icon ?? '',
      description: description ?? '',
      ownerId: userId,
      members: [
        {
          userId,
          role: 'admin',
          customRoleIds: [],
          joinedAt: new Date(),
          nickname: '',
          mutedUntil: null,
        },
      ],
    });

    const roleIds = await initDefaultRoles(String(server._id));
    server.roles = roleIds as any;
    await server.save();

    const shared = fromTemplate ? await ServerTemplate.findOne({ code: fromTemplate }) : null;
    if (fromTemplate && !shared) {
      await purgeServer(server._id as never);
      await Server.deleteOne({ _id: server._id });
      res.status(404).json({ error: TEMPLATE_MISSING });
      return;
    }
    if (shared) {
      await applySnapshot(server, shared.snapshot);
      await ServerTemplate.updateOne({ _id: shared._id }, { $inc: { uses: 1 } });
    } else if (remixFrom) {
      const problem = await remixInto(server, remixFrom, userId);
      if (problem) {
        await purgeServer(server._id as never);
        await Server.deleteOne({ _id: server._id });
        res.status(400).json({ error: problem });
        return;
      }
    } else {
      await buildFromBlueprint(server, mergeBlueprint(blueprint, moduleIds));
    }

    await server.save();
    await User.findByIdAndUpdate(userId, { $push: { servers: server._id } });

    res.status(201).json({ server });
  } catch (error) {
    console.error('Create server error:', error);
    res.status(500).json({ error: 'Failed to create server' });
  }
}

export async function getServer(req: Request, res: Response): Promise<void> {
  const { serverId } = req.params;
  const userId = req.user!.userId;

  try {
    const server = await Server.findById(serverId)
      .populate('categories')
      .populate('channels')
      .select(
        'name description icon banner ownerId members categories channels roles inviteCode discoverable category tags onboarding safety createdAt updatedAt'
      )
      .lean();

    if (!server) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }

    const isMember = server.members.some((m) => m.userId.toString() === userId);
    if (!isMember) {
      res.status(403).json({ error: 'You are not a member of this server' });
      return;
    }

    const access = await getMemberAccess(server as unknown as IServer, userId);
    const channels = (server.channels as unknown as IChannel[]).filter((ch) => canViewChannel(access, ch));
    res.json({ server: { ...server, channels } });
  } catch (error) {
    console.error('Get server error:', error);
    res.status(500).json({ error: 'Failed to get server' });
  }
}

export async function updateServer(req: Request, res: Response): Promise<void> {
  const { serverId } = req.params;
  const userId = req.user!.userId;

  const result = updateServerSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: result.error.issues[0].message });
    return;
  }

  try {
    const server = await Server.findById(serverId);
    if (!server) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }
    if (!(await getMemberAccess(server, userId)).can(Permissions.MANAGE_SERVER)) {
      res.status(403).json({ error: 'You need Manage Server to update settings' });
      return;
    }

    const updates: Record<string, unknown> = {};
    if (result.data.name !== undefined) updates.name = result.data.name;
    if (result.data.description !== undefined) updates.description = result.data.description;
    const { icon, banner } = result.data;
    if (icon !== undefined) {
      if (!(await canUsePicture(icon, userId, ['server_icon'], server.icon))) {
        res.status(400).json({ error: PICTURE_ERROR });
        return;
      }
      updates.icon = icon;
    }
    if (banner !== undefined) {
      if (!HEX_COLOR.test(banner) && !(await canUsePicture(banner, userId, ['server_banner'], server.banner))) {
        res.status(400).json({ error: PICTURE_ERROR });
        return;
      }
      updates.banner = banner;
    }
    if (result.data.category !== undefined) updates.category = result.data.category;
    if (result.data.tags !== undefined) updates.tags = [...new Set(result.data.tags)];
    if (result.data.discoverable !== undefined) {
      // Listing needs a description people can judge the server by
      const description = (result.data.description ?? server.description ?? '').trim();
      if (result.data.discoverable && description.length < 20) {
        res
          .status(400)
          .json({ error: 'Add a description of at least 20 characters before listing the server in Discover' });
        return;
      }
      updates.discoverable = result.data.discoverable;
    }

    const updated = await Server.findByIdAndUpdate(serverId, updates, { returnDocument: 'after' });
    res.json({ server: updated });
  } catch (error) {
    console.error('Update server error:', error);
    res.status(500).json({ error: 'Failed to update server' });
  }
}

export async function regenerateInviteCode(req: Request, res: Response): Promise<void> {
  const { serverId } = req.params;
  const userId = req.user!.userId;

  try {
    const server = await Server.findById(serverId);
    if (!server) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }
    if (!(await getMemberAccess(server, userId)).can(Permissions.MANAGE_SERVER)) {
      res.status(403).json({ error: 'You need Manage Server to regenerate invite link' });
      return;
    }

    server.inviteCode = crypto.randomBytes(4).toString('hex');
    await server.save();
    res.json({ server });
  } catch (error) {
    console.error('Regenerate invite error:', error);
    res.status(500).json({ error: 'Failed to regenerate invite link' });
  }
}

export async function deleteServer(req: Request, res: Response): Promise<void> {
  const { serverId } = req.params;
  const userId = req.user!.userId;

  try {
    const server = await Server.findById(serverId);
    if (!server) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }
    if (server.ownerId.toString() !== userId) {
      res.status(403).json({ error: 'Only the server owner can delete the server' });
      return;
    }

    await purgeServer(serverId as string);
    await Category.deleteMany({ serverId });

    const memberIds = server.members.map((m) => m.userId);
    await User.updateMany({ _id: { $in: memberIds } }, { $pull: { servers: server._id } });
    await Server.findByIdAndDelete(serverId);
    removeFromServerRooms(
      serverId,
      memberIds.filter((id) => String(id) !== userId),
      'deleted',
      server.name
    );
    removeFromServerRooms(serverId, [userId], 'left');
    res.json({ message: 'Server deleted successfully' });
  } catch (error) {
    console.error('Delete server error:', error);
    res.status(500).json({ error: 'Failed to delete server' });
  }
}

export async function joinServerByInvite(req: Request, res: Response): Promise<void> {
  const inviteCode = String(req.params.inviteCode);
  const userId = req.user!.userId;

  try {
    const resolved = await resolveInvite(inviteCode);
    if (!resolved.ok) {
      res.status(resolved.status).json({ error: resolved.error });
      return;
    }
    const { server, invite } = resolved;

    const banned = await Ban.findOne({ serverId: server._id, userId });
    if (banned) {
      res.status(403).json({ error: 'You are banned from this server' });
      return;
    }
    const paused = joinsPausedUntil(server);
    if (paused && !server.members.some((m) => m.userId.toString() === userId)) {
      res.status(403).json({ error: pausedMessage(paused), paused: true });
      return;
    }

    const alreadyMember = server.members.some((m) => m.userId.toString() === userId);
    if (alreadyMember) {
      res.json({ server, alreadyMember: true });
      return;
    }

    if (((await User.findById(userId).select('servers').lean())?.servers.length ?? 0) >= LIMITS.SERVERS_PER_USER) {
      res
        .status(400)
        .json({ error: `You can be in up to ${LIMITS.SERVERS_PER_USER} servers. Leave one to join this.` });
      return;
    }

    // Count the use before joining; a limited invite spent meanwhile turns this join away.
    if (invite && !(await consumeInvite(invite))) {
      res.status(410).json({ error: 'This invite has expired or reached its limit' });
      return;
    }

    server.members.push({
      userId: userId as any,
      role: 'member',
      customRoleIds: [],
      joinedAt: new Date(),
      nickname: '',
      mutedUntil: null,
      joinedVia: { kind: 'invite', code: invite?.code ?? server.inviteCode, inviterId: invite?.createdBy ?? null },
    });
    await server.save();
    await User.findByIdAndUpdate(userId, { $push: { servers: server._id } });
    void announceJoin(server._id, userId);
    void checkRaid(server._id);

    res.json({ server, alreadyMember: false });
  } catch (error) {
    console.error('Join server error:', error);
    res.status(500).json({ error: 'Failed to join server' });
  }
}

export async function leaveServer(req: Request, res: Response): Promise<void> {
  const { serverId } = req.params;
  const userId = req.user!.userId;

  try {
    const server = await Server.findById(serverId);
    if (!server) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }

    if (server.ownerId.toString() === userId) {
      res.status(400).json({ error: 'Server owner cannot leave. Transfer ownership or delete the server.' });
      return;
    }

    await Server.findByIdAndUpdate(serverId, { $pull: { members: { userId } } });
    removeFromServerRooms(serverId, [userId], 'left');
    await User.findByIdAndUpdate(userId, { $pull: { servers: serverId } });
    res.json({ message: 'Left the server' });
  } catch (error) {
    console.error('Leave server error:', error);
    res.status(500).json({ error: 'Failed to leave server' });
  }
}

export async function getServerMembers(req: Request, res: Response): Promise<void> {
  const { serverId } = req.params;
  const userId = req.user!.userId;
  const search = (req.query.search as string)?.trim().toLowerCase();
  const limit = Math.min(Math.max(parseInt(req.query.limit as string) || 200, 1), 500);
  const offset = Math.max(parseInt(req.query.offset as string) || 0, 0);

  try {
    const server = await Server.findById(serverId);
    if (!server) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }

    const isMember = server.members.some((m) => m.userId.toString() === userId);
    if (!isMember) {
      res.status(403).json({ error: 'You are not a member of this server' });
      return;
    }

    const memberIds = server.members.map((m) => m.userId);
    const baseMatch = { _id: { $in: memberIds } };
    const safe = search ? escapeRegex(String(search).slice(0, 50)) : '';
    const searchMatch = search
      ? { $or: [{ displayName: { $regex: safe, $options: 'i' } }, { username: { $regex: safe, $options: 'i' } }] }
      : {};
    const match = search ? { $and: [baseMatch, searchMatch] } : baseMatch;

    const searchLimit = search ? 100 : limit;
    // Pages are stable and useful on their own: people who are around first (invisible counts as
    // offline, except to themselves), then by name. A big server's first page is its online list.
    const users = await User.aggregate([
      { $match: match },
      {
        $addFields: {
          _away: {
            $cond: [
              {
                $or: [
                  { $in: ['$status', ['online', 'idle', 'dnd']] },
                  { $eq: ['$_id', new mongoose.Types.ObjectId(userId)] },
                ],
              },
              0,
              1,
            ],
          },
          _name: { $toLower: { $ifNull: ['$displayName', '$username'] } },
        },
      },
      { $sort: { _away: 1, _name: 1, _id: 1 } },
      { $skip: offset },
      { $limit: searchLimit },
      {
        $project: {
          username: 1,
          displayName: 1,
          avatar: 1,
          banner: 1,
          status: 1,
          activityStatus: 1,
          createdAt: 1,
        },
      },
    ]);

    // Build role/attribute map from server members
    const memberMap = new Map<string, { role: string; nickname: string; serverAvatar: string }>();
    for (const m of server.members) {
      memberMap.set(m.userId.toString(), { role: m.role, nickname: m.nickname ?? '', serverAvatar: m.avatar ?? '' });
    }

    const members = users.map((u) => {
      const obj = u as { _id: unknown; status?: string };
      const info = memberMap.get(String(obj._id));
      const extra = { role: info?.role, nickname: info?.nickname ?? '', serverAvatar: info?.serverAvatar ?? '' };
      if (String(obj._id) !== userId && obj.status === 'invisible') {
        return { ...obj, status: 'offline', ...extra };
      }
      return { ...obj, ...extra };
    });

    const total = search
      ? await User.countDocuments({
          _id: { $in: memberIds },
          $or: [{ displayName: { $regex: safe, $options: 'i' } }, { username: { $regex: safe, $options: 'i' } }],
        })
      : memberIds.length;

    res.json({ members, total, hasMore: offset + members.length < total });
  } catch (error) {
    console.error('Get members error:', error);
    res.status(500).json({ error: 'Failed to get members' });
  }
}

export async function getUserServers(req: Request, res: Response): Promise<void> {
  const userId = req.user!.userId;

  try {
    const user = await User.findById(userId).populate('servers').lean();
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    res.json({ servers: user.servers });
  } catch (error) {
    console.error('Get user servers error:', error);
    res.status(500).json({ error: 'Failed to get servers' });
  }
}

export async function transferOwnership(req: Request, res: Response): Promise<void> {
  const { serverId } = req.params;
  const { newOwnerId } = req.body;
  const userId = req.user!.userId;

  if (!newOwnerId) {
    res.status(400).json({ error: 'New owner ID is required' });
    return;
  }

  try {
    const server = await Server.findById(serverId);
    if (!server) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }
    if (server.ownerId.toString() !== userId) {
      res.status(403).json({ error: 'Only the server owner can transfer ownership' });
      return;
    }

    if (String(newOwnerId) === userId) {
      res.status(400).json({ error: 'You already own this server' });
      return;
    }
    const newOwnerMember = server.members.find((m) => m.userId.toString() === String(newOwnerId));
    if (!newOwnerMember) {
      res.status(400).json({ error: 'New owner must be a member of the server' });
      return;
    }

    // The new owner gets the Admin role; the previous owner keeps Admin too (as Discord does),
    // so handing over doesn't silently strip them of everything.
    newOwnerMember.role = 'admin';
    const oldOwnerMember = server.members.find((m) => m.userId.toString() === userId);
    if (oldOwnerMember) oldOwnerMember.role = 'admin';

    server.ownerId = newOwnerMember.userId;
    await server.save();
    await AuditLog.create({
      serverId: server._id,
      action: 'OWNER_TRANSFER',
      moderatorId: userId,
      targetId: newOwnerMember.userId,
    });
    notifyPermissionsChanged(server._id);
    res.json({ server });
  } catch (error) {
    console.error('Transfer ownership error:', error);
    res.status(500).json({ error: 'Failed to transfer ownership' });
  }
}

/**
 * Set your own nickname in a server (Discord's "server profile" name). Body: { nickname }.
 * Up to 32 characters; empty clears it so your display name shows again.
 */
export async function setMyNickname(req: Request, res: Response): Promise<void> {
  const serverId = String(req.params.serverId);
  const userId = req.user!.userId;
  const raw = req.body?.nickname;
  if (raw !== undefined && raw !== null && typeof raw !== 'string') {
    res.status(400).json({ error: 'Nickname must be text' });
    return;
  }
  const nickname = String(raw ?? '')
    .trim()
    .replace(/\s+/g, ' ');
  if (nickname.length > 32) {
    res.status(400).json({ error: 'Nicknames can be up to 32 characters' });
    return;
  }

  try {
    const server = await Server.findById(serverId);
    if (!server) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }
    const member = server.members.find((m) => m.userId.toString() === userId);
    if (!member) {
      res.status(403).json({ error: 'You are not a member of this server' });
      return;
    }
    member.nickname = nickname;
    await server.save();
    getIO()?.to(`server:${serverId}`).emit('memberUpdated', { serverId, userId, nickname });
    res.json({ nickname });
  } catch (error) {
    console.error('Set nickname error:', error);
    res.status(500).json({ error: 'Failed to change nickname' });
  }
}

/**
 * PATCH /servers/:serverId/members/me/avatar { avatar } — a picture for this server only
 * ('' goes back to your account picture). Everyone here sees it on your messages and in lists.
 */
export async function setMyServerAvatar(req: Request, res: Response): Promise<void> {
  const serverId = String(req.params.serverId);
  const userId = req.user!.userId;
  const avatar = req.body?.avatar;
  if (typeof avatar !== 'string') {
    res.status(400).json({ error: PICTURE_ERROR });
    return;
  }
  try {
    const current = (await Server.findOne({ _id: serverId }, { members: { $elemMatch: { userId } } }).lean())
      ?.members?.[0]?.avatar;
    if (!(await canUsePicture(avatar, userId, ['avatar'], current))) {
      res.status(400).json({ error: PICTURE_ERROR });
      return;
    }
    const updated = await Server.updateOne(
      { _id: serverId, 'members.userId': userId },
      { $set: { 'members.$.avatar': avatar } }
    );
    if (!updated.matchedCount) {
      res.status(403).json({ error: 'You are not a member of this server' });
      return;
    }
    getIO()?.to(`server:${serverId}`).emit('memberUpdated', { serverId, userId, serverAvatar: avatar });
    res.json({ avatar });
  } catch (error) {
    console.error('Set server avatar error:', error);
    res.status(500).json({ error: 'Failed to change the picture' });
  }
}
