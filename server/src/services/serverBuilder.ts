import mongoose from 'mongoose';
import { Server, type IServer } from '../models/Server';
import { Category } from '../models/Category';
import { Channel } from '../models/Channel';
import { Role } from '../models/Role';
import { getMemberAccess } from '../utils/memberPermissions';
import { MEMBER_PERMISSIONS, MODERATOR_PERMISSIONS, Permissions } from '../utils/permissions';
import { copyOverrides } from '../utils/overrides';
import type { BlueprintCategory, BlueprintRole } from '../config/blueprints';

type Id = mongoose.Types.ObjectId;
type Override = { roleId: string; allow: number; deny: number };

const LEVEL_PERMS: Record<BlueprintRole['level'], number> = {
  member: MEMBER_PERMISSIONS,
  helper: MEMBER_PERMISSIONS | Permissions.MANAGE_MESSAGES,
  staff: MODERATOR_PERMISSIONS | Permissions.MANAGE_EVENTS,
};

/**
 * Builds a merged blueprint into a freshly created server (which already has its system roles).
 * Read-only channels deny Send to the Member role and let moderators and staff/helper roles post;
 * staff-only channels and categories deny View to Member and let moderators and staff roles in.
 * A category's channels start synced with it.
 */
export async function buildFromBlueprint(
  server: IServer,
  plan: { categories: BlueprintCategory[]; roles: BlueprintRole[] }
): Promise<void> {
  const sid = server._id as Id;
  const system = await Role.find({ serverId: sid, isSystemRole: true }).lean();
  const memberRole = String(system.find((r) => r.type === 'member')!._id);
  const modRole = String(system.find((r) => r.type === 'moderator')!._id);

  const custom = await Role.insertMany(
    plan.roles.map((r, i) => ({
      name: r.name,
      type: 'member',
      color: r.color,
      permissions: LEVEL_PERMS[r.level],
      position: 3 + i,
      serverId: sid,
      isSystemRole: false,
    }))
  );
  const posters = [modRole, ...custom.filter((_, i) => plan.roles[i].level !== 'member').map((r) => String(r._id))];
  const staff = [modRole, ...custom.filter((_, i) => plan.roles[i].level === 'staff').map((r) => String(r._id))];
  server.roles.push(...(custom.map((r) => r._id) as never[]));

  const rules = (opts: { readOnly?: boolean; staffOnly?: boolean }): Override[] => {
    const deny = (opts.staffOnly ? Permissions.READ_MESSAGES : 0) | (opts.readOnly ? Permissions.SEND_MESSAGES : 0);
    if (!deny) return [];
    const out: Override[] = [{ roleId: memberRole, allow: 0, deny }];
    const allowFor = new Map<string, number>();
    if (opts.staffOnly) for (const id of staff) allowFor.set(id, (allowFor.get(id) ?? 0) | Permissions.READ_MESSAGES);
    if (opts.readOnly) for (const id of posters) allowFor.set(id, (allowFor.get(id) ?? 0) | Permissions.SEND_MESSAGES);
    for (const [roleId, allow] of allowFor) out.push({ roleId, allow, deny: 0 });
    return out;
  };

  for (const [catPos, c] of plan.categories.entries()) {
    const catOverrides = rules({ staffOnly: c.staffOnly });
    const category = await Category.create({
      name: c.name,
      emoji: c.emoji ?? '',
      serverId: sid,
      position: catPos,
      permissionOverrides: catOverrides,
    });
    for (const [chPos, ch] of c.channels.entries()) {
      const own = ch.readOnly || ch.staffOnly;
      const channel = await Channel.create({
        name: ch.name,
        type: ch.type,
        topic: ch.topic ?? '',
        slowModeSeconds: ch.type === 'text' ? (ch.slowMode ?? 0) : 0,
        serverId: sid,
        categoryId: category._id,
        position: chPos,
        permissionOverrides: own
          ? rules({ staffOnly: c.staffOnly || ch.staffOnly, readOnly: ch.readOnly })
          : catOverrides,
      });
      category.channels.push(channel._id as never);
      server.channels.push(channel._id as never);
    }
    await category.save();
    server.categories.push(category._id as never);
  }
  await server.save();
}

/**
 * "Remix": copies the structure of a server you manage into a new one: custom roles (names, colours,
 * permissions), categories and channels (names, emoji, topics, slow mode, permission overrides with
 * roles mapped across). No members, messages, invites or emoji are copied.
 */
/** Which role an override in a snapshot means: a built-in one by type, or the Nth custom role. */
type RoleRef = `sys:${'admin' | 'moderator' | 'member'}` | `custom:${number}`;
interface SnapOverride {
  role: RoleRef;
  allow: number;
  deny: number;
}
interface SnapChannel {
  name: string;
  type: 'text' | 'voice';
  topic: string;
  slowModeSeconds: number;
  overrides: SnapOverride[];
}
/**
 * A server's structure without any of its people or messages: custom roles, categories and
 * channels with their permission overrides. Used for remixing and for shareable templates.
 */
export interface ServerSnapshot {
  version: 1;
  description: string;
  roles: { name: string; color: string; permissions: number }[];
  categories: { name: string; emoji: string; overrides: SnapOverride[]; channels: SnapChannel[] }[];
  loose: SnapChannel[];
}

export const SNAPSHOT_LIMITS = { roles: 50, categories: 50, channels: 200 };

