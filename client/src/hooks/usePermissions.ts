import { useEffect, useState } from 'react';
import { roleApi } from '../services/api/moderation.api';
import { useServerStore } from '../stores/useServerStore';
import { useAuthStore } from '../stores/useAuthStore';
import { Permissions, type Role } from '../types';

const roleCache = new Map<string, Promise<Role[]>>();

/** Roles of a server, fetched once per session (a failed fetch is retried next time). */
export function rolesFor(serverId: string): Promise<Role[]> {
  if (!roleCache.has(serverId)) {
    roleCache.set(
      serverId,
      roleApi.getRoles(serverId).then((r) => r.roles).catch(() => {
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
  const [bits, setBits] = useState(0);

  const isOwner = !!currentServer && !!me && currentServer.ownerId === me._id;
  const membership = currentServer?.members.find((m) => m.userId === me?._id);

  useEffect(() => {
    let alive = true;
    if (!currentServer || !membership) {
      setBits(0);
      return;
    }
    rolesFor(currentServer._id).then((roles) => {
      if (!alive) return;
      const held = roles.filter((r) =>
        r.isSystemRole ? r.type === membership.role || r.type === 'member' : (membership.customRoleIds ?? []).includes(r._id)
      );
      setBits(held.reduce((acc, r) => acc | (r.permissions ?? 0), 0));
    });
    return () => {
      alive = false;
    };
  }, [currentServer, membership]);

  const can = (perm: number) => isOwner || (bits & Permissions.ADMINISTRATOR) !== 0 || (bits & perm) !== 0;
  return {
    isOwner,
    can,
    canManageChannels: can(Permissions.MANAGE_CHANNELS),
    canManageServer: can(Permissions.MANAGE_SERVER),
    canManageRoles: can(Permissions.MANAGE_ROLES),
    canBan: can(Permissions.BAN_MEMBERS),
    canModerate: can(Permissions.KICK_MEMBERS) || can(Permissions.BAN_MEMBERS) || can(Permissions.MUTE_MEMBERS),
  };
}
