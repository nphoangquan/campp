import mongoose from 'mongoose';
import { Message } from '../models/Message';
import { ReadState } from '../models/ReadState';
import { Notification } from '../models/Notification';
import { Channel } from '../models/Channel';
import { Invite } from '../models/Invite';
import { Emoji } from '../models/Emoji';
import { Role } from '../models/Role';
import { Ban } from '../models/Ban';
import { AuditLog } from '../models/AuditLog';
import { User } from '../models/User';
import { Report } from '../models/Report';
import { Event } from '../models/Event';

/**
 * Data that only makes sense while its channel / server / membership exists. Removing it keeps
 * inboxes from linking to things that are gone and stops orphaned rows piling up. Best effort:
 * a failure here is logged, never surfaced to the person who deleted something.
 */

type Id = string | mongoose.Types.ObjectId;

export async function purgeChannels(channelIds: Id[]): Promise<void> {
  if (!channelIds.length) return;
  try {
    await Promise.all([
      Message.deleteMany({ channelId: { $in: channelIds } }),
      ReadState.deleteMany({ channelId: { $in: channelIds } }),
      Notification.deleteMany({ channelId: { $in: channelIds } }),
      Report.deleteMany({ channelId: { $in: channelIds } }),
    ]);
  } catch (error) {
    console.error('Channel cleanup error:', error);
  }
}

export async function purgeServer(serverId: Id): Promise<void> {
  try {
    const channelIds = (await Channel.find({ serverId }).select('_id').lean()).map((c) => c._id);
    await purgeChannels(channelIds);
    await Promise.all([
      Channel.deleteMany({ serverId }),
      Invite.deleteMany({ serverId }),
      Emoji.deleteMany({ serverId }),
      Role.deleteMany({ serverId }),
      Ban.deleteMany({ serverId }),
      AuditLog.deleteMany({ serverId }),
      Notification.deleteMany({ serverId }),
      Report.deleteMany({ serverId }),
      Event.deleteMany({ serverId }),
      User.updateMany({ mutedServers: serverId }, { $pull: { mutedServers: serverId } }),
    ]);
  } catch (error) {
    console.error('Server cleanup error:', error);
  }
}

/** Someone left or was removed: their inbox and read marks for that server go with them. */
export async function purgeMembership(serverId: Id, userIds: Id[]): Promise<void> {
  if (!userIds.length) return;
  try {
    const channelIds = (await Channel.find({ serverId }).select('_id').lean()).map((c) => c._id);
    await Promise.all([
      Notification.deleteMany({ serverId, userId: { $in: userIds } }),
      ReadState.deleteMany({ channelId: { $in: channelIds }, userId: { $in: userIds } }),
      User.updateMany({ _id: { $in: userIds } }, { $pull: { mutedServers: serverId } }),
    ]);
  } catch (error) {
    console.error('Membership cleanup error:', error);
  }
}
