import type { INotificationPrefs, NotifyLevel } from '../models/User';

export const KEYWORDS_MAX = 10;

type Prefs = Partial<INotificationPrefs> | undefined | null;
type Muted = { mutedServers?: unknown[] } | null | undefined;

/**
 * How much someone wants to hear from one channel: a channel setting wins, then the server's
 * (a muted server is "nothing"), else "mentions".
 */
export function levelFor(
  user: Muted & { notificationPrefs?: Prefs },
  serverId: string,
  channelId: string
): NotifyLevel {
  const prefs = user?.notificationPrefs;
  const ch = prefs?.channels?.find((c) => String(c.channelId) === channelId);
  if (ch) return ch.level;
  if (user?.mutedServers?.some((id) => String(id) === serverId)) return 'nothing';
  return prefs?.servers?.find((s) => String(s.serverId) === serverId)?.level ?? 'mentions';
}

export const suppressesEveryone = (prefs: Prefs, serverId: string): boolean =>
  !!prefs?.servers?.find((s) => String(s.serverId) === serverId)?.suppressEveryone;

const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

/** True while it's quiet time for this person (in their own time zone). */
export function inQuietHours(prefs: Prefs, now = new Date()): boolean {
  const q = prefs?.quietHours;
  if (!q?.enabled) return false;
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: q.timeZone || 'UTC',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(now);
  } catch {
    return false; // unknown zone: never silence by mistake
  }
  const h = Number(parts.find((p) => p.type === 'hour')?.value);
  const m = Number(parts.find((p) => p.type === 'minute')?.value);
  const t = h * 60 + m;
  const start = toMinutes(q.start);
  const end = toMinutes(q.end);
  if (start === end) return false;
  return start < end ? t >= start && t < end : t >= start || t < end; // past midnight
}

/** Lowercase, accents off (so "đá bóng" matches "Da Bong"), for keyword matching. */
export const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase();

/** The first keyword found in the text as a whole word (or phrase), if any. */
export function matchKeyword(text: string, keywords: string[]): string | null {
  const hay = fold(text);
  for (const k of keywords) {
    const needle = fold(k).trim();
    if (!needle) continue;
    const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`, 'u').test(hay)) return k;
  }
  return null;
}

export function validTime(s: unknown): s is string {
  return typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
}

export function validTimeZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
