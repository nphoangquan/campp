import mongoose from 'mongoose';
import { releaseUploads } from '../services/media';
import { Server } from '../models/Server';
import { Webhook } from '../models/Webhook';
import { Category } from '../models/Category';
import { ServerTemplate } from '../models/ServerTemplate';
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
    // their files go 7 days later, like a deleted message's (services/media.ts)
    const inChannels = { channelId: { $in: channelIds } };
    const [files, hookPics, oldHookPics] = await Promise.all([
      Message.distinct('attachments.url', inChannels),
      Webhook.distinct('avatar', inChannels),
      Message.distinct('webhook.avatar', inChannels),
    ]);
    await releaseUploads([...files, ...hookPics, ...oldHookPics]);
    await Promise.all([
      Message.deleteMany({ channelId: { $in: channelIds } }),
      ReadState.deleteMany({ channelId: { $in: channelIds } }),
      Notification.deleteMany({ channelId: { $in: channelIds } }),
      Report.deleteMany({ channelId: { $in: channelIds } }),
      Webhook.deleteMany({ channelId: { $in: channelIds } }),
    ]);
  } catch (error) {
    console.error('Channel cleanup error:', error);
  }
}

export async function purgeServer(serverId: Id): Promise<void> {
  try {
    const server = await Server.findById(serverId).select('icon banner members.avatar').lean();
    await releaseUploads([
      server?.icon ?? '',
      server?.banner ?? '',
      ...(server?.members ?? []).map((m) => m.avatar ?? ''),
      ...(await Webhook.distinct('avatar', { serverId })),
    ]);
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
      Category.deleteMany({ serverId }),
      ServerTemplate.deleteMany({ serverId }),
      Webhook.deleteMany({ serverId }),
      User.updateMany({ mutedServers: serverId }, { $pull: { mutedServers: serverId } }),
      User.updateMany(
        { 'notificationPrefs.servers.serverId': serverId },
        { $pull: { 'notificationPrefs.servers': { serverId } } }
      ),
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
