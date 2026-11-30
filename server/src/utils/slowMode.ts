import { Message } from '../models/Message';
import type { IChannel } from '../models/Channel';
import { hasChannelPermission } from './channelPermission';
import { Permissions } from './permissions';

/** The delays a channel can be set to (seconds); 0 is off. */
export const SLOW_MODE_STEPS = [0, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 21600] as const;

/**
 * Seconds this person still has to wait before posting in this channel (0 = go ahead).
 * People who can manage messages or the channel aren't slowed down.
 */
export async function slowModeWait(channel: IChannel, userId: string, perms: number): Promise<number> {
  const seconds = channel.slowModeSeconds ?? 0;
  if (!seconds) return 0;
  if (
    hasChannelPermission(perms, Permissions.MANAGE_MESSAGES) ||
    hasChannelPermission(perms, Permissions.MANAGE_CHANNELS)
  )
    return 0;
  const last = await Message.findOne({ channelId: channel._id, authorId: userId })
    .sort({ _id: -1 })
    .select('createdAt')
    .lean();
  if (!last) return 0;
  const elapsed = (Date.now() - new Date(last.createdAt).getTime()) / 1000;
  return Math.max(0, Math.ceil(seconds - elapsed));
}

export const slowModeMessage = (wait: number): string =>
  `Slow mode is on. You can send another message in ${wait < 60 ? `${wait}s` : `${Math.ceil(wait / 60)} min`}.`;
