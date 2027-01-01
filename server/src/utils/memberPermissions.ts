import { Role } from '../models/Role';
import type { IServer, MemberRole } from '../models/Server';
import type { IChannel } from '../models/Channel';
import { ALL_PERMISSIONS, Permissions, hasPermission } from './permissions';
import type { Server as SocketServer } from 'socket.io';
import { getIO } from '../socket';
import { onEveryNode } from '../socket/everyNode';

/** Base role order, highest last. The owner sits above all of them. */
export const ROLE_RANK: Record<MemberRole, number> = { member: 1, moderator: 2, admin: 3 };

/** "View channel": without it a channel is hidden and nothing else in it applies. */
export const VIEW_CHANNEL = Permissions.READ_MESSAGES;

type LeanRole = { _id: unknown; type: MemberRole; isSystemRole: boolean; permissions: number };
type Override = { roleId: unknown; member?: boolean; allow: number; deny: number };

export interface MemberAccess {
  userId: string;
  isOwner: boolean;
  isMember: boolean;
  /** Bits from the member's system role, the base Member role and any custom roles. */
  perms: number;
  rank: number;
  /** Role ids this member holds (system role, Member role, custom roles). */
  roleIds: string[];
  /** The server's Member role, which plays Discord's @everyone in channel overrides. */
  everyoneRoleId: string | null;
  /** Set while a moderator has muted (timed out) this member */
  mutedUntil?: Date | null;
  /** The server asks new members to agree to its rules and this one hasn't yet */
  pendingRules?: boolean;
  /** Not yet past the server's verification bar (email / account age / time in server) */
  pendingVerification?: VerificationBlock | null;
  can: (perm: number) => boolean;
}

/** What a mute takes away, in every channel: talking, reacting and speaking in voice. */
export const MUTED_DENY = Permissions.SEND_MESSAGES | Permissions.ADD_REACTIONS | Permissions.SPEAK_VOICE;
export const isMuted = (access: Pick<MemberAccess, 'mutedUntil'>) =>
  !!access.mutedUntil && access.mutedUntil.getTime() > Date.now();

const loadRoles = (serverId: unknown) =>
  Role.find({ serverId: String(serverId) })
    .select('type isSystemRole permissions')
    .lean() as unknown as Promise<LeanRole[]>;

function accessFrom(server: IServer, roles: LeanRole[], userId: string): MemberAccess {
  const everyone = roles.find((r) => r.isSystemRole && r.type === 'member');
  const everyoneRoleId = everyone ? String(everyone._id) : null;
  const isOwner = server.ownerId.toString() === userId;
  const member = server.members.find((m) => m.userId.toString() === userId);
  if (isOwner) {
    return {
      userId,
      isOwner,
      isMember: true,
      perms: ALL_PERMISSIONS,
      rank: Infinity,
      roleIds: roles.map((r) => String(r._id)),
      everyoneRoleId,
      mutedUntil: null,
      can: () => true,
    };
  }
  if (!member) {
    return {
      userId,
      isOwner,
      isMember: false,
      perms: 0,
      rank: 0,
      roleIds: [],
      everyoneRoleId,
      mutedUntil: null,
      can: () => false,
    };
  }
  const custom = (member.customRoleIds ?? []).map(String);
  const held = roles.filter((r) =>
    r.isSystemRole ? r.type === member.role || r.type === 'member' : custom.includes(String(r._id))
  );
  const perms = held.reduce((acc, r) => acc | (r.permissions ?? 0), 0);
  return {
    userId,
    isOwner,
    isMember: true,
    perms,
    rank: ROLE_RANK[member.role] ?? 1,
    roleIds: held.map((r) => String(r._id)),
    everyoneRoleId,
    mutedUntil: member.mutedUntil ? new Date(member.mutedUntil) : null,
    pendingRules: !!(server.onboarding?.enabled && server.onboarding.requireAgreement && !member.rulesAcceptedAt),
    can: (perm: number) => hasPermission(perms, perm),
  };
}

/**
 * What someone may do in a server, computed the same way as the client's usePermissions():
 * the owner holds everything; otherwise OR together the server's Role documents they hold.
 * Administrator implies every permission.
 */
