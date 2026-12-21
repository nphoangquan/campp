import { Request, Response } from 'express';
import { Message } from '../models/Message';
import { Channel } from '../models/Channel';
import { Server } from '../models/Server';
import type { IChannel } from '../models/Channel';
import { canViewChannel, getMemberAccess } from '../utils/memberPermissions';
import { ReadState } from '../models/ReadState';
import { Notification } from '../models/Notification';
import { getMemberChannelPermissions, hasChannelPermission } from '../utils/channelPermission';
import { Permissions } from '../utils/permissions';
import { LIMITS } from '../utils/limits';

export async function markChannelRead(req: Request, res: Response): Promise<void> {
  const { channelId } = req.params;
  const userId = req.user!.userId;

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
      res.status(403).json({ error: 'You do not have permission to read this channel' });
      return;
    }

    // "Mark unread": read up to just before this message, so it and everything after count as new
    let lastReadAt = new Date();
    const unreadFrom =
      typeof req.body?.unreadFrom === 'string' && /^[0-9a-f]{24}$/i.test(req.body.unreadFrom)
        ? req.body.unreadFrom
        : null;
    if (unreadFrom) {
      const from = await Message.findOne({ _id: unreadFrom, channelId }).select('createdAt').lean();
      if (!from) {
        res.status(404).json({ error: 'Message not found' });
        return;
      }
      lastReadAt = new Date(new Date(from.createdAt).getTime() - 1);
    }
    const before = await ReadState.findOneAndUpdate(
      { userId, channelId },
      { lastReadAt },
      { upsert: true, returnDocument: 'before' }
    );
    // How many were unread a moment ago, for the "New messages" line. Counted here rather than from
    // the unread-counts call, which can land after this one on a fresh load. A first visit has none.
    const unread = before
      ? await Message.countDocuments({ channelId, deleted: false, createdAt: { $gt: before.lastReadAt } }).limit(1000)
      : 0;
    // Reading the channel settles its mentions too, so the inbox matches what you've seen.
    await Notification.updateMany({ userId, channelId, read: false }, { $set: { read: true } });

    res.json({ lastReadAt, unread });
  } catch (error) {
    console.error('Mark channel read error:', error);
    res.status(500).json({ error: 'Failed to mark channel read' });
  }
}

export async function getUnreadCounts(req: Request, res: Response): Promise<void> {
  const { serverId } = req.params;
  const userId = req.user!.userId;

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

    const access = await getMemberAccess(server, userId);
    const channelDocs = await Channel.find({ _id: { $in: server.channels } })
      .select('permissionOverrides')
      .lean();
    const channelIds = channelDocs
      .filter((c) => canViewChannel(access, c as unknown as IChannel))
      .map((c) => String(c._id));
    // One indexed count per channel, stopping at the cap: a big or never-opened channel costs
    // the same as a small one (the badge shows 99+ past that anyway).
    const states = await ReadState.find({ userId, channelId: { $in: channelIds } })
      .select('channelId lastReadAt')
      .lean();
    const lastRead = new Map(states.map((r) => [String(r.channelId), r.lastReadAt]));
    const counts = await Promise.all(
      channelIds.map((id) => {
        // never opened: what was said before you joined is history, not unread
        const since = lastRead.get(id) ?? member.joinedAt;
        return Message.countDocuments({ channelId: id, deleted: false, createdAt: { $gt: since } })
          .limit(LIMITS.UNREAD_COUNT_CAP)
          .then((n) => [id, n] as const);
      })
    );
    const unreadCounts: Record<string, number> = {};
    for (const [id, n] of counts) if (n > 0) unreadCounts[id] = n;

    res.json({ unreadCounts });
  } catch (error) {
    console.error('Get unread counts error:', error);
    res.status(500).json({ error: 'Failed to get unread counts' });
  }
}

/** POST /servers/:serverId/read-all — every channel you can see is read; its mentions too. */
export async function markServerRead(req: Request, res: Response): Promise<void> {
  const { serverId } = req.params;
  const userId = req.user!.userId;
  try {
    const server = await Server.findById(serverId);
    if (!server || !server.members.some((m) => m.userId.toString() === userId)) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }
    const access = await getMemberAccess(server, userId);
    const channels = await Channel.find({ _id: { $in: server.channels }, type: 'text' })
      .select('permissionOverrides')
      .lean();
    const ids = channels.filter((c) => canViewChannel(access, c as unknown as IChannel)).map((c) => c._id);
    const now = new Date();
    if (ids.length)
      await ReadState.bulkWrite(
        ids.map((channelId) => ({
          updateOne: { filter: { userId, channelId }, update: { $set: { lastReadAt: now } }, upsert: true },
        }))
      );
    await Notification.updateMany({ userId, serverId, read: false }, { $set: { read: true } });
    res.json({ channels: ids.length });
  } catch (error) {
    console.error('Mark server read error:', error);
    res.status(500).json({ error: 'Failed to mark the server read' });
  }
}
