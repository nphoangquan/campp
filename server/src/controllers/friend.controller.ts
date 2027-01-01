import { Request, Response } from 'express';
import { User } from '../models/User';
import { conversationBetween } from '../utils/conversation';
import { emitToUser } from '../socket';
import { eitherBlocked, shareAFriend } from '../utils/privacy';

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Invisible looks offline to everyone else. */
const hideInvisible = <T extends { status?: string }>(u: T): T =>
  u.status === 'invisible' ? { ...u, status: 'offline' } : u;

function getTargetId(params: { targetId?: string | string[] }): string {
  const raw = params.targetId;
  return Array.isArray(raw) ? (raw[0] ?? '') : (raw ?? '');
}

export async function searchUsers(req: Request, res: Response): Promise<void> {
  const userId = req.user!.userId;
  const query = ((req.query.q as string) || '').trim();

  if (query.length < 1) {
    res.json({ users: [] });
    return;
  }

  try {
    const escaped = escapeRegex(query);
    const regex = new RegExp(escaped, 'i');

    const users = await User.find({
      _id: { $ne: userId },
      deletedAt: { $exists: false },
      $or: [{ username: { $regex: regex } }, { displayName: { $regex: regex } }],
    })
      .select('username displayName avatar status')
      .limit(20)
      .lean();

    res.json({ users: users.map(hideInvisible) });
  } catch (error) {
    console.error('Search users error:', error);
    res.status(500).json({ error: 'Failed to search users' });
  }
}

// Friend lists change one entry at a time in the database: loading and saving whole lists lost or
// doubled people when two requests arrived together.
const pending = (id: string) => ({ 'friendRequests.incoming': id, 'friendRequests.outgoing': id });

/** Sends a friend request; returns why it can't be sent, or null. */
async function request(userId: string, targetId: string): Promise<{ status: number; error: string } | null> {
  const [me, target] = await Promise.all([User.findById(userId).lean(), User.findById(targetId).lean()]);
  if (!me || !target || target.deletedAt) return { status: 404, error: 'User not found' };
  const has = (list: unknown[]) => list.some((id) => String(id) === targetId);
  if (has(me.friends)) return { status: 400, error: 'Already friends' };
  if (has(me.friendRequests.outgoing)) return { status: 400, error: 'Friend request already sent' };
  if (has(me.friendRequests.incoming)) {
    return { status: 400, error: 'This user already sent you a request. Accept it instead.' };
  }
  // Privacy: blocks (either way) and the target's request setting
  if (
    eitherBlocked(me, target) ||
    target.allowFriendRequests === 'none' ||
    (target.allowFriendRequests === 'friends_of_friends' && !shareAFriend(me, target))
  ) {
    return { status: 403, error: 'This user is not accepting friend requests from you' };
  }
  await Promise.all([
    User.updateOne({ _id: userId }, { $addToSet: { 'friendRequests.outgoing': targetId } }),
    User.updateOne({ _id: targetId }, { $addToSet: { 'friendRequests.incoming': userId } }),
  ]);
  emitToUser(targetId, 'friendListUpdate', { type: 'incoming' });
  return null;
}

export async function sendFriendRequestByUsername(req: Request, res: Response): Promise<void> {
  const userId = req.user!.userId;
  const username = ((req.body.username as string) || '').trim().toLowerCase();

  if (!username) {
    res.status(400).json({ error: 'Username is required' });
    return;
  }

  try {
    // The username wins: a display name can be shared, and would send it to the wrong person
    const exact = new RegExp(`^${escapeRegex(username)}$`, 'i');
    const findBy = (field: 'username' | 'displayName') =>
      User.findOne({ _id: { $ne: userId }, deletedAt: { $exists: false }, [field]: exact })
        .select('_id username displayName avatar status')
        .lean();
    const targetUser = (await findBy('username')) ?? (await findBy('displayName'));

    if (!targetUser) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const targetId = targetUser._id.toString();
    const refused = await request(userId, targetId);
    if (refused) {
      res.status(refused.status).json({ error: refused.error });
      return;
    }
    res.json({ message: 'Friend request sent', user: hideInvisible(targetUser) });
  } catch (error) {
    console.error('Send friend request by username error:', error);
    res.status(500).json({ error: 'Failed to send friend request' });
  }
}

