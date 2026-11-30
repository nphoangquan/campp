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
export async function remixInto(server: IServer, sourceId: string, userId: string): Promise<string | null> {
  if (!mongoose.isValidObjectId(sourceId)) return 'Pick one of your servers to remix';
  const source = await Server.findById(sourceId);
  if (!source) return 'That server no longer exists';
  const access = await getMemberAccess(source, userId);
  if (!access.can(Permissions.MANAGE_SERVER)) return 'You need Manage Server on a server to remix it';

  const sid = server._id as Id;
  const [srcRoles, newSystem] = await Promise.all([
    Role.find({ serverId: source._id }).lean(),
    Role.find({ serverId: sid, isSystemRole: true }).lean(),
  ]);
  const roleMap = new Map<string, string>();
  for (const r of srcRoles.filter((r) => r.isSystemRole)) {
    const twin = newSystem.find((n) => n.type === r.type);
    if (twin) roleMap.set(String(r._id), String(twin._id));
  }
  const customSrc = srcRoles.filter((r) => !r.isSystemRole).sort((a, b) => a.position - b.position);
  const customNew = await Role.insertMany(
    customSrc.map((r, i) => ({
      name: r.name,
      type: 'member',
      color: r.color,
      permissions: r.permissions & ~Permissions.ADMINISTRATOR, // never hand out Administrator by copy
      position: 3 + i,
      serverId: sid,
      isSystemRole: false,
    }))
  );
  customSrc.forEach((r, i) => roleMap.set(String(r._id), String(customNew[i]._id)));
  server.roles.push(...(customNew.map((r) => r._id) as never[]));
  const mapOverrides = (list: { roleId: unknown; allow: number; deny: number }[] = []) =>
    copyOverrides(list)
      .filter((o) => roleMap.has(o.roleId))
      .map((o) => ({ ...o, roleId: roleMap.get(o.roleId)! }));

  const srcCategories = await Category.find({ serverId: source._id }).sort('position').lean();
  const srcChannels = await Channel.find({ serverId: source._id, type: { $ne: 'thread' } })
    .sort('position')
    .lean();
  for (const [catPos, c] of srcCategories.entries()) {
    const category = await Category.create({
      name: c.name,
      emoji: c.emoji ?? '',
      serverId: sid,
      position: catPos,
      permissionOverrides: mapOverrides(c.permissionOverrides),
    });
    const inCat = srcChannels.filter((ch) => String(ch.categoryId) === String(c._id));
    for (const [chPos, ch] of inCat.entries()) {
      const channel = await Channel.create({
        name: ch.name,
        type: ch.type,
        topic: ch.topic ?? '',
        slowModeSeconds: ch.slowModeSeconds ?? 0,
        serverId: sid,
        categoryId: category._id,
        position: chPos,
        permissionOverrides: mapOverrides(ch.permissionOverrides),
      });
      category.channels.push(channel._id as never);
      server.channels.push(channel._id as never);
    }
    await category.save();
    server.categories.push(category._id as never);
  }
  const loose = srcChannels.filter((ch) => !ch.categoryId);
  for (const [i, ch] of loose.entries()) {
    const channel = await Channel.create({
      name: ch.name,
      type: ch.type,
      topic: ch.topic ?? '',
      slowModeSeconds: ch.slowModeSeconds ?? 0,
      serverId: sid,
      categoryId: null,
      position: i,
      permissionOverrides: mapOverrides(ch.permissionOverrides),
    });
    server.channels.push(channel._id as never);
  }
  if (source.description && !server.description) server.description = source.description;
  await server.save();
  return null;
}
