import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { Server } from '../models/Server';
import { Role } from '../models/Role';
import { Channel } from '../models/Channel';
import { Message } from '../models/Message';
import { AuditLog } from '../models/AuditLog';
import { User } from '../models/User';
import { checkRaid } from '../utils/safety';
import { getMemberAccess, notifyPermissionsChanged } from '../utils/memberPermissions';
import { Permissions } from '../utils/permissions';
import { announceMessage } from '../socket/announce';
import type { IServer } from '../models/Server';

const objectId = z.string().refine((v) => mongoose.isValidObjectId(v), 'Invalid id');

async function managed(req: Request, res: Response): Promise<IServer | null> {
  const server = await Server.findById(req.params.serverId);
  if (!server) {
    res.status(404).json({ error: 'Server not found' });
    return null;
  }
  const access = await getMemberAccess(server, req.user!.userId);
  if (!access.can(Permissions.MANAGE_SERVER)) {
    res.status(403).json({ error: 'You need Manage Server to do that' });
    return null;
  }
  return server;
}

// ---------------------------------------------------------------- AutoMod

const automodSchema = z.object({
  enabled: z.boolean(),
  blockedWords: z.array(z.string().trim().min(1).max(60)).max(200, 'Up to 200 blocked words'),
  blockLinks: z.boolean(),
  allowedDomains: z
    .array(
      z
        .string()
        .trim()
        .toLowerCase()
        .regex(/^(\*\.)?([a-z0-9-]+\.)+[a-z]{2,}$/, 'Domains look like youtube.com')
    )
    .max(50),
  blockInvites: z.boolean(),
  mentionLimit: z.number().int().min(0).max(50),
  action: z.enum(['block', 'block_alert', 'block_timeout']),
  timeoutMinutes: z.number().int().min(1).max(10080),
  exemptRoleIds: z.array(objectId).max(50),
});

/** GET /servers/:serverId/automod — managers only (the word list stays private). */
export async function getAutomod(req: Request, res: Response): Promise<void> {
  try {
    if (!(await managed(req, res))) return;
    const s = await Server.findById(req.params.serverId).select('+automod').lean();
    res.json({ automod: s?.automod });
  } catch (error) {
    console.error('Get automod error:', error);
    res.status(500).json({ error: 'Failed to load AutoMod' });
  }
}

/** PUT /servers/:serverId/automod */
export async function updateAutomod(req: Request, res: Response): Promise<void> {
  const parsed = automodSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0].message });
    return;
  }
  try {
    const server = await managed(req, res);
    if (!server) return;
    const roleIds = parsed.data.exemptRoleIds;
    if (
      roleIds.length &&
      (await Role.countDocuments({ _id: { $in: roleIds }, serverId: server._id })) !== roleIds.length
    ) {
      res.status(400).json({ error: 'Exempt roles must be roles of this server' });
      return;
    }
    const unique = (list: string[]) => [...new Map(list.map((w) => [w.toLowerCase(), w])).values()];
    const automod = {
      ...parsed.data,
      blockedWords: unique(parsed.data.blockedWords),
      allowedDomains: unique(parsed.data.allowedDomains.map((d) => d.replace(/^\*\./, ''))),
    };
    await Server.updateOne({ _id: server._id }, { $set: { automod } });
    await AuditLog.create({
      serverId: server._id,
      action: 'AUTOMOD_UPDATE',
      moderatorId: req.user!.userId,
      reason: automod.enabled ? 'AutoMod on' : 'AutoMod off',
      metadata: { words: automod.blockedWords.length, blockLinks: automod.blockLinks, action: automod.action },
    });
    res.json({ automod });
  } catch (error) {
    console.error('Update automod error:', error);
    res.status(500).json({ error: 'Failed to save AutoMod' });
  }
}

// ---------------------------------------------------------------- Onboarding

const onboardingSchema = z.object({
  enabled: z.boolean(),
  welcomeTitle: z.string().trim().max(80),
  welcomeMessage: z.string().trim().max(1000),
  rules: z.array(z.string().trim().min(1, 'Rules can’t be empty').max(300)).max(20, 'Up to 20 rules'),
  requireAgreement: z.boolean(),
  systemChannelId: objectId.nullable(),
});

/** PUT /servers/:serverId/onboarding */
export async function updateOnboarding(req: Request, res: Response): Promise<void> {
  const parsed = onboardingSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0].message });
    return;
  }
  const body = parsed.data;
  try {
    const server = await managed(req, res);
    if (!server) return;
    if (body.requireAgreement && body.rules.length === 0) {
      res.status(400).json({ error: 'Add at least one rule before asking people to agree' });
      return;
    }
    if (body.systemChannelId) {
      const ch = await Channel.findOne({
        _id: body.systemChannelId,
        serverId: server._id,
        type: 'text',
        parentId: null,
      });
      if (!ch) {
        res.status(400).json({ error: 'Pick one of this server’s text channels' });
        return;
      }
    }
    const gateWasOn = !!(server.onboarding?.enabled && server.onboarding.requireAgreement);
    const gateIsOn = body.enabled && body.requireAgreement;
    server.onboarding = {
      ...body,
      systemChannelId: body.systemChannelId ? new mongoose.Types.ObjectId(body.systemChannelId) : null,
    };
    // Turning the rules gate on doesn't lock out people who are already here
    if (gateIsOn && !gateWasOn) {
      const now = new Date();
      for (const m of server.members) if (!m.rulesAcceptedAt) m.rulesAcceptedAt = now;
    }
    await server.save();
    await AuditLog.create({
      serverId: server._id,
      action: 'ONBOARDING_UPDATE',
      moderatorId: req.user!.userId,
      reason: body.enabled ? 'Onboarding on' : 'Onboarding off',
      metadata: { rules: body.rules.length, requireAgreement: body.requireAgreement },
    });
    notifyPermissionsChanged(server._id);
    res.json({ onboarding: server.onboarding });
  } catch (error) {
    console.error('Update onboarding error:', error);
    res.status(500).json({ error: 'Failed to save onboarding' });
  }
}