export async function sendFriendRequest(req: Request, res: Response): Promise<void> {
  const userId = req.user!.userId;
  const targetId = getTargetId(req.params);

  if (userId === targetId) {
    res.status(400).json({ error: 'Cannot send friend request to yourself' });
    return;
  }

  try {
    const refused = await request(userId, targetId);
    if (refused) {
      res.status(refused.status).json({ error: refused.error });
      return;
    }
    res.json({ message: 'Friend request sent' });
  } catch (error) {
    console.error('Send friend request error:', error);
    res.status(500).json({ error: 'Failed to send friend request' });
  }
}

export async function acceptFriendRequest(req: Request, res: Response): Promise<void> {
  const userId = req.user!.userId;
  const targetId = getTargetId(req.params);

  try {
    if (!(await User.exists({ _id: targetId }))) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    // only while the request is still there, so a second press changes nothing
    const me = await User.findOneAndUpdate(
      { _id: userId, 'friendRequests.incoming': targetId },
      { $pull: pending(targetId), $addToSet: { friends: targetId } }
    );
    if (!me) {
      res.status(400).json({ error: 'No pending friend request from this user' });
      return;
    }
    await User.updateOne({ _id: targetId }, { $pull: pending(userId), $addToSet: { friends: userId } });

    emitToUser(targetId, 'friendListUpdate', { type: 'accepted', newFriendId: userId, acceptedBy: me.displayName });
    res.json({ message: 'Friend request accepted', conversationId: await conversationBetween(userId, targetId) });
  } catch (error) {
    console.error('Accept friend request error:', error);
    res.status(500).json({ error: 'Failed to accept friend request' });
  }
}

export async function declineFriendRequest(req: Request, res: Response): Promise<void> {
  const userId = req.user!.userId;
  const targetId = getTargetId(req.params);

  try {
    if (!(await User.exists({ _id: targetId }))) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    await Promise.all([
      User.updateOne({ _id: userId }, { $pull: { 'friendRequests.incoming': targetId } }),
      User.updateOne({ _id: targetId }, { $pull: { 'friendRequests.outgoing': userId } }),
    ]);
    emitToUser(targetId, 'friendListUpdate', { type: 'declined' });
    res.json({ message: 'Friend request declined' });
  } catch (error) {
    console.error('Decline friend request error:', error);
    res.status(500).json({ error: 'Failed to decline friend request' });
  }
}

export async function cancelFriendRequest(req: Request, res: Response): Promise<void> {
  const userId = req.user!.userId;
  const targetId = getTargetId(req.params);

  try {
    if (!(await User.exists({ _id: targetId }))) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    await Promise.all([
      User.updateOne({ _id: userId }, { $pull: { 'friendRequests.outgoing': targetId } }),
      User.updateOne({ _id: targetId }, { $pull: { 'friendRequests.incoming': userId } }),
    ]);
    emitToUser(targetId, 'friendListUpdate', { type: 'cancelled' });
    res.json({ message: 'Friend request cancelled' });
  } catch (error) {
    console.error('Cancel friend request error:', error);
    res.status(500).json({ error: 'Failed to cancel friend request' });
  }
}

export async function removeFriend(req: Request, res: Response): Promise<void> {
  const userId = req.user!.userId;
  const targetId = getTargetId(req.params);

  try {
    if (!(await User.exists({ _id: targetId }))) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    await Promise.all([
      User.updateOne({ _id: userId }, { $pull: { friends: targetId } }),
      User.updateOne({ _id: targetId }, { $pull: { friends: userId } }),
    ]);
    emitToUser(targetId, 'friendListUpdate', { type: 'removed' });
    res.json({ message: 'Friend removed' });
  } catch (error) {
    console.error('Remove friend error:', error);
    res.status(500).json({ error: 'Failed to remove friend' });
  }
}

export async function getFriends(req: Request, res: Response): Promise<void> {
  const userId = req.user!.userId;

  try {
    const user = await User.findById(userId)
      .populate('friends', 'username displayName avatar banner status activityStatus')
      .populate('friendRequests.incoming', 'username displayName avatar banner status')
      .populate('friendRequests.outgoing', 'username displayName avatar banner status')
      .lean(); // plain objects: copying a Mongoose document loses its fields

    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const toArr = (arr: unknown) =>
      (Array.isArray(arr) ? arr : []) as Array<{ status?: string } & Record<string, unknown>>;

    res.json({
      friends: toArr(user.friends).map(hideInvisible),
      incoming: toArr(user.friendRequests.incoming).map(hideInvisible),
      outgoing: toArr(user.friendRequests.outgoing).map(hideInvisible),
    });
  } catch (error) {
    console.error('Get friends error:', error);
    res.status(500).json({ error: 'Failed to get friends' });
  }
}
