import crypto from 'crypto';
import { User } from '../models/User';
import { Server } from '../models/Server';
import { Event } from '../models/Event';
import { Notification } from '../models/Notification';
import { ReadState } from '../models/ReadState';
import { PushSubscription } from '../models/PushSubscription';
import { releaseUploads } from '../services/media';
import { endSessions } from './sessions';
import { removeFromServerRooms } from './memberPermissions';

export const DELETED_NAME = 'Deleted User';

/** Servers the person owns: they must hand them over or delete them before deleting the account. */
export async function ownedServerNames(userId: string): Promise<string[]> {
  const owned = await Server.find({ ownerId: userId }).select('name').lean();
  return owned.map((s) => s.name);
}

/**
 * Deletes an account (Privacy Policy, "Deleting your account"). The record is not removed but
 * emptied into a "Deleted User": every message, reaction and log that points at it keeps working,
 * while nothing that identifies the person is left. Their messages stay, like on Discord; anyone can
 * delete their own messages first. The caller must make sure they own no server.
 */
export async function deleteAccountData(userId: string): Promise<void> {
  const user = await User.findById(userId).select('avatar banner servers').lean();
  if (!user) return;
  const memberships = await Server.find({ 'members.userId': userId }).select('_id members.$').lean();
  const serverAvatars = memberships.map((s) => s.members[0]?.avatar ?? '');

  // First the person's own record, so that even if a later step fails nothing personal is left
  // and nobody can sign in. The email/username become unique placeholders, freeing the real ones.
  await User.updateOne(
    { _id: userId },
    {
      $set: {
        username: `deleted_${userId}`,
        displayName: DELETED_NAME,
        email: `deleted-${userId}@deleted.invalid`,
        passwordHash: `deleted:${crypto.randomBytes(16).toString('hex')}`, // not a bcrypt hash: never matches
        avatar: '',
        banner: '',
        status: 'offline',
        invisibleMode: false,
        activityStatus: '',
        friends: [],
        friendRequests: { incoming: [], outgoing: [] },
        servers: [],
        mutedServers: [],
        blockedUsers: [],
        allowDMs: false,
        allowFriendRequests: 'none',
        twoFactorEnabled: false,
        emailVerified: false,
        deletedAt: new Date(),
      },
      $unset: {
        twoFactorSecret: 1,
        twoFactorPendingSecret: 1,
        twoFactorBackupCodes: 1,
        twoFactorLastStep: 1,
        notificationPrefs: 1,
        termsAcceptedVersion: 1,
        plusUntil: 1,
        plusOrders: 1,
        termsAcceptedAt: 1,
      },
      $inc: { tokenVersion: 1 },
    }
  );
  await endSessions(userId);

  await Promise.all([
    User.updateMany(
      {
        $or: [
          { friends: userId },
          { 'friendRequests.incoming': userId },
          { 'friendRequests.outgoing': userId },
          { blockedUsers: userId },
        ],
      },
      {
        $pull: {
          friends: userId,
          'friendRequests.incoming': userId,
          'friendRequests.outgoing': userId,
          blockedUsers: userId,
        },
      }
    ),
    Server.updateMany({ 'members.userId': userId }, { $pull: { members: { userId } }, $inc: { __v: 1 } }),
    Event.updateMany({ interested: userId }, { $pull: { interested: userId } }),
    Notification.deleteMany({ userId }),
    ReadState.deleteMany({ userId }),
    PushSubscription.deleteMany({ userId }),
    releaseUploads([user.avatar, user.banner, ...serverAvatars]),
  ]);
  for (const s of memberships) removeFromServerRooms(s._id, [userId], 'left');
}
