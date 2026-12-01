import type { NotificationPrefs } from '../types';

/** True during this person's quiet hours (their own time zone), same rule as the server. */
export function inQuietHours(prefs: NotificationPrefs | undefined, now = new Date()): boolean {
  const q = prefs?.quietHours;
  if (!q?.enabled) return false;
  let h: number;
  let m: number;
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: q.timeZone || undefined,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(now);
    h = Number(parts.find((p) => p.type === 'hour')?.value);
    m = Number(parts.find((p) => p.type === 'minute')?.value);
  } catch {
    return false;
  }
  const toMin = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
  const t = h * 60 + m;
  const start = toMin(q.start);
  const end = toMin(q.end);
  if (start === end) return false;
  return start < end ? t >= start && t < end : t >= start || t < end;
}
