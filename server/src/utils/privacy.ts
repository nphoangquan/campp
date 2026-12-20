import mongoose from 'mongoose';
import { User, type IUser } from '../models/User';
import { Server } from '../models/Server';

type Id = string | mongoose.Types.ObjectId;
const has = (list: Id[] | undefined, id: Id) => !!list?.some((x) => String(x) === String(id));

/** Either side blocked the other. */
export function eitherBlocked(a: Pick<IUser, '_id' | 'blockedUsers'>, b: Pick<IUser, '_id' | 'blockedUsers'>): boolean {
  return has(a.blockedUsers, b._id as Id) || has(b.blockedUsers, a._id as Id);
}

/**
 * Whether `senderId` may send `recipient` a direct message; null if yes, else why not (safe to
 * show: a block reads the same as any other refusal).
 * Friends can always; otherwise the recipient must allow DMs from server members and share a server.
 */
export async function dmRefusal(senderId: string, recipientId: string): Promise<string | null> {
  const [sender, recipient] = await Promise.all([
    User.findById(senderId).select('blockedUsers friends').lean(),
    User.findById(recipientId).select('blockedUsers allowDMs deletedAt').lean(),
  ]);
  if (!sender || !recipient) return 'User not found';
  if (recipient.deletedAt) return 'This account has been deleted.';
  if (eitherBlocked(sender as IUser, recipient as IUser)) return "You can't send messages to this person.";
  if (has(sender.friends, recipientId)) return null;
  if (recipient.allowDMs === false) return 'This person only accepts direct messages from friends.';
  const shared = await Server.exists({ 'members.userId': { $all: [senderId, recipientId] } });
  if (!shared) return 'You can message friends and people who share a server with you.';
  return null;
}

/** Whether the two have a friend in common (for "friends of friends" requests). */
export function shareAFriend(a: Pick<IUser, 'friends'>, b: Pick<IUser, 'friends'>): boolean {
  const mine = new Set((a.friends ?? []).map(String));
  return (b.friends ?? []).some((f) => mine.has(String(f)));
}
