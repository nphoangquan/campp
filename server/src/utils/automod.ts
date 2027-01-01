import type { IServer, IAutomod } from '../models/Server';
import type { IChannel } from '../models/Channel';
import { AuditLog } from '../models/AuditLog';
import { Server as ServerModel } from '../models/Server';
import { User } from '../models/User';
import { getMemberAccess, notifyPermissionsChanged } from './memberPermissions';
import { Permissions } from './permissions';
import { parseMentions } from './mentionParser';
import { matchKeyword } from './notifyPrefs';
import { getIO } from '../socket';

export type AutomodRule = 'word' | 'link' | 'invite' | 'mentions';
export interface AutomodVerdict {
  rule: AutomodRule;
  /** What the author is told (never the exact word, so filters aren't easy to probe) */
  reason: string;
}

const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>()]+/gi;

function hostOf(raw: string): string | null {
  try {
    return new URL(raw.startsWith('http') ? raw : `https://${raw}`).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** Which rule (if any) this text breaks. Pure: no database, easy to test. */
export function automodVerdict(automod: Partial<IAutomod> | undefined, content: string): AutomodVerdict | null {
  if (!automod?.enabled || !content) return null;
  if (automod.blockedWords?.length && matchKeyword(content, automod.blockedWords)) {
    return { rule: 'word', reason: 'it uses a word this server has blocked' };
  }
  const urls = content.match(URL_RE) ?? [];
  if (automod.blockInvites && urls.some((u) => /\/invite\/[A-Za-z0-9-]+/i.test(u))) {
    return { rule: 'invite', reason: 'invite links to other servers are not allowed here' };
  }
  if (automod.blockLinks && urls.length) {
    const allowed = (automod.allowedDomains ?? []).map((d) => d.toLowerCase().replace(/^\*?\.?/, ''));
    const bad = urls.some((u) => {
      const host = hostOf(u);
      return !host || !allowed.some((d) => host === d || host.endsWith(`.${d}`));
    });
    if (bad) return { rule: 'link', reason: 'links are not allowed here' };
  }
  if (automod.mentionLimit && automod.mentionLimit > 0) {
    const m = parseMentions(content);
    const count =
      new Set(m.usernames.map((u) => u.toLowerCase())).size +
      m.roleNames.length +
      (m.hasEveryone ? 1 : 0) +
      (m.hasHere ? 1 : 0);
    if (count > automod.mentionLimit) {
      return { rule: 'mentions', reason: `it mentions more than ${automod.mentionLimit} people at once` };
    }
  }
  return null;
}

const RULE_LABEL: Record<AutomodRule, string> = {
  word: 'Blocked word',
  link: 'Link',
  invite: 'Invite link',
  mentions: 'Mention spam',
};

/**
 * Check a message before it's saved. Moderators and exempt roles pass. When a rule is broken
 * the configured action runs (log + alert moderators, or also mute the author) and the
 * author gets an explanation; returns that text, or null when the message may go out.
 */
export async function enforceAutomod(
  server: IServer,
  channel: Pick<IChannel, '_id' | 'name'>,
  userId: string,
  content: string
): Promise<string | null> {
  const automod = (await ServerModel.findById(server._id).select('automod').lean())?.automod;
  if (!automod?.enabled) return null;
  const verdict = automodVerdict(automod, content);
  if (!verdict) return null;

  const access = await getMemberAccess(server, userId);
  if (access.isOwner || access.can(Permissions.MANAGE_MESSAGES)) return null;
  const exempt = (automod.exemptRoleIds ?? []).map(String);
  if (exempt.some((id) => access.roleIds.includes(id))) return null;

  let muted = false;
  if (automod.action === 'block_alert' || automod.action === 'block_timeout') {
    if (automod.action === 'block_timeout') {
      const minutes = Math.min(Math.max(automod.timeoutMinutes || 10, 1), 7 * 24 * 60);
      const member = server.members.find((m) => String(m.userId) === userId);
      if (member) {
        await ServerModel.updateOne(
          { _id: server._id, 'members.userId': userId },
          { $set: { 'members.$.mutedUntil': new Date(Date.now() + minutes * 60_000) } }
        );
        muted = true;
        notifyPermissionsChanged(server._id);
      }
    }
    await AuditLog.create({
      serverId: server._id,
      action: 'AUTOMOD_BLOCK',
      moderatorId: userId,
      targetId: userId,
      reason: RULE_LABEL[verdict.rule],
      metadata: {
        channelId: String(channel._id),
        channelName: channel.name,
        rule: verdict.rule,
        excerpt: content.slice(0, 200),
        mutedMinutes: muted ? automod.timeoutMinutes : 0,
      },
    });
    const io = getIO();
    if (io) {
      const author = await User.findById(userId).select('displayName username').lean();
      const { moderatorsOf } = await import('../controllers/report.controller');
      const payload = {
        serverId: String(server._id),
        serverName: server.name,
        channelName: channel.name,
        authorName: author?.displayName || author?.username || 'Someone',
        rule: RULE_LABEL[verdict.rule],
        muted,
      };
      for (const id of await moderatorsOf(server, channel as IChannel))
        io.to(`user:${id}`).emit('automodAlert', payload);
    }
  }
  return `AutoMod blocked this message: ${verdict.reason}.${muted ? ` You're muted for ${automod.timeoutMinutes} minutes.` : ''}`;
}