/** POST /servers/:serverId/rules/accept — a member agrees to the rules and may talk. */
export async function acceptRules(req: Request, res: Response): Promise<void> {
  const userId = req.user!.userId;
  try {
    const now = new Date();
    const updated = await Server.findOneAndUpdate(
      { _id: req.params.serverId, 'members.userId': userId },
      { $set: { 'members.$.rulesAcceptedAt': now } },
      { returnDocument: 'after' }
    );
    if (!updated) {
      res.status(404).json({ error: 'You are not in this server' });
      return;
    }
    res.json({ rulesAcceptedAt: now });
  } catch (error) {
    console.error('Accept rules error:', error);
    res.status(500).json({ error: 'Failed to save' });
  }
}

/** Makes someone a member; null when they already are (two clicks at once add one). */
export async function addMember(
  serverId: mongoose.Types.ObjectId,
  userId: string,
  joinedVia: NonNullable<IServer['members'][number]['joinedVia']>
) {
  const server = await Server.findOneAndUpdate(
    { _id: serverId, 'members.userId': { $ne: userId } },
    {
      $push: {
        members: {
          userId,
          role: 'member',
          customRoleIds: [],
          joinedAt: new Date(),
          nickname: '',
          mutedUntil: null,
          joinedVia,
        },
      },
    },
    { returnDocument: 'after' }
  );
  if (!server) return null;
  await User.findByIdAndUpdate(userId, { $addToSet: { servers: serverId } });
  void announceJoin(serverId, userId);
  void checkRaid(serverId);
  return server;
}

/**
 * After someone joins: a "joined" line in the system channel, if the server set one.
 * Fire-and-forget; a failure here never blocks the join.
 */
async function announceJoin(serverId: mongoose.Types.ObjectId | string, userId: string): Promise<void> {
  try {
    const server = await Server.findById(serverId).select('onboarding');
    const channelId = server?.onboarding?.systemChannelId;
    if (!channelId || !(await Channel.exists({ _id: channelId, serverId }))) return;
    const msg = await Message.create({
      content: 'joined the server',
      type: 'system',
      authorId: userId,
      channelId,
      serverId,
    });
    const populated = await Message.findById(msg._id).populate('authorId', 'username displayName avatar banner status');
    announceMessage(populated);
  } catch (error) {
    console.error('Announce join error:', error);
  }
}

// ---------------------------------------------------------------- Safety (verification, raids)

const safetySchema = z.object({
  requireVerifiedEmail: z.boolean(),
  minAccountAgeMinutes: z
    .number()
    .int()
    .min(0)
    .max(60 * 24 * 30),
  minMemberAgeMinutes: z
    .number()
    .int()
    .min(0)
    .max(60 * 24 * 7),
  raidProtection: z.boolean(),
  raidJoinsPerMinute: z.number().int().min(3).max(100),
  raidPauseMinutes: z
    .number()
    .int()
    .min(5)
    .max(60 * 24),
});

/** PUT /servers/:serverId/safety — who may talk right away, and raid protection. */
export async function updateSafety(req: Request, res: Response): Promise<void> {
  const parsed = safetySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0].message });
    return;
  }
  try {
    const server = await managed(req, res);
    if (!server) return;
    const set = Object.fromEntries(Object.entries(parsed.data).map(([k, v]) => [`safety.${k}`, v]));
    await Server.updateOne({ _id: server._id }, { $set: set });
    await AuditLog.create({
      serverId: server._id,
      action: 'SAFETY_UPDATE',
      moderatorId: req.user!.userId,
      reason: 'Safety settings changed',
      metadata: parsed.data,
    });
    notifyPermissionsChanged(server._id);
    const fresh = await Server.findById(server._id).select('safety').lean();
    res.json({ safety: fresh?.safety });
  } catch (error) {
    console.error('Update safety error:', error);
    res.status(500).json({ error: 'Failed to save safety settings' });
  }
}

/** POST /servers/:serverId/safety/pause { minutes } — pause joins by hand (0 = open again). */
export async function pauseJoins(req: Request, res: Response): Promise<void> {
  const minutes = Number(req.body?.minutes);
  if (!Number.isInteger(minutes) || minutes < 0 || minutes > 60 * 24 * 7) {
    res.status(400).json({ error: 'Pick how long to pause joins' });
    return;
  }
  try {
    const server = await Server.findById(req.params.serverId);
    if (!server) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }
    const access = await getMemberAccess(server, req.user!.userId);
    if (!access.can(Permissions.MANAGE_SERVER) && !access.can(Permissions.BAN_MEMBERS)) {
      res.status(403).json({ error: 'You need Manage Server or Ban Members to do that' });
      return;
    }
    const until = minutes ? new Date(Date.now() + minutes * 60_000) : null;
    await Server.updateOne({ _id: server._id }, { $set: { 'safety.joinsPausedUntil': until } });
    await AuditLog.create({
      serverId: server._id,
      action: 'RAID_PAUSE',
      moderatorId: req.user!.userId,
      reason: until ? `Joins paused for ${minutes} min` : 'Joins open again',
      metadata: { until },
    });
    res.json({ joinsPausedUntil: until });
  } catch (error) {
    console.error('Pause joins error:', error);
    res.status(500).json({ error: 'Failed to pause joins' });
  }
}
