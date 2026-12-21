import { Request, Response } from 'express';
import { User } from '../models/User';
import { Server } from '../models/Server';
import { Message } from '../models/Message';
import { DirectMessage } from '../models/DirectMessage';
import { Channel } from '../models/Channel';
import { Notification } from '../models/Notification';
import { PlusOrder } from '../models/PlusOrder';

/** One export per person every 10 minutes (it reads everything they ever wrote). */
const lastExport = new Map<string, number>();
const COOLDOWN_MS = 10 * 60_000;

/**
 * GET /users/me/export — everything Camp keeps about you, as one JSON file: your profile and
 * settings, servers, friends and blocks, every message and DM you wrote (with where), and your
 * inbox. Messages are streamed from the database, so a big history doesn't load into memory.
 * Never includes your password hash, two-factor secrets or other people's private data.
 */
export async function exportMyData(req: Request, res: Response): Promise<void> {
  const userId = req.user!.userId;
  const last = lastExport.get(userId) ?? 0;
  if (Date.now() - last < COOLDOWN_MS) {
    const wait = Math.ceil((COOLDOWN_MS - (Date.now() - last)) / 60_000);
    res.status(429).json({ error: `You just downloaded your data. You can do it again in ${wait} min.` });
    return;
  }
  try {
    const me = await User.findById(userId)
      .select(
        '-passwordHash -twoFactorSecret -twoFactorPendingSecret -twoFactorBackupCodes -twoFactorLastStep -tokenVersion'
      )
      .populate('friends', 'username displayName')
      .populate('blockedUsers', 'username displayName')
      .lean();
    if (!me) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    lastExport.set(userId, Date.now());

    const servers = await Server.find({ 'members.userId': userId }).select('name ownerId members createdAt').lean();
    const serverInfo = servers.map((s) => {
      const m = s.members.find((x) => String(x.userId) === userId);
      return {
        id: String(s._id),
        name: s.name,
        owner: String(s.ownerId) === userId,
        role: m?.role,
        nickname: m?.nickname || undefined,
        joinedAt: m?.joinedAt,
      };
    });
    const channels = await Channel.find({ serverId: { $in: servers.map((s) => s._id) } })
      .select('name serverId')
      .lean();
    const channelName = new Map(channels.map((c) => [String(c._id), c.name]));
    const serverName = new Map(servers.map((s) => [String(s._id), s.name]));

    const day = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="camp-data-${me.username}-${day}.json"`);
    res.setHeader('Cache-Control', 'no-store');

    const write = (s: string) => res.write(s);
    const { friends, blockedUsers, ...profile } = me as unknown as Record<string, unknown> & {
      friends: { username: string; displayName: string }[];
      blockedUsers: { username: string; displayName: string }[];
    };
    write('{\n');
    write(`"exportedAt": ${JSON.stringify(new Date().toISOString())},\n`);
    write(
      `"about": ${JSON.stringify('Everything Camp stores about your account. Messages are yours only; other people’s messages are not included.')},\n`
    );
    write(`"profile": ${JSON.stringify(profile)},\n`);
    write(
      `"friends": ${JSON.stringify((friends ?? []).map((f) => ({ username: f.username, displayName: f.displayName })))},\n`
    );
    write(
      `"blocked": ${JSON.stringify((blockedUsers ?? []).map((f) => ({ username: f.username, displayName: f.displayName })))},\n`
    );
    write(`"servers": ${JSON.stringify(serverInfo)},\n`);

    const purchases = await PlusOrder.find({ userId })
      .select('-_id code plan days provider amount currency status createdAt paidAt')
      .sort({ createdAt: 1 })
      .lean();
    write(`"purchases": ${JSON.stringify(purchases)},\n`);

    write('"messages": [');
    let first = true;
    for await (const m of Message.find({ authorId: userId, deleted: { $ne: true } })
      .select('content channelId serverId createdAt editedAt attachments type')
      .sort({ _id: 1 })
      .lean()
      .cursor()) {
      write(
        (first ? '\n' : ',\n') +
          JSON.stringify({
            at: m.createdAt,
            server: serverName.get(String(m.serverId)) ?? '(a server you left)',
            channel: channelName.get(String(m.channelId)) ?? '(a channel you no longer see)',
            content: m.content,
            attachments: (m.attachments ?? []).map((a) => a.url),
            edited: m.editedAt ?? undefined,
          })
      );
      first = false;
    }
    write('\n],\n');

    write('"directMessages": [');
    first = true;
    for await (const d of DirectMessage.find({ authorId: userId })
      .select('content conversationId createdAt attachments')
      .sort({ _id: 1 })
      .lean()
      .cursor()) {
      write(
        (first ? '\n' : ',\n') +
          JSON.stringify({
            at: d.createdAt,
            conversation: String(d.conversationId),
            content: d.content,
            attachments: (d.attachments ?? []).map((a: { url: string }) => a.url),
          })
      );
      first = false;
    }
    write('\n],\n');

    const inbox = await Notification.find({ userId })
      .sort({ createdAt: -1 })
      .limit(1000)
      .select('type read createdAt')
      .lean();
    write(`"inbox": ${JSON.stringify(inbox.map((n) => ({ type: n.type, read: n.read, at: n.createdAt })))}\n`);
    write('}\n');
    res.end();
  } catch (error) {
    console.error('Export error:', error);
    if (!res.headersSent) res.status(500).json({ error: 'Failed to prepare your data' });
    else res.end();
  }
}
