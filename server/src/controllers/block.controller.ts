import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { User } from '../models/User';
import { emitToUser } from '../socket';

/** People I've blocked (newest first), with enough to show and unblock them. */
export async function getBlocked(req: Request, res: Response): Promise<void> {
  try {
    const me = await User.findById(req.user!.userId)
      .select('blockedUsers')
      .populate('blockedUsers', 'username displayName avatar')
      .lean();
    res.json({ blocked: [...((me?.blockedUsers as unknown[]) ?? [])].reverse() });
  } catch (error) {
    console.error('Get blocked error:', error);
    res.status(500).json({ error: 'Failed to load blocked people' });
  }
}

/**
 * Block someone: they can't DM you or send you friend requests, any friendship or pending request
 * between you ends, and your app hides their messages. They aren't told.
 */
export async function blockUser(req: Request, res: Response): Promise<void> {
  const userId = req.user!.userId;
  const targetId = String(req.params.userId);
  if (!mongoose.isValidObjectId(targetId) || targetId === userId) {
    res.status(400).json({ error: "You can't block that account" });
    return;
  }
  try {
    if (!(await User.exists({ _id: targetId }))) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    await Promise.all([
      User.updateOne(
        { _id: userId },
        {
          $addToSet: { blockedUsers: targetId },
          $pull: { friends: targetId, 'friendRequests.incoming': targetId, 'friendRequests.outgoing': targetId },
        }
      ),
      User.updateOne(
        { _id: targetId },
        { $pull: { friends: userId, 'friendRequests.incoming': userId, 'friendRequests.outgoing': userId } }
      ),
    ]);
    emitToUser(targetId, 'friendListUpdate', { type: 'removed' });
    emitToUser(userId, 'friendListUpdate', { type: 'removed' });
    res.json({ ok: true });
  } catch (error) {
    console.error('Block user error:', error);
    res.status(500).json({ error: 'Failed to block' });
  }
}

export async function unblockUser(req: Request, res: Response): Promise<void> {
  try {
    await User.updateOne({ _id: req.user!.userId }, { $pull: { blockedUsers: String(req.params.userId) } });
    res.json({ ok: true });
  } catch (error) {
    console.error('Unblock user error:', error);
    res.status(500).json({ error: 'Failed to unblock' });
  }
}
