import mongoose from 'mongoose';
import { enforceAutomod } from '../utils/automod';
import { Request, Response } from 'express';
import { Message } from '../models/Message';
import { Channel } from '../models/Channel';
import { Server } from '../models/Server';
import { sendMessageSchema, editMessageSchema } from '../validators/server.validator';
import { getMemberChannelPermissions, hasChannelPermission } from '../utils/channelPermission';
import { Permissions } from '../utils/permissions';
import { announceMessage } from '../socket/announce';
import { applyEdit } from '../utils/editHistory';
import { contentRefusal } from '../utils/plus';
import { resolveMentions, createMentionNotifications } from '../services/notification.service';
import { slowModeMessage, slowModeWait } from '../utils/slowMode';
import { noteThreadMessage } from './thread.controller';
import { softDeleteMessage } from '../utils/softDelete';

export async function getMessages(req: Request, res: Response): Promise<void> {
  const { channelId } = req.params;
  const userId = req.user!.userId;
  const limit = Math.min(parseInt(req.query.limit as string) || 50, 100);
  const before = req.query.before as string | undefined;

  const beforeId =
    before && mongoose.Types.ObjectId.isValid(before) && String(new mongoose.Types.ObjectId(before)) === before
      ? new mongoose.Types.ObjectId(before)
      : null;

  try {
    const channel = await Channel.findById(channelId);
    if (!channel) {
      res.status(404).json({ error: 'Channel not found' });
      return;
    }

    const server = await Server.findById(channel.serverId);
    if (!server) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }
    const isMember = server.members.some((m) => m.userId.toString() === userId);
    if (!isMember) {
      res.status(403).json({ error: 'You are not a member of this server' });
      return;
    }

    const perms = await getMemberChannelPermissions(userId, channel, server);
    if (!hasChannelPermission(perms, Permissions.READ_MESSAGES)) {
      res.status(403).json({ error: 'You do not have permission to read messages in this channel' });
      return;
    }

    const query: Record<string, unknown> = { channelId, deleted: { $ne: true } };
    if (beforeId) query._id = { $lt: beforeId };

    const messages = await Message.find(query)
      .sort({ _id: -1 })
      .limit(limit)
      .populate('authorId', 'username displayName avatar banner status')
      .populate({
        path: 'replyTo',
        select: 'content authorId deleted',
        populate: { path: 'authorId', select: 'username displayName' },
      })
      .lean();

    res.json({ messages: messages.reverse() });
  } catch (error) {
    console.error('Get messages error:', error);
    res.status(500).json({ error: 'Failed to get messages' });
  }
}

export async function sendMessage(req: Request, res: Response): Promise<void> {
  const { channelId } = req.params;
  const userId = req.user!.userId;

  const result = sendMessageSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: result.error.issues[0].message });
    return;
  }

  try {
    const channel = await Channel.findById(channelId);
    if (!channel) {
      res.status(404).json({ error: 'Channel not found' });
      return;
    }

    const server = await Server.findById(channel.serverId);
    if (!server) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }
    const isMember = server.members.some((m) => m.userId.toString() === userId);
    if (!isMember) {
      res.status(403).json({ error: 'You are not a member of this server' });
      return;
    }

    const perms = await getMemberChannelPermissions(userId, channel, server);
    if (!hasChannelPermission(perms, Permissions.SEND_MESSAGES)) {
      res.status(403).json({ error: 'You do not have permission to send messages in this channel' });
      return;
    }
    if (
      (result.data as { attachments?: unknown[] }).attachments?.length &&
      !hasChannelPermission(perms, Permissions.ATTACH_FILES)
    ) {
      res.status(403).json({ error: "You can't attach files in this channel" });
      return;
    }
    const tooMuch = await contentRefusal(userId, result.data.content, String(server._id));
    if (tooMuch) {
      res.status(403).json(tooMuch);
      return;
    }
    const wait = await slowModeWait(channel, userId, perms);
    if (wait > 0) {
      res.status(429).json({ error: slowModeMessage(wait), retryAfter: wait });
      return;
    }
    const blocked = await enforceAutomod(server, channel, userId, result.data.content);
    if (blocked) {
      res.status(422).json({ error: blocked, automod: true });
      return;
    }

    // Same mention handling as the socket path, so REST-sent messages reach the inbox too.
    const content = result.data.content;
    const { mentionIds, everyoneIds, hereIds } = await resolveMentions(content, channel.serverId, userId);

    const messageData: Record<string, unknown> = {
      content,
      authorId: userId,
      channelId,
      serverId: channel.serverId,
      type: 'default',
      mentions: [...mentionIds, ...everyoneIds, ...hereIds],
    };

    if (result.data.replyTo) {
      const replyMsg = await Message.findById(result.data.replyTo);
      if (replyMsg && replyMsg.channelId.toString() === channelId) {
        messageData.type = 'reply';
        messageData.replyTo = result.data.replyTo;
      }
    }

    if (result.data.attachments && result.data.attachments.length > 0) {
      messageData.attachments = result.data.attachments;
    }

    const message = await Message.create(messageData);
    createMentionNotifications(message._id, message.channelId, message.serverId, userId, content).catch((err) =>
      console.error('createMentionNotifications error:', err)
    );
    const populated = await Message.findById(message._id)
      .populate('authorId', 'username displayName avatar banner status')
      .populate({
        path: 'replyTo',
        select: 'content authorId deleted',
        populate: { path: 'authorId', select: 'username displayName' },
      });

    announceMessage(populated); // same as the socket path, so people see it live
    void noteThreadMessage(channel);
    res.status(201).json({ message: populated });
  } catch (error) {
    console.error('Send message error:', error);
    res.status(500).json({ error: 'Failed to send message' });
  }
}

