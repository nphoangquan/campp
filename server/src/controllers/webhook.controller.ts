import { Request, Response } from 'express';
import { canUsePicture, PICTURE_ERROR } from '../utils/pictureRef';
import crypto from 'crypto';
import mongoose from 'mongoose';
import { z } from 'zod';
import { Server } from '../models/Server';
import { Channel } from '../models/Channel';
import { Message } from '../models/Message';
import { Webhook, type IWebhook } from '../models/Webhook';
import { AuditLog } from '../models/AuditLog';
import { getMemberAccess } from '../utils/memberPermissions';
import { Permissions } from '../utils/permissions';
import { getIO } from '../socket';
import { createMentionNotifications } from '../services/notification.service';

const MAX_PER_SERVER = 15;
const objectId = z.string().refine((v) => mongoose.isValidObjectId(v), 'Invalid id');
const hash = (token: string) => crypto.createHash('sha256').update(token).digest('hex');
const newToken = () => crypto.randomBytes(32).toString('base64url');

/** The URL a service posts to (relative; the client adds its origin). */
const urlOf = (id: unknown, token: string) => `/api/hooks/${String(id)}/${token}`;
const dto = (w: IWebhook, token?: string) => ({
  _id: String(w._id),
  name: w.name,
  avatar: w.avatar,
  channelId: String(w.channelId),
  uses: w.uses,
  lastUsedAt: w.lastUsedAt,
  createdAt: w.createdAt,
  ...(token ? { url: urlOf(w._id, token) } : {}),
});

/** Managing webhooks needs Manage Channels (or Manage Server). */
async function managedServer(serverId: unknown, userId: string, res: Response) {
  const server = mongoose.isValidObjectId(serverId) ? await Server.findById(serverId) : null;
  if (!server) {
    res.status(404).json({ error: 'Server not found' });
    return null;
  }
  const access = await getMemberAccess(server, userId);
  if (!access.can(Permissions.MANAGE_CHANNELS) && !access.can(Permissions.MANAGE_SERVER)) {
    res.status(403).json({ error: 'You need Manage Channels to manage webhooks' });
    return null;
  }
  return server;
}

async function textChannelOf(serverId: mongoose.Types.ObjectId, channelId: string) {
  return Channel.findOne({ _id: channelId, serverId, type: 'text', parentId: null });
}

/** GET /servers/:serverId/webhooks */
export async function listWebhooks(req: Request, res: Response): Promise<void> {
  try {
    const server = await managedServer(req.params.serverId, req.user!.userId, res);
    if (!server) return;
    const hooks = await Webhook.find({ serverId: server._id }).sort({ createdAt: 1 });
    res.json({ webhooks: hooks.map((w) => dto(w)) });
  } catch (error) {
    console.error('List webhooks error:', error);
    res.status(500).json({ error: 'Failed to load webhooks' });
  }
}

const createSchema = z.object({ name: z.string().trim().min(1).max(80), channelId: objectId });

/** POST /servers/:serverId/webhooks — the full URL is in this answer only. */
export async function createWebhook(req: Request, res: Response): Promise<void> {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0].message });
    return;
  }
  try {
    const server = await managedServer(req.params.serverId, req.user!.userId, res);
    if (!server) return;
    if (!(await textChannelOf(server._id, parsed.data.channelId))) {
      res.status(400).json({ error: 'Pick one of this server’s text channels' });
      return;
    }
    if ((await Webhook.countDocuments({ serverId: server._id })) >= MAX_PER_SERVER) {
      res.status(400).json({ error: `A server can have up to ${MAX_PER_SERVER} webhooks` });
      return;
    }
    const token = newToken();
    const w = await Webhook.create({
      serverId: server._id,
      channelId: parsed.data.channelId,
      name: parsed.data.name,
      tokenHash: hash(token),
      creatorId: req.user!.userId,
    });
    await AuditLog.create({
      serverId: server._id,
      action: 'WEBHOOK_CREATE',
      moderatorId: req.user!.userId,
      reason: w.name,
      metadata: { channelId: parsed.data.channelId },
    });
    res.status(201).json({ webhook: dto(w, token) });
  } catch (error) {
    console.error('Create webhook error:', error);
    res.status(500).json({ error: 'Failed to create the webhook' });
  }
}

const updateSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  channelId: objectId.optional(),
  /** '' or one of your uploaded avatars (checked below) */
  avatar: z.string().max(500).optional(),
  resetToken: z.boolean().optional(),
});

