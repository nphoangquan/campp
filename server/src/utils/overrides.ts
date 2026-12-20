import mongoose from 'mongoose';
import { Role } from '../models/Role';
import { Server } from '../models/Server';
import { ALL_PERMISSIONS } from './permissions';

/** For a role, or (member: true) for one person, whose user id is then in roleId */
export type Override = { roleId: string; member?: boolean; allow: number; deny: number };
type AnyOverride = { roleId: unknown; member?: boolean; allow: number; deny: number };

/**
 * Validates raw overrides for a server: every role must belong to it and every member entry must
 * be someone in it, one entry per role or person, unknown bits are masked off, a bit both
 * allowed and denied counts as denied, and empty entries are dropped.
 */
export async function cleanOverrides(
  raw: unknown,
  serverId: mongoose.Types.ObjectId | string
): Promise<{ ok: true; overrides: Override[] } | { ok: false; error: string }> {
  if (!Array.isArray(raw) || raw.length > 100)
    return { ok: false, error: 'permissionOverrides must be a list of up to 100 entries' };
  const list = raw as { roleId?: unknown; member?: unknown; allow?: unknown; deny?: unknown }[];
  const serverRoleIds = new Set((await Role.find({ serverId }).select('_id').lean()).map((r) => String(r._id)));
  const memberIds = list.some((o) => o?.member === true)
    ? new Set(
        ((await Server.findById(serverId).select('members.userId ownerId').lean())?.members ?? []).map((m) =>
          String(m.userId)
        )
      )
    : new Set<string>();
  const seen = new Set<string>();
  const overrides: Override[] = [];
  for (const o of list) {
    const roleId = String(o?.roleId ?? '');
    const member = o?.member === true;
    if (member ? !memberIds.has(roleId) : !serverRoleIds.has(roleId))
      return {
        ok: false,
        error: member ? 'That person is not in this server' : 'Every override must use a role from this server',
      };
    const key = `${member ? 'm' : 'r'}:${roleId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const deny = (Number(o.deny) || 0) & ALL_PERMISSIONS;
    const allow = (Number(o.allow) || 0) & ALL_PERMISSIONS & ~deny;
    if (allow || deny) overrides.push(member ? { roleId, member, allow, deny } : { roleId, allow, deny });
  }
  return { ok: true, overrides };
}

const keyOf = (o: AnyOverride) => `${o.member ? 'm' : 'r'}:${String(o.roleId)}:${o.allow}:${o.deny}`;

/** Same overrides regardless of order (how "synced with its category" is decided, like Discord). */
export function sameOverrides(a: AnyOverride[] = [], b: AnyOverride[] = []): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a.map(keyOf));
  return b.every((o) => set.has(keyOf(o)));
}

/** Plain copies (no Mongoose subdocument baggage) for writing to another document. */
export const copyOverrides = (list: AnyOverride[] = []): Override[] =>
  list.map((o) =>
    o.member
      ? { roleId: String(o.roleId), member: true, allow: o.allow, deny: o.deny }
      : { roleId: String(o.roleId), allow: o.allow, deny: o.deny }
  );
