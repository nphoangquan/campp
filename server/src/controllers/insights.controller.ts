import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { Server } from '../models/Server';
import { Message } from '../models/Message';
import { Channel } from '../models/Channel';
import { getMemberAccess } from '../utils/memberPermissions';
import { Permissions } from '../utils/permissions';
import { validTimeZone } from '../utils/notifyPrefs';

const RANGES = [7, 30, 90];

/** YYYY-MM-DD of a date in a time zone */
const dayKey = (d: Date, timeZone: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);

/**
 * GET /servers/:serverId/insights?days=30&tz=Asia/Ho_Chi_Minh — for people who manage the server.
 * Daily joins and total members, messages and active members per day, the busiest channels and
 * hours (all in the viewer's time zone). Computed from what's stored: no tracking added.
 */
export async function getInsights(req: Request, res: Response): Promise<void> {
  const days = RANGES.includes(Number(req.query.days)) ? Number(req.query.days) : 30;
  const tz = validTimeZone(req.query.tz) ? (req.query.tz as string) : 'UTC';
  try {
    const server = await Server.findById(req.params.serverId).select('ownerId members name');
    if (!server) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }
    const access = await getMemberAccess(server, req.user!.userId);
    if (!access.can(Permissions.MANAGE_SERVER)) {
      res.status(403).json({ error: 'You need Manage Server to see insights' });
      return;
    }

    // the window: `days` whole days ending today, in the viewer's zone
    const today = dayKey(new Date(), tz);
    const keys: string[] = [];
    for (let i = days - 1; i >= 0; i--) keys.push(dayKey(new Date(Date.now() - i * 86_400_000), tz));
    const since = new Date(Date.now() - (days + 1) * 86_400_000);

    // members: joins per day, and how many were in the server at the end of each day
    const joinDays = server.members.map((m) => dayKey(new Date(m.joinedAt), tz));
    const joinsBy = new Map<string, number>();
    for (const k of joinDays) joinsBy.set(k, (joinsBy.get(k) ?? 0) + 1);
    const members = keys.map((k) => ({
      day: k,
      joins: joinsBy.get(k) ?? 0,
      total: joinDays.filter((j) => j <= k).length,
    }));

    const match: Record<string, unknown> = {
      serverId: server._id,
      createdAt: { $gte: since },
      deleted: { $ne: true },
      type: { $ne: 'system' },
    };
    const [perDay, perChannel, perHour] = await Promise.all([
      Message.aggregate<{ _id: string; messages: number; authors: unknown[] }>([
        { $match: match },
        {
          $group: {
            _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: tz } },
            messages: { $sum: 1 },
            authors: { $addToSet: '$authorId' },
          },
        },
      ]),
      Message.aggregate<{ _id: mongoose.Types.ObjectId; messages: number }>([
        { $match: match },
        { $group: { _id: '$channelId', messages: { $sum: 1 } } },
        { $sort: { messages: -1 } },
        { $limit: 8 },
      ]),
      Message.aggregate<{ _id: { dow: number; hour: number }; messages: number }>([
        { $match: match },
        {
          $group: {
            _id: {
              dow: { $dayOfWeek: { date: '$createdAt', timezone: tz } },
              hour: { $hour: { date: '$createdAt', timezone: tz } },
            },
            messages: { $sum: 1 },
          },
        },
      ]),
    ]);

    const dayOf = new Map(perDay.map((d) => [d._id, d]));
    const activity = keys.map((k) => ({
      day: k,
      messages: dayOf.get(k)?.messages ?? 0,
      activeMembers: dayOf.get(k)?.authors.length ?? 0,
    }));

    const channels = await Channel.find({ _id: { $in: perChannel.map((c) => c._id) } })
      .select('name parentId')
      .lean();
    const nameOf = new Map(channels.map((c) => [String(c._id), c]));
    const topChannels = perChannel
      .map((c) => {
        const ch = nameOf.get(String(c._id));
        return ch ? { channelId: String(c._id), name: ch.name, isThread: !!ch.parentId, messages: c.messages } : null;
      })
      .filter(Boolean)
      .slice(0, 6);

    // 7×24 grid, Monday first (Mongo's dayOfWeek is Sunday = 1)
    const hours = Array.from({ length: 7 }, () => Array(24).fill(0) as number[]);
    for (const h of perHour) hours[(h._id.dow + 5) % 7][h._id.hour] += h.messages;

    const inWindow = activity.reduce((a, d) => a + d.messages, 0);
    const uniqueAuthors = await Message.distinct('authorId', match as never);
    res.json({
      days,
      timeZone: tz,
      today,
      summary: {
        members: server.members.length,
        joined: members.reduce((a, d) => a + d.joins, 0),
        messages: inWindow,
        activeMembers: uniqueAuthors.length,
      },
      members,
      activity,
      topChannels,
      hours,
    });
  } catch (error) {
    console.error('Insights error:', error);
    res.status(500).json({ error: 'Failed to load insights' });
  }
}
