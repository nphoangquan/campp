import { Permissions } from './permissions';
import { channelPermsFor, getMemberAccess } from './memberPermissions';
import type { IChannel } from '../models/Channel';
import type { IServer } from '../models/Server';

/**
 * Effective permissions for a user in a channel: their roles' bits with the channel's
 * overrides applied (see channelPermsFor). Owner and Administrator always get everything;
 * someone who can't view the channel gets 0.
 */
export async function getMemberChannelPermissions(userId: string, channel: IChannel, server: IServer): Promise<number> {
  return channelPermsFor(await getMemberAccess(server, userId), channel);
}

export function hasChannelPermission(perms: number, perm: number): boolean {
  if (perms & Permissions.ADMINISTRATOR) return true;
  return (perms & perm) === perm;
}
