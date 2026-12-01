import mongoose from 'mongoose';
import { Role } from '../models/Role';
import { ALL_PERMISSIONS } from './permissions';

export type Override = { roleId: string; allow: number; deny: number };

/**
 * Validates raw overrides for a server: every role must belong to it, one entry per role, unknown
 * bits are masked off, a bit both allowed and denied counts as denied, and empty entries are dropped.
 */
export async function cleanOverrides(
  raw: unknown,
  serverId: mongoose.Types.ObjectId | string
): Promise<{ ok: true; overrides: Override[] } | { ok: false; error: string }> {
  if (!Array.isArray(raw) || raw.length > 100)
    return { ok: false, error: 'permissionOverrides must be a list of up to 100 entries' };
  const serverRoleIds = new Set((await Role.find({ serverId }).select('_id').lean()).map((r) => String(r._id)));
  const seen = new Set<string>();
  const overrides: Override[] = [];
  for (const o of raw as { roleId?: unknown; allow?: unknown; deny?: unknown }[]) {
    const roleId = String(o?.roleId ?? '');
    if (!serverRoleIds.has(roleId)) return { ok: false, error: 'Every override must use a role from this server' };
    if (seen.has(roleId)) continue;
    seen.add(roleId);
    const deny = (Number(o.deny) || 0) & ALL_PERMISSIONS;
    const allow = (Number(o.allow) || 0) & ALL_PERMISSIONS & ~deny;
    if (allow || deny) overrides.push({ roleId, allow, deny });
  }
  return { ok: true, overrides };
}

/** Same overrides regardless of order (how "synced with its category" is decided, like Discord). */
export function sameOverrides(
  a: { roleId: unknown; allow: number; deny: number }[] = [],
  b: { roleId: unknown; allow: number; deny: number }[] = []
): boolean {
  if (a.length !== b.length) return false;
  const key = (o: { roleId: unknown; allow: number; deny: number }) => `${String(o.roleId)}:${o.allow}:${o.deny}`;
  const set = new Set(a.map(key));
  return b.every((o) => set.has(key(o)));
}

/** Plain copies (no Mongoose subdocument baggage) for writing to another document. */
export const copyOverrides = (list: { roleId: unknown; allow: number; deny: number }[] = []) =>
  list.map((o) => ({ roleId: String(o.roleId), allow: o.allow, deny: o.deny }));