/** PATCH /webhooks/:webhookId — rename, move, new picture, or a new secret URL. */
export async function updateWebhook(req: Request, res: Response): Promise<void> {
  const parsed = updateSchema.safeParse(req.body);
  if (!parsed.success || !mongoose.isValidObjectId(req.params.webhookId)) {
    res.status(400).json({ error: parsed.success ? 'Invalid webhook' : parsed.error.issues[0].message });
    return;
  }
  try {
    const w = await Webhook.findById(req.params.webhookId);
    if (!w || !(await managedServer(w.serverId, req.user!.userId, res))) {
      if (!w) res.status(404).json({ error: 'Webhook not found' });
      return;
    }
    const { name, channelId, avatar, resetToken } = parsed.data;
    if (channelId && !(await textChannelOf(w.serverId, channelId))) {
      res.status(400).json({ error: 'Pick one of this server’s text channels' });
      return;
    }
    if (name) w.name = name;
    if (channelId) w.channelId = new mongoose.Types.ObjectId(channelId);
    if (avatar !== undefined) {
      if (!(await canUsePicture(avatar, req.user!.userId, ['avatar'], w.avatar))) {
        res.status(400).json({ error: PICTURE_ERROR });
        return;
      }
      w.avatar = avatar;
    }
    let token: string | undefined;
    if (resetToken) {
      token = newToken();
      w.tokenHash = hash(token);
    }
    await w.save();
    res.json({ webhook: dto(w, token) });
  } catch (error) {
    console.error('Update webhook error:', error);
    res.status(500).json({ error: 'Failed to update the webhook' });
  }
}

/** DELETE /webhooks/:webhookId — its URL stops working; its past messages stay. */
export async function deleteWebhook(req: Request, res: Response): Promise<void> {
  if (!mongoose.isValidObjectId(req.params.webhookId)) {
    res.status(400).json({ error: 'Invalid webhook' });
    return;
  }
  try {
    const w = await Webhook.findById(req.params.webhookId);
    if (!w) {
      res.status(404).json({ error: 'Webhook not found' });
      return;
    }
    if (!(await managedServer(w.serverId, req.user!.userId, res))) return;
    await Webhook.deleteOne({ _id: w._id });
    await AuditLog.create({
      serverId: w.serverId,
      action: 'WEBHOOK_DELETE',
      moderatorId: req.user!.userId,
      reason: w.name,
    });
    res.json({ ok: true });
  } catch (error) {
    console.error('Delete webhook error:', error);
    res.status(500).json({ error: 'Failed to delete the webhook' });
  }
}

// ------------------------------------------------------------------ posting (no login)

const postSchema = z.object({
  content: z.string().trim().min(1, 'content is required').max(2000, 'content must be at most 2000 characters'),
  username: z.string().trim().min(1).max(80).optional(),
  avatarUrl: z.string().url().startsWith('https://').max(500).optional(),
});

/** 30 posts a minute per webhook, so a runaway script can't flood a channel. */
const buckets = new Map<string, { count: number; resetAt: number }>();
function allowed(id: string): number {
  const now = Date.now();
  const b = buckets.get(id);
  if (!b || now >= b.resetAt) {
    buckets.set(id, { count: 1, resetAt: now + 60_000 });
    return 0;
  }
  if (b.count >= 30) return Math.ceil((b.resetAt - now) / 1000);
  b.count++;
  return 0;
}

/**
 * POST /api/hooks/:webhookId/:token { content, username?, avatarUrl? }
 * Posts as the webhook (shown with an APP tag). @everyone/@here only work if the person who made
 * the webhook may use them; mentions of people notify as usual.
 */
export async function executeWebhook(req: Request, res: Response): Promise<void> {
  const { webhookId, token } = req.params as Record<string, string>;
  if (!mongoose.isValidObjectId(webhookId) || !token || token.length > 100) {
    res.status(404).json({ error: 'Unknown webhook' });
    return;
  }
  const parsed = postSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0].message });
    return;
  }
  try {
    const w = await Webhook.findById(webhookId).select('+tokenHash');
    const given = Buffer.from(hash(token));
    if (!w || !crypto.timingSafeEqual(given, Buffer.from(w.tokenHash))) {
      res.status(404).json({ error: 'Unknown webhook' });
      return;
    }
    const wait = allowed(webhookId);
    if (wait) {
      res.status(429).json({ error: `Too many posts from this webhook. Try again in ${wait}s.`, retryAfter: wait });
      return;
    }
    const channel = await Channel.findById(w.channelId);
    if (!channel) {
      res.status(410).json({ error: 'The channel for this webhook no longer exists' });
      return;
    }
    const { content, username, avatarUrl } = parsed.data;
    const message = await Message.create({
      content,
      authorId: w.creatorId,
      channelId: channel._id,
      serverId: channel.serverId,
      type: 'default',
      webhook: { id: w._id, name: username ?? w.name, avatar: avatarUrl ?? w.avatar },
    });
    await Webhook.updateOne({ _id: w._id }, { $inc: { uses: 1 }, $set: { lastUsedAt: new Date() } });
    createMentionNotifications(
      message._id,
      channel._id as mongoose.Types.ObjectId,
      channel.serverId as mongoose.Types.ObjectId,
      String(w.creatorId),
      content
    ).catch((err) => console.error('Webhook mentions error:', err));
    const populated = await Message.findById(message._id).populate(
      'authorId',
      'username displayName avatar banner status'
    );
    getIO()
      ?.to(`channel:${String(channel._id)}`)
      .emit('messageReceived', populated);
    res.status(201).json({ id: String(message._id) });
  } catch (error) {
    console.error('Execute webhook error:', error);
    res.status(500).json({ error: 'Failed to post' });
  }
}
