import mongoose from 'mongoose';
import { Notification } from '../models/Notification';
import { User } from '../models/User';
import { Server as ServerModel } from '../models/Server';
import { Channel } from '../models/Channel';
import { usersWhoCanView } from '../utils/memberPermissions';
import { Role } from '../models/Role';
import { parseMentions } from '../utils/mentionParser';
import { previewText, sendPush } from './push';
import { getMemberChannelPermissions, hasChannelPermission } from '../utils/channelPermission';
import { Permissions } from '../utils/permissions';
import type { IChannel } from '../models/Channel';
import { getIO } from '../socket';
import { inQuietHours, levelFor, matchKeyword, suppressesEveryone } from '../utils/notifyPrefs';

export interface ResolvedMentions {
  mentionIds: mongoose.Types.ObjectId[];
  everyoneIds: mongoose.Types.ObjectId[];
  hereIds: mongoose.Types.ObjectId[];
}

export async function resolveMentions(
  content: string,
  serverId: mongoose.Types.ObjectId,
  authorId: string
): Promise<ResolvedMentions> {
  const { usernames, roleNames, hasEveryone, hasHere } = parseMentions(content);
  const mentionIds: mongoose.Types.ObjectId[] = [];
  const everyoneIds: mongoose.Types.ObjectId[] = [];
  const hereIds: mongoose.Types.ObjectId[] = [];
  const mentionSet = new Set<string>();

  for (const username of usernames) {
    const user = await User.findOne({
      username: { $regex: new RegExp(`^${username.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') },
    });
    if (user && user._id.toString() !== authorId && !mentionSet.has(user._id.toString())) {
      mentionIds.push(user._id);
      mentionSet.add(user._id.toString());
    }
  }

  const server = await ServerModel.findById(serverId);
  if (server) {
    for (const roleName of roleNames) {
      const role = await Role.findOne({
        serverId,
        name: { $regex: new RegExp(`^${roleName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') },
      });
      if (role && !role.isSystemRole) {
        for (const m of server.members) {
          const uid = m.userId.toString();
          const hasRole = m.customRoleIds.some((id: mongoose.Types.ObjectId) => id.toString() === role._id.toString());
          if (hasRole && uid !== authorId && !mentionSet.has(uid)) {
            mentionIds.push(m.userId);
            mentionSet.add(uid);
          }
        }
      }
    }

    if (hasEveryone) {
      for (const m of server.members) {
        const uid = m.userId.toString();
        if (uid !== authorId && !mentionSet.has(uid)) {
          everyoneIds.push(m.userId);
          mentionSet.add(uid);
        }
      }
    }

    if (hasHere) {
      const memberIds = server.members.map((m) => m.userId);
      const onlineUsers = await User.find({
        _id: { $in: memberIds },
        status: { $in: ['online', 'idle', 'dnd'] },
      });
      for (const u of onlineUsers) {
        const uid = u._id.toString();
        if (uid !== authorId && !mentionSet.has(uid) && !everyoneIds.some((id) => id.toString() === uid)) {
          hereIds.push(u._id);
          mentionSet.add(uid);
        }
      }
    }
  }

  return { mentionIds, everyoneIds, hereIds };
}

export async function createMentionNotifications(
  messageId: mongoose.Types.ObjectId,
  channelId: mongoose.Types.ObjectId,
  serverId: mongoose.Types.ObjectId,
  authorId: string,
  content: string
): Promise<void> {
  const resolved = await resolveMentions(content, serverId, authorId);
  const authorObjId = new mongoose.Types.ObjectId(authorId);

  const [mServer, mChannel] = await Promise.all([
    ServerModel.findById(serverId),
    Channel.findById(channelId).select('permissionOverrides name serverId'),
  ]);
  const all = [...resolved.mentionIds, ...resolved.everyoneIds, ...resolved.hereIds].map(String);
  const viewers = mServer && mChannel ? await usersWhoCanView(mServer, mChannel, [...new Set(all)]) : new Set<string>();
  const canSee = (id: mongoose.Types.ObjectId) => viewers.has(String(id));
  // @everyone / @here only notify when the author may use them here (else they're just text)
  const mayPingAll =
    mServer && mChannel
      ? hasChannelPermission(
          await getMemberChannelPermissions(authorId, mChannel as unknown as IChannel, mServer),
          Permissions.MENTION_EVERYONE
        )
      : false;
  const mentionIds = resolved.mentionIds.filter(canSee);
  const everyoneIds = mayPingAll ? resolved.everyoneIds.filter(canSee) : [];
  const hereIds = mayPingAll ? resolved.hereIds.filter(canSee) : [];

  // Who could hear about this message: anyone mentioned, plus members with keywords or with
  // "all messages" on this server or channel. Each one's own levels decide (utils/notifyPrefs).
  const levelChannelId = String((mChannel as { parentId?: unknown } | null)?.parentId ?? channelId);
  const sid = String(serverId);
  const memberIds = (mServer?.members ?? []).map((m) => m.userId).filter((id) => String(id) !== authorId);
  const candidates = await User.find({
    _id: { $in: memberIds },
    $or: [
      { _id: { $in: [...mentionIds, ...everyoneIds, ...hereIds] } },
      { 'notificationPrefs.keywords.0': { $exists: true } },
      { 'notificationPrefs.servers': { $elemMatch: { serverId, level: 'all' } } },
      { 'notificationPrefs.channels': { $elemMatch: { channelId: levelChannelId, level: 'all' } } },
    ],
  })
    .select('notificationPrefs mutedServers')
    .lean();
  const visible =
    mServer && mChannel
      ? await usersWhoCanView(
          mServer,
          mChannel,
          candidates.map((u) => String(u._id))
        )
      : new Set<string>();

  const direct = new Set(mentionIds.map(String));
  const everyone = new Set(everyoneIds.map(String));
  const here = new Set(hereIds.map(String));
  type Kind = 'mention' | 'everyone' | 'here' | 'keyword' | 'all';
  const recipients: { userId: mongoose.Types.ObjectId; kind: Kind; keyword?: string }[] = [];
  for (const u of candidates) {
    const uid = String(u._id);
    if (!visible.has(uid)) continue;
    const level = levelFor(u, sid, levelChannelId);
    if (level === 'nothing') continue;
    const prefs = u.notificationPrefs;
    let kind: Kind | null = null;
    let keyword: string | undefined;
    if (direct.has(uid)) kind = 'mention';
    else if ((everyone.has(uid) || here.has(uid)) && !suppressesEveryone(prefs, sid))
      kind = everyone.has(uid) ? 'everyone' : 'here';
    else if (prefs?.keywords?.length && (keyword = matchKeyword(content, prefs.keywords) ?? undefined))
      kind = 'keyword';
    else if (level === 'all') kind = 'all';
    if (kind) recipients.push({ userId: u._id as mongoose.Types.ObjectId, kind, keyword });
  }
  if (recipients.length === 0) return;

  // Mentions, @everyone/@here and keywords go to the inbox; "all messages" only pops up
  const inbox = recipients.filter((r) => r.kind !== 'all');
  if (inbox.length) {
    await Notification.insertMany(
      inbox.map(({ userId, kind }) => ({
        userId,
        type: kind,
        messageId,
        channelId,
        serverId,
        authorId: authorObjId,
        read: false,
      }))
    );
  }

  const author = await User.findById(authorId).select('displayName username avatar').lean();
  const who = author?.displayName || author?.username || 'Someone';
  const where = `#${mChannel?.name ?? 'a channel'}${mServer ? ` · ${mServer.name}` : ''}`;
  const url = `/channels/${serverId}/${channelId}?m=${messageId}`;
  const body = previewText(content);
  const titleFor = (r: (typeof recipients)[number]) =>
    r.kind === 'keyword'
      ? `"${r.keyword}" · ${who} in ${where}`
      : r.kind === 'all'
        ? `${who} in ${where}`
        : `${who} mentioned you in ${where}`;

  // Open tabs decide for themselves (quiet hours, focus, sound); devices without one get a push
  const io = getIO();
  for (const r of recipients) {
    io?.to(`user:${String(r.userId)}`).emit('notify', {
      kind: r.kind,
      title: titleFor(r),
      body,
      url,
      serverId: sid,
      channelId: String(channelId),
      messageId: String(messageId),
      keyword: r.keyword,
      // who, where: so the toast can show faces and places, not just text
      author: { id: authorId, name: who, avatar: author?.avatar ?? '' },
      server: mServer ? { id: sid, name: mServer.name, icon: mServer.icon ?? '' } : null,
      channelName: mChannel?.name ?? '',
      inThread: !!(mChannel as { parentId?: unknown } | null)?.parentId,
      quiet: inQuietHours(candidates.find((u) => String(u._id) === String(r.userId))?.notificationPrefs),
    });
  }
  // one push per distinct title (a keyword push names that person's keyword)
  const byTitle = new Map<string, string[]>();
  for (const r of recipients) byTitle.set(titleFor(r), [...(byTitle.get(titleFor(r)) ?? []), String(r.userId)]);
  for (const [title, ids] of byTitle) await sendPush(ids, { title, body, url, tag: `channel:${channelId}` });
}

/** One reaction notice per person, message and emoji a minute (toggling doesn't spam). */
const recentReactions = new Map<string, number>();

/**
 * Someone reacted to a message: tell its author (a live notice only, no inbox entry or push),
 * unless it's their own reaction, the server/channel is set to "nothing" for them, they can't
 * see the channel any more, they blocked the reactor, or it's their quiet hours.
 */
export async function notifyReaction(
  message: { _id: unknown; authorId: unknown; channelId: unknown; serverId?: unknown; content: string },
  reactorId: string,
  emoji: string
): Promise<void> {
  try {
    const authorId = String(message.authorId);
    if (!message.serverId || authorId === reactorId) return;
    const key = `${String(message._id)}:${reactorId}:${emoji}`;
    const now = Date.now();
    if ((recentReactions.get(key) ?? 0) > now - 60_000) return;
    recentReactions.set(key, now);
    if (recentReactions.size > 5000)
      for (const [k, t] of recentReactions) if (t < now - 60_000) recentReactions.delete(k);

    const [server, channel, author, reactor] = await Promise.all([
      ServerModel.findById(message.serverId),
      Channel.findById(message.channelId).select('permissionOverrides name serverId parentId'),
      User.findById(authorId).select('notificationPrefs mutedServers blockedUsers').lean(),
      User.findById(reactorId).select('displayName username avatar').lean(),
    ]);
    if (!server || !channel || !author || !reactor) return;
    if ((author.blockedUsers ?? []).some((b) => String(b) === reactorId)) return;
    const levelChannel = String((channel as { parentId?: unknown }).parentId ?? channel._id);
    if (levelFor(author, String(server._id), levelChannel) === 'nothing') return;
    if (!(await usersWhoCanView(server, channel, [authorId])).has(authorId)) return;

    const who = reactor.displayName || reactor.username;
    const emojiLabel = emoji.replace(/^<a?:(\w+):[0-9a-f]{24}>$/i, ':$1:');
    getIO()
      ?.to(`user:${authorId}`)
      .emit('notify', {
        kind: 'reaction',
        title: `${who} reacted ${emojiLabel} to your message`,
        body: previewText(message.content, 'your attachment'),
        url: `/channels/${String(server._id)}/${String(channel._id)}?m=${String(message._id)}`,
        serverId: String(server._id),
        channelId: String(channel._id),
        messageId: String(message._id),
        emoji,
        author: { id: reactorId, name: who, avatar: reactor.avatar ?? '' },
        server: { id: String(server._id), name: server.name, icon: server.icon ?? '' },
        channelName: channel.name,
        inThread: !!(channel as { parentId?: unknown }).parentId,
        quiet: inQuietHours(author.notificationPrefs),
      });
  } catch (error) {
    console.error('Reaction notice error:', error);
  }
}