export async function getMemberAccess(server: IServer, userId: string): Promise<MemberAccess> {
  const access = accessFrom(server, await loadRoles(server._id), userId);
  const member = server.members.find((m) => m.userId.toString() === userId);
  if (member && !access.isOwner && needsVerificationCheck(server, member)) {
    const { User } = await import('../models/User');
    const user = await User.findById(userId).select('emailVerified createdAt').lean();
    if (user) access.pendingVerification = verificationBlock(server, member, user);
  }
  return access;
}

export interface VerificationBlock {
  reason: 'email' | 'account' | 'member';
  /** When the wait is over (account / member age) */
  until?: Date;
}

/** Only plain members are held back; anyone given a staff or custom role is trusted. */
function needsVerificationCheck(server: IServer, member: IServer['members'][number]): boolean {
  const s = server.safety;
  if (!s || (!s.requireVerifiedEmail && !s.minAccountAgeMinutes && !s.minMemberAgeMinutes)) return false;
  return member.role === 'member' && !(member.customRoleIds?.length ?? 0);
}

/** What still stands between this member and talking, if anything (first unmet rule). */
export function verificationBlock(
  server: Pick<IServer, 'safety'>,
  member: { joinedAt: Date },
  user: { emailVerified?: boolean; createdAt?: Date },
  now = Date.now()
): VerificationBlock | null {
  const s = server.safety;
  if (!s) return null;
  if (s.requireVerifiedEmail && !user.emailVerified) return { reason: 'email' };
  if (s.minAccountAgeMinutes && user.createdAt) {
    const until = new Date(new Date(user.createdAt).getTime() + s.minAccountAgeMinutes * 60_000);
    if (until.getTime() > now) return { reason: 'account', until };
  }
  if (s.minMemberAgeMinutes && member.joinedAt) {
    const until = new Date(new Date(member.joinedAt).getTime() + s.minMemberAgeMinutes * 60_000);
    if (until.getTime() > now) return { reason: 'member', until };
  }
  return null;
}

/**
 * Permissions in one channel, in Discord's order: server bits, then the @everyone (Member role)
 * override, then the overrides of the person's other roles together (allow beats deny between
 * roles). Owner and Administrator skip overrides. No View channel means no access at all.
 */
export function channelPermsFor(access: MemberAccess, channel: Pick<IChannel, 'permissionOverrides'>): number {
  if (!access.isMember) return 0;
  if (access.isOwner || access.perms & Permissions.ADMINISTRATOR) return ALL_PERMISSIONS;
  let perms = access.perms;
  const overrides = (channel.permissionOverrides ?? []) as Override[];
  const everyone = overrides.find((o) => !o.member && String(o.roleId) === access.everyoneRoleId);
  if (everyone) perms = (perms & ~everyone.deny) | everyone.allow;
  let allow = 0;
  let deny = 0;
  for (const o of overrides) {
    const id = String(o.roleId);
    if (o.member || id === access.everyoneRoleId || !access.roleIds.includes(id)) continue;
    allow |= o.allow;
    deny |= o.deny;
  }
  perms = (perms & ~deny) | allow;
  const own = overrides.find((o) => o.member && String(o.roleId) === access.userId);
  if (own) perms = (perms & ~own.deny) | own.allow;
  // muted, or hasn't agreed to the rules yet: can read, can't talk
  if (isMuted(access) || access.pendingRules || access.pendingVerification) perms &= ~MUTED_DENY;
  return perms & VIEW_CHANNEL ? perms : 0;
}

export const canViewChannel = (access: MemberAccess, channel: Pick<IChannel, 'permissionOverrides'>) =>
  (channelPermsFor(access, channel) & VIEW_CHANNEL) !== 0;

/** Of these user ids, the ones who can see the channel (for mention notifications). */
export async function usersWhoCanView(
  server: IServer,
  channel: Pick<IChannel, 'permissionOverrides'>,
  userIds: string[]
): Promise<Set<string>> {
  const roles = await loadRoles(server._id);
  return new Set(userIds.filter((id) => canViewChannel(accessFrom(server, roles, id), channel)));
}

/** Rank of a member in this server (owner highest); 0 if they aren't a member. */
export function rankOf(server: IServer, userId: string): number {
  if (server.ownerId.toString() === userId) return Infinity;
  const m = server.members.find((x) => x.userId.toString() === userId);
  return m ? (ROLE_RANK[m.role] ?? 1) : 0;
}

/** Moderators act only on people ranked below them; the owner can act on anyone but themselves. */
export function outranks(access: MemberAccess, server: IServer, targetId: string): boolean {
  return access.rank > rankOf(server, targetId);
}

