import { useEffect, useState } from 'react';
import { useViewAsStore } from '../stores/useViewAsStore';
import { roleApi } from '../services/api/moderation.api';
import { useServerStore } from '../stores/useServerStore';
import { useAuthStore } from '../stores/useAuthStore';
import { Permissions, type Channel, type Role } from '../types';

const MUTED_DENY = Permissions.SEND_MESSAGES | Permissions.ADD_REACTIONS | Permissions.SPEAK_VOICE;

const roleCache = new Map<string, Promise<Role[]>>();

/** Roles of a server, fetched once per session (a failed fetch is retried next time). */
export function rolesFor(serverId: string): Promise<Role[]> {
  if (!roleCache.has(serverId)) {
    roleCache.set(
      serverId,
      roleApi
        .getRoles(serverId)
        .then((r) => r.roles)
        .catch(() => {
          roleCache.delete(serverId);
          return [];
        })
    );
  }
  return roleCache.get(serverId)!;
}

/** Drop a server's cached roles after they change (e.g. in Server Settings). */
export function invalidateRoles(serverId: string) {
  roleCache.delete(serverId);
}

/**
 * The signed-in person's permission bits in the open server: owner and Administrator hold
 * everything; otherwise the bits of their system role plus any custom roles.
 */
export function usePermissions() {
  const currentServer = useServerStore((s) => s.currentServer);
  const me = useAuthStore((s) => s.user);
  const [state, setState] = useState<{ bits: number; held: string[]; everyone: string | null; ready: boolean }>({
    bits: 0,
    held: [],
    everyone: null,
    ready: false,
  });
  const { bits } = state;

  // "Preview as role" (Roles settings): answer as that role would, not as me
  const viewAs = useViewAsStore((s) => s.active);
  const previewing = viewAs && currentServer && viewAs.serverId === currentServer._id ? viewAs : null;
  const isOwner = !previewing && !!currentServer && !!me && currentServer.ownerId === me._id;
  const membership = currentServer?.members.find((m) => m.userId === me?._id);

  // A mute (timeout) takes away talking, reacting and voice until it runs out; re-render then.
  const muteEnds = membership?.mutedUntil ? new Date(membership.mutedUntil).getTime() : 0;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (muteEnds <= Date.now()) return;
    const t = setTimeout(() => setNow(Date.now()), Math.min(muteEnds - Date.now() + 250, 2 ** 31 - 1));
    return () => clearTimeout(t);
  }, [muteEnds]);
  const mutedUntil = !isOwner && muteEnds > Math.max(now, Date.now()) ? new Date(muteEnds) : null;
  // the server asks newcomers to agree to its rules first, and I haven't yet
  const ob = currentServer?.onboarding;
  const pendingRules = !isOwner && !!membership && !!ob?.enabled && ob.requireAgreement && !membership.rulesAcceptedAt;

  // The server's verification bar (plain members only, same rule as the server): a verified
  // email, an account old enough, time in the server. Re-render when a wait runs out.
  const safety = currentServer?.safety;
  const plain = !!membership && membership.role === 'member' && !(membership.customRoleIds?.length ?? 0);
  let pendingVerification: { reason: 'email' | 'account' | 'member'; until?: Date } | null = null;
  if (!isOwner && plain && safety && me) {
    const t = Math.max(now, Date.now());
    const accountUntil = me.createdAt ? new Date(me.createdAt).getTime() + safety.minAccountAgeMinutes * 60_000 : 0;
    const memberUntil = new Date(membership!.joinedAt).getTime() + safety.minMemberAgeMinutes * 60_000;
    if (safety.requireVerifiedEmail && !me.emailVerified) pendingVerification = { reason: 'email' };
    else if (safety.minAccountAgeMinutes && accountUntil > t)
      pendingVerification = { reason: 'account', until: new Date(accountUntil) };
    else if (safety.minMemberAgeMinutes && memberUntil > t)
      pendingVerification = { reason: 'member', until: new Date(memberUntil) };
  }
  const waitEnds = pendingVerification?.until?.getTime() ?? 0;
  useEffect(() => {
    if (waitEnds <= Date.now()) return;
    const t = setTimeout(() => setNow(Date.now()), Math.min(waitEnds - Date.now() + 500, 2 ** 31 - 1));
    return () => clearTimeout(t);
  }, [waitEnds]);

  useEffect(() => {
    let alive = true;
    if (!currentServer || !membership) {
      setState({ bits: 0, held: [], everyone: null, ready: !!currentServer });
      return;
    }
    rolesFor(currentServer._id).then((roles) => {
      if (!alive) return;
      const held = previewing
        ? roles.filter((r) => r._id === previewing.roleId || (r.isSystemRole && r.type === 'member'))
        : roles.filter((r) =>
            r.isSystemRole
              ? r.type === membership.role || r.type === 'member'
              : (membership.customRoleIds ?? []).includes(r._id)
          );
      setState({
        bits: held.reduce((acc, r) => acc | (r.permissions ?? 0), 0),
        held: held.map((r) => r._id),
        everyone: roles.find((r) => r.isSystemRole && r.type === 'member')?._id ?? null,
        ready: true,
      });
    });
    return () => {
      alive = false;
    };
  }, [currentServer, membership, previewing?.roleId]); // eslint-disable-line react-hooks/exhaustive-deps

  const can = (perm: number) => isOwner || (bits & Permissions.ADMINISTRATOR) !== 0 || (bits & perm) !== 0;

  /**
   * Permissions inside one channel, the same way the server works them out: role bits, then the
   * Everyone (Member role) override, then the other roles' overrides with allow beating deny,
   * then the person's own entry.
   * Owner and Administrator skip overrides; no View channel means nothing else applies.
   * Until roles have loaded this answers yes, so the composer doesn't flash a locked state.
   */
  const inChannel =
    (channel?: Pick<Channel, 'permissionOverrides'> | null) =>
    (perm: number): boolean => {
      if (isOwner || (bits & Permissions.ADMINISTRATOR) !== 0) return true;
      if ((mutedUntil || pendingRules || pendingVerification) && perm & MUTED_DENY) return false;
      if (!state.ready) return true;
      let p = bits;
      const overrides = channel?.permissionOverrides ?? [];
      const ev = overrides.find((o) => !o.member && String(o.roleId) === state.everyone);
      if (ev) p = (p & ~ev.deny) | ev.allow;
      let allow = 0;
      let deny = 0;
      for (const o of overrides) {
        const id = String(o.roleId);
        if (o.member || id === state.everyone || !state.held.includes(id)) continue;
        allow |= o.allow;
        deny |= o.deny;
      }
      p = (p & ~deny) | allow;
      const own = overrides.find((o) => o.member && String(o.roleId) === me?._id);
      if (own) p = (p & ~own.deny) | own.allow;
      if (!(p & Permissions.READ_MESSAGES)) return false;
      return (p & perm) === perm;
    };

  return {
    isOwner,
    previewing,
    mutedUntil,
    pendingRules,
    pendingVerification,
    can,
    inChannel,
    canManageChannels: can(Permissions.MANAGE_CHANNELS),
    canManageServer: can(Permissions.MANAGE_SERVER),
    canManageRoles: can(Permissions.MANAGE_ROLES),
    canBan: can(Permissions.BAN_MEMBERS),
    canModerate: can(Permissions.KICK_MEMBERS) || can(Permissions.BAN_MEMBERS) || can(Permissions.MUTE_MEMBERS),
  };
}

const ROLE_RANK: Record<string, number> = { member: 1, moderator: 2, admin: 3 };

/** Rank in a server: owner above everyone, then admin, moderator, member; 0 if not a member. */
export function memberRank(
  server: { ownerId: string; members: { userId: string; role: string }[] } | null | undefined,
  userId: string | undefined
): number {
  if (!server || !userId) return 0;
  if (server.ownerId === userId) return Infinity;
  const m = server.members.find((x) => String(x.userId) === userId);
  return m ? (ROLE_RANK[m.role] ?? 1) : 0;
}

/** Moderation (kick, ban, mute, role changes) only reaches people ranked below you, as the server enforces. */
export const outranks = (server: Parameters<typeof memberRank>[0], meId: string | undefined, targetId: string) =>
  !!meId && meId !== targetId && memberRank(server, meId) > memberRank(server, targetId);