export async function snapshotOf(source: IServer): Promise<ServerSnapshot> {
  const roles = await Role.find({ serverId: source._id }).lean();
  const custom = roles.filter((r) => !r.isSystemRole).sort((a, b) => a.position - b.position);
  const refOf = new Map<string, RoleRef>();
  for (const r of roles.filter((r) => r.isSystemRole)) refOf.set(String(r._id), `sys:${r.type}` as RoleRef);
  custom.forEach((r, i) => refOf.set(String(r._id), `custom:${i}`));
  const overrides = (list: { roleId: unknown; allow: number; deny: number }[] = []): SnapOverride[] =>
    copyOverrides(list)
      .filter((o) => refOf.has(o.roleId))
      .map((o) => ({ role: refOf.get(o.roleId)!, allow: o.allow, deny: o.deny }));
  const channel = (ch: {
    name: string;
    type: string;
    topic?: string;
    slowModeSeconds?: number;
    permissionOverrides?: { roleId: unknown; allow: number; deny: number }[];
  }): SnapChannel => ({
    name: ch.name,
    type: ch.type === 'voice' ? 'voice' : 'text',
    topic: ch.topic ?? '',
    slowModeSeconds: ch.slowModeSeconds ?? 0,
    overrides: overrides(ch.permissionOverrides),
  });

  const categories = await Category.find({ serverId: source._id }).sort('position').lean();
  // threads are conversations, not structure: never copied
  const channels = await Channel.find({ serverId: source._id, parentId: null }).sort('position').lean();
  return {
    version: 1,
    description: source.description ?? '',
    roles: custom
      .slice(0, SNAPSHOT_LIMITS.roles)
      // never hand out Administrator through a copy
      .map((r) => ({ name: r.name, color: r.color, permissions: r.permissions & ~Permissions.ADMINISTRATOR })),
    categories: categories.slice(0, SNAPSHOT_LIMITS.categories).map((c) => ({
      name: c.name,
      emoji: c.emoji ?? '',
      overrides: overrides(c.permissionOverrides),
      channels: channels.filter((ch) => String(ch.categoryId) === String(c._id)).map(channel),
    })),
    loose: channels.filter((ch) => !ch.categoryId).map(channel),
  };
}

/** Build a snapshot into a freshly created server (which already has its built-in roles). */
export async function applySnapshot(server: IServer, snap: ServerSnapshot): Promise<void> {
  const sid = server._id as Id;
  const system = await Role.find({ serverId: sid, isSystemRole: true }).lean();
  const custom = await Role.insertMany(
    snap.roles.slice(0, SNAPSHOT_LIMITS.roles).map((r, i) => ({
      name: String(r.name).slice(0, 100),
      type: 'member',
      color: r.color,
      permissions: r.permissions & ~Permissions.ADMINISTRATOR,
      position: 3 + i,
      serverId: sid,
      isSystemRole: false,
    }))
  );
  server.roles.push(...(custom.map((r) => r._id) as never[]));
  const idOf = (ref: RoleRef): string | null => {
    if (ref.startsWith('sys:')) {
      const r = system.find((x) => x.type === ref.slice(4));
      return r ? String(r._id) : null;
    }
    const r = custom[Number(ref.slice(7))];
    return r ? String(r._id) : null;
  };
  const mapOverrides = (list: SnapOverride[] = []): Override[] =>
    list.map((o) => ({ roleId: idOf(o.role), allow: o.allow, deny: o.deny })).filter((o): o is Override => !!o.roleId);
  let budget = SNAPSHOT_LIMITS.channels;
  const makeChannel = async (ch: SnapChannel, categoryId: Id | null, position: number) => {
    if (budget-- <= 0) return null;
    const channel = await Channel.create({
      name: String(ch.name).slice(0, 100),
      type: ch.type === 'voice' ? 'voice' : 'text',
      topic: String(ch.topic ?? '').slice(0, 1024),
      slowModeSeconds: ch.slowModeSeconds ?? 0,
      serverId: sid,
      categoryId,
      position,
      permissionOverrides: mapOverrides(ch.overrides),
    });
    server.channels.push(channel._id as never);
    return channel;
  };
  for (const [catPos, c] of snap.categories.slice(0, SNAPSHOT_LIMITS.categories).entries()) {
    const category = await Category.create({
      name: String(c.name).slice(0, 100),
      emoji: c.emoji ?? '',
      serverId: sid,
      position: catPos,
      permissionOverrides: mapOverrides(c.overrides),
    });
    for (const [chPos, ch] of c.channels.entries()) {
      const channel = await makeChannel(ch, category._id as Id, chPos);
      if (channel) category.channels.push(channel._id as never);
    }
    await category.save();
    server.categories.push(category._id as never);
  }
  for (const [i, ch] of snap.loose.entries()) await makeChannel(ch, null, i);
  if (snap.description && !server.description) server.description = snap.description.slice(0, 500);
  await server.save();
}

export async function remixInto(server: IServer, sourceId: string, userId: string): Promise<string | null> {
  if (!mongoose.isValidObjectId(sourceId)) return 'Pick one of your servers to remix';
  const source = await Server.findById(sourceId);
  if (!source) return 'That server no longer exists';
  const access = await getMemberAccess(source, userId);
  if (!access.can(Permissions.MANAGE_SERVER)) return 'You need Manage Server on a server to remix it';
  await applySnapshot(server, await snapshotOf(source));
  return null;
}