export async function editMessage(req: Request, res: Response): Promise<void> {
  const { messageId } = req.params;
  const userId = req.user!.userId;

  const result = editMessageSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: result.error.issues[0].message });
    return;
  }

  try {
    const message = await Message.findById(messageId);
    if (!message || message.deleted) {
      res.status(404).json({ error: 'Message not found' });
      return;
    }
    if (message.authorId.toString() !== userId) {
      res.status(403).json({ error: 'You can only edit your own messages' });
      return;
    }

    const channel = await Channel.findById(message.channelId);
    const server = await Server.findById(message.serverId);
    if (channel && server) {
      const perms = await getMemberChannelPermissions(userId, channel, server);
      if (!hasChannelPermission(perms, Permissions.SEND_MESSAGES)) {
        res.status(403).json({ error: 'You do not have permission to send messages in this channel' });
        return;
      }
      const blocked = await enforceAutomod(server, channel, userId, result.data.content);
      if (blocked) {
        res.status(422).json({ error: blocked, automod: true });
        return;
      }
    }

    if (message.poll || message.webhook) {
      res.status(400).json({ error: message.poll ? "Polls can't be edited" : "Webhook posts can't be edited" });
      return;
    }
    const tooMuch = await contentRefusal(
      userId,
      result.data.content,
      message.serverId ? String(message.serverId) : null,
      message.content
    );
    if (tooMuch) {
      res.status(403).json(tooMuch);
      return;
    }
    await applyEdit(message, result.data.content);

    const populated = await Message.findById(messageId)
      .populate('authorId', 'username displayName avatar banner status')
      .populate({
        path: 'replyTo',
        select: 'content authorId deleted',
        populate: { path: 'authorId', select: 'username displayName' },
      });

    res.json({ message: populated });
  } catch (error) {
    console.error('Edit message error:', error);
    res.status(500).json({ error: 'Failed to edit message' });
  }
}

export async function deleteMessage(req: Request, res: Response): Promise<void> {
  const { messageId } = req.params;
  const userId = req.user!.userId;

  try {
    const message = await Message.findById(messageId);
    if (!message || message.deleted) {
      res.status(404).json({ error: 'Message not found' });
      return;
    }

    const server = await Server.findById(message.serverId);
    const channel = await Channel.findById(message.channelId);
    const isAuthor = message.authorId.toString() === userId;

    if (!isAuthor && server && channel) {
      const perms = await getMemberChannelPermissions(userId, channel, server);
      if (!hasChannelPermission(perms, Permissions.MANAGE_MESSAGES)) {
        res.status(403).json({ error: 'You do not have permission to delete this message' });
        return;
      }
    } else if (!isAuthor) {
      res.status(403).json({ error: 'You do not have permission to delete this message' });
      return;
    }

    // same as the socket path: open clients drop it and mark replies to it; inboxes lose its pings
    await softDeleteMessage(message);
    res.json({ message: { _id: messageId, deleted: true, channelId: message.channelId } });
  } catch (error) {
    console.error('Delete message error:', error);
    res.status(500).json({ error: 'Failed to delete message' });
  }
}

/** Earlier versions of a message (oldest first), then the current one. Anyone who can read the channel. */
export async function getEditHistory(req: Request, res: Response): Promise<void> {
  const { messageId } = req.params;
  const userId = req.user!.userId;
  try {
    const message = await Message.findById(messageId).select('+editHistory');
    if (!message || message.deleted) {
      res.status(404).json({ error: 'Message not found' });
      return;
    }
    const [channel, server] = await Promise.all([
      Channel.findById(message.channelId),
      Server.findById(message.serverId),
    ]);
    if (!channel || !server || !server.members.some((m) => m.userId.toString() === userId)) {
      res.status(404).json({ error: 'Message not found' });
      return;
    }
    const perms = await getMemberChannelPermissions(userId, channel, server);
    if (!hasChannelPermission(perms, Permissions.READ_MESSAGES)) {
      res.status(403).json({ error: 'You do not have permission to read this channel' });
      return;
    }
    const versions = [
      ...(message.editHistory ?? []).map((v) => ({ content: v.content, editedAt: v.editedAt })),
      { content: message.content, editedAt: message.editedAt ?? message.createdAt, current: true },
    ];
    res.json({ versions });
  } catch (error) {
    console.error('Get edit history error:', error);
    res.status(500).json({ error: 'Failed to load edit history' });
  }
}
