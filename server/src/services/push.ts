import webpush from 'web-push';
import { env } from '../config/env';
import { PushSubscription } from '../models/PushSubscription';
import { getIO } from '../socket';
import { User } from '../models/User';
import { inQuietHours } from '../utils/notifyPrefs';
import { assertPublicHost, publicHttpsAgent } from '../utils/publicFetch';

/**
 * Web push for mentions and DMs, to devices that turned it on. Only sent to people with no Camp
 * tab connected: an open tab already shows its own notifications. Needs VAPID_PUBLIC_KEY and
 * VAPID_PRIVATE_KEY (generate with `npx web-push generate-vapid-keys`); without them push is off.
 */
let configured = false;
export function initPush(): void {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) {
    console.warn('Web push is off: set VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY to turn it on.');
    return;
  }
  const subject =
    env.VAPID_SUBJECT || (env.CLIENT_URL.startsWith('https://') ? env.CLIENT_URL : 'mailto:admin@camp.local');
  try {
    webpush.setVapidDetails(subject, env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY);
    configured = true;
  } catch (error) {
    console.error('Web push keys are invalid, push stays off:', (error as Error).message);
  }
}

export const pushEnabled = (): boolean => configured;
export const pushPublicKey = (): string | null => (configured ? env.VAPID_PUBLIC_KEY! : null);

export interface PushPayload {
  title: string;
  body: string;
  /** Where clicking the notification goes, e.g. /channels/@me/<conversationId> */
  url: string;
  /** Same tag replaces an earlier notification instead of stacking (one per channel / DM). */
  tag: string;
}

/** Readable one-line preview: mentions and custom emoji tokens become words, long text is cut. */
export function previewText(content: string, fallback = 'Sent an attachment'): string {
  const text = content
    .replace(/<@!?[0-9a-f]{24}>/gi, '@someone')
    .replace(/<@&[0-9a-f]{24}>/gi, '@role')
    .replace(/<a?:(\w+):[0-9a-f]{24}>/gi, ':$1:')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return fallback;
  return text.length > 140 ? `${text.slice(0, 139)}…` : text;
}

async function isConnected(userId: string): Promise<boolean> {
  const io = getIO();
  if (!io) return false;
  const sockets = await io.in(`user:${userId}`).fetchSockets();
  return sockets.length > 0;
}

/** Sends to every device of these users who isn't currently connected. Never throws. */
export async function sendPush(userIds: string[], payload: PushPayload): Promise<void> {
  if (!configured || userIds.length === 0) return;
  try {
    const away: string[] = [];
    for (const id of new Set(userIds)) if (!(await isConnected(id))) away.push(id);
    if (!away.length) return;
    // quiet hours: nothing buzzes (the inbox still has it in the morning)
    const quiet = new Set(
      (
        await User.find({ _id: { $in: away }, 'notificationPrefs.quietHours.enabled': true })
          .select('notificationPrefs.quietHours')
          .lean()
      )
        .filter((u) => inQuietHours(u.notificationPrefs))
        .map((u) => String(u._id))
    );
    const send = away.filter((id) => !quiet.has(id));
    if (!send.length) return;
    const subs = await PushSubscription.find({ userId: { $in: send } }).lean();
    const body = JSON.stringify(payload);
    await Promise.all(
      subs.map(async (s) => {
        try {
          // the endpoint comes from the browser, so it can be any address
          assertPublicHost(new URL(s.endpoint));
          const options = { TTL: 60 * 60, timeout: 10_000, agent: publicHttpsAgent };
          await webpush.sendNotification({ endpoint: s.endpoint, keys: s.keys }, body, options);
        } catch (err) {
          // Gone or expired at the push service: forget this device
          const status = (err as { statusCode?: number })?.statusCode;
          if (status === 404 || status === 410) await PushSubscription.deleteOne({ _id: s._id }).catch(() => null);
        }
      })
    );
  } catch (error) {
    console.error('Push send error:', error);
  }
}
