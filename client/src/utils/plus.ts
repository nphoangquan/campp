import { useAuthStore } from '../stores/useAuthStore';
import { useUIStore, type PlusOffer, type PlusReason } from '../stores/useUIStore';
import { useEmojiStore } from '../stores/useEmojiStore';

/** Camp Plus is active while plusUntil is in the future (the server decides; this only shows it). */
export const isPlus = (user?: { plusUntil?: string | null } | null): boolean =>
  !!user?.plusUntil && new Date(user.plusUntil).getTime() > Date.now();

/** Whether the signed-in person has Camp Plus right now. */
export const usePlus = (): boolean => useAuthStore((s) => isPlus(s.user));

const PLUS_REASONS = new Set<PlusReason>(['emoji', 'length', 'upload']);

/**
 * When the server refused something only Camp Plus allows (`plus` in its answer), offer Plus
 * instead of showing an error. Returns whether it did.
 */
export function offerPlusFor(res: { plus?: unknown } | null | undefined, emoji?: PlusOffer['emoji']): boolean {
  const reason = res?.plus as PlusReason | undefined;
  if (!reason || !PLUS_REASONS.has(reason)) return false;
  useUIStore.getState().setPlusOffer({ reason, emoji });
  return true;
}

const TOKEN_RE = /^<a?:(\w{2,32}):([a-f0-9]{24})>$/;

/**
 * Before reacting with a server emoji: if it's from another server and you don't have Plus, offer
 * Plus right away instead of trying (`serverId` is the open server, null in DMs). True if offered.
 */
export function offerPlusForEmoji(emoji: string, serverId: string | null | undefined): boolean {
  const m = TOKEN_RE.exec(emoji);
  if (!m || isPlus(useAuthStore.getState().user)) return false;
  const { byServer, byId } = useEmojiStore.getState();
  if (serverId && byServer[serverId]?.some((e) => e._id === m[2])) return false;
  const known = byId[m[2]];
  useUIStore
    .getState()
    .setPlusOffer({ reason: 'emoji', emoji: known ? { url: known.url, name: known.name } : undefined });
  return true;
}