export { Permissions };

/**
 * Tell everyone in a server that roles or channel overrides changed, so clients reload their
 * roles, membership and channel list (and step out of a channel they can no longer see).
 * Also drops live-message subscriptions for anyone who just lost View channel somewhere.
 */
export function notifyPermissionsChanged(serverId: unknown, channelId?: string): void {
  const io = getIO();
  if (!io) return;
  io.to(`server:${String(serverId)}`).emit('permissionsChanged', { serverId: String(serverId), channelId });
  void import('../socket/handlers/voice.handler')
    .then(({ refreshVoiceSpeak }) => refreshVoiceSpeak(io, String(serverId)))
    .catch((err) => console.error('Voice speak refresh error:', err));
  leaveHiddenChannels(String(serverId), channelId ?? '');
}

const leaveHiddenChannels = onEveryNode('leaveHiddenChannels', checkRooms);

/** Takes people connected to this server out of the live rooms of a server or channels they can't see any more. */
export async function checkRooms(io: SocketServer, serverId: string, channelId: string): Promise<void> {
  const { Server } = await import('../models/Server');
  const { Channel } = await import('../models/Channel');
  const server = await Server.findById(serverId);
  const members = new Set(server?.members.map((m) => String(m.userId)));
  for (const id of [...(io.sockets.adapter.rooms.get(`server:${serverId}`) ?? [])]) {
    const sock = io.sockets.sockets.get(id);
    if (!sock || members.has(String(sock.data.userId))) continue;
    sock.leave(`server:${serverId}`);
    sock.emit('removedFromServer', { serverId, reason: server ? 'left' : 'deleted' });
  }
  if (!server) return;
  const channels = await Channel.find(channelId ? { _id: channelId } : { serverId }).select('permissionOverrides');
  const roles = await loadRoles(server._id);
  for (const ch of channels) {
    const room = `channel:${String(ch._id)}`;
    for (const id of [...(io.sockets.adapter.rooms.get(room) ?? [])]) {
      const sock = io.sockets.sockets.get(id);
      if (sock && !canViewChannel(accessFrom(server, roles, String(sock.data.userId)), ch)) sock.leave(room);
    }
  }
}

/**
 * Ends these memberships. Raises the version, because others may be about to save a change to
 * "member number 5": without it that change would land on whoever has moved into that place.
 */
export async function takeOutMembers(serverId: unknown, userIds: string[]): Promise<void> {
  const { Server } = await import('../models/Server');
  const { User } = await import('../models/User');
  await Server.updateOne(
    { _id: String(serverId) },
    { $pull: { members: { userId: { $in: userIds } } }, $inc: { __v: 1 } }
  );
  await User.updateMany({ _id: { $in: userIds } }, { $pull: { servers: serverId } });
}

export type RemovalReason = 'left' | 'kicked' | 'banned' | 'deleted';

/**
 * Someone is no longer in a server: take their open sockets out of the server's room and every
 * channel room in it (so no more live messages or events reach them), then tell them why so the
 * client can drop the server. Fire-and-forget.
 */
export function removeFromServerRooms(
  serverId: unknown,
  userIds: unknown[],
  reason: RemovalReason,
  serverName = ''
): void {
  if (reason !== 'deleted' && userIds.length) {
    void import('./cleanup').then(({ purgeMembership }) => purgeMembership(String(serverId), userIds.map(String)));
  }
  const io = getIO();
  if (!io || userIds.length === 0) return;
  const sid = String(serverId);
  const gone = new Set(userIds.map(String));
  void import('../socket/handlers/voice.handler')
    .then(({ dropFromVoice }) => dropFromVoice(io, 'removed', (e) => e.serverId === sid && gone.has(e.userId)))
    .catch((err) => console.error('Voice removal error:', err));
  void (async () => {
    const { Channel } = await import('../models/Channel');
    const channelRooms = (await Channel.find({ serverId: sid }).select('_id').lean()).map(
      (c) => `channel:${String(c._id)}`
    );
    for (const uid of userIds.map(String)) {
      io.in(`user:${uid}`).socketsLeave([`server:${sid}`, ...channelRooms]);
      io.to(`user:${uid}`).emit('removedFromServer', { serverId: sid, reason, serverName });
    }
  })().catch((err) => console.error('Room cleanup error:', err));
}
