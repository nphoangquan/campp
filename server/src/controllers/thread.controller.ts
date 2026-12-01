import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { Channel, type IChannel } from '../models/Channel';
import { Message } from '../models/Message';
import { Server } from '../models/Server';
import { getMemberChannelPermissions, hasChannelPermission } from '../utils/channelPermission';
import { Permissions } from '../utils/permissions';
import { getIO } from '../socket';

/**
 * Threads are channels of type 'thread' hanging off a message in a text channel. They reuse all of
 * the channel machinery (messages, rooms, permissions, slow mode, search); they never appear in the
 * channel list, and copy their parent's permission overrides (kept in sync when those change).
 */

const populateStarter = (id: unknown) =>
  Message.findById(id)
    .populate('authorId', 'username displayName avatar banner status')
    .populate({
      path: 'replyTo',
      select: 'content authorId deleted',
      populate: { path: 'authorId', select: 'username displayName' },
    });

async function readable(channelId: string, userId: string) {
  if (!mongoose.isValidObjectId(channelId)) return null;
  const channel = await Channel.findById(channelId);
  const server = channel ? await Server.findById(channel.serverId) : null;
  if (!channel || !server || !server.members.some((m) => String(m.userId) === userId)) return null;
  const perms = await getMemberChannelPermissions(userId, channel, server);
  return hasChannelPermission(perms, Permissions.READ_MESSAGES) ? { channel, server, perms } : null;
}

const toDto = (t: IChannel) => ({
  _id: t._id,
  name: t.name,
  parentId: t.parentId,
  serverId: t.serverId,
  starterMessageId: t.starterMessageId,
  messageCount: t.messageCount ?? 0,
  lastMessageAt: t.lastMessageAt,
  createdBy: t.createdBy,
  createdAt: t.createdAt,
});

const createSchema = z.object({
  messageId: z.string().refine((v) => mongoose.isValidObjectId(v), 'Invalid message'),
  name: z.string().trim().max(100).optional(),
});

/** POST /channels/:channelId/threads { messageId, name? } — one thread per message. */
export async function createThread(req: Request, res: Response): Promise<void> {
  const userId = req.user!.userId;
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0].message });
    return;
  }
  try {
    const ctx = await readable(String(req.params.channelId), userId);
    if (!ctx || ctx.channel.type !== 'text') {
      res.status(404).json({ error: 'Channel not found' });
      return;
    }
    if (!hasChannelPermission(ctx.perms, Permissions.SEND_MESSAGES)) {
      res.status(403).json({ error: 'You need to be able to send messages here to start a thread' });
      return;
    }
    const message = await Message.findOne({ _id: parsed.data.messageId, channelId: ctx.channel._id, deleted: false });
    if (!message) {
      res.status(404).json({ error: 'That message no longer exists' });
      return;
    }
    if (message.thread) {
      res.status(409).json({ error: 'This message already has a thread', thread: message.thread });
      return;
    }
    const fallback = (message.poll?.question || message.content || 'Thread').replace(/\s+/g, ' ').trim();
    const name = (parsed.data.name || fallback).slice(0, 100) || 'Thread';
    const thread = await Channel.create({
      name,
      type: 'thread',
      serverId: ctx.channel.serverId,
      parentId: ctx.channel._id,
      starterMessageId: message._id,
      permissionOverrides: ctx.channel.permissionOverrides,
      createdBy: userId,
      lastMessageAt: new Date(),
    });
    // The summary lives on the starter message too, so the channel shows it without another query
    const claimed = await Message.updateOne(
      { _id: message._id, thread: { $exists: false } },
      { thread: { _id: thread._id, name, messageCount: 0, lastMessageAt: thread.lastMessageAt } }
    );
    if (!claimed.modifiedCount) {
      // someone else started one at the same moment: keep theirs
      await Channel.deleteOne({ _id: thread._id });
      res.status(409).json({ error: 'This message already has a thread' });
      return;
    }
    getIO()
      ?.to(`channel:${ctx.channel._id}`)
      .emit('messageUpdated', await populateStarter(message._id));
    res.status(201).json({ thread: toDto(thread) });
  } catch (error) {
    console.error('Create thread error:', error);
    res.status(500).json({ error: 'Failed to start the thread' });
  }
}

/** GET /channels/:channelId/threads — the channel's threads, most recently active first. */
export async function listThreads(req: Request, res: Response): Promise<void> {
  try {
    const ctx = await readable(String(req.params.channelId), req.user!.userId);
    if (!ctx) {
      res.status(404).json({ error: 'Channel not found' });
      return;
    }
    const threads = await Channel.find({ type: 'thread', parentId: ctx.channel._id })
      .sort({ lastMessageAt: -1 })
      .limit(50);
    res.json({ threads: threads.map(toDto) });
  } catch (error) {
    console.error('List threads error:', error);
    res.status(500).json({ error: 'Failed to load threads' });
  }
}

/** GET /channels/threads/:threadId — the thread with its starter message, for the panel header. */
export async function getThread(req: Request, res: Response): Promise<void> {
  try {
    const ctx = await readable(String(req.params.threadId), req.user!.userId);
    if (!ctx || ctx.channel.type !== 'thread') {
      res.status(404).json({ error: 'Thread not found' });
      return;
    }
    const starter = await populateStarter(ctx.channel.starterMessageId);
    res.json({ thread: toDto(ctx.channel), starter: starter && !starter.deleted ? starter : null });
  } catch (error) {
    console.error('Get thread error:', error);
    res.status(500).json({ error: 'Failed to load the thread' });
  }
}

/** After a message lands in a thread: bump its count and refresh the starter's summary for the parent. */
export async function noteThreadMessage(channel: IChannel): Promise<void> {
  if (channel.type !== 'thread') return;
  try {
    const now = new Date();
    const updated = await Channel.findByIdAndUpdate(
      channel._id,
      { $inc: { messageCount: 1 }, lastMessageAt: now },
      { returnDocument: 'after' }
    );
    if (!updated?.starterMessageId) return;
    await Message.updateOne(
      { _id: updated.starterMessageId },
      { 'thread.messageCount': updated.messageCount, 'thread.lastMessageAt': now }
    );
    const starter = await populateStarter(updated.starterMessageId);
    if (starter) getIO()?.to(`channel:${updated.parentId}`).emit('messageUpdated', starter);
  } catch (error) {
    console.error('Thread summary error:', error);
  }
}
