import { Request, Response } from 'express';
import { canUsePicture, HEX_COLOR, PICTURE_ERROR } from '../utils/pictureRef';
import bcrypt from 'bcrypt';
import mongoose from 'mongoose';
import { User, usernameTaken } from '../models/User';
import { Server as ServerModel } from '../models/Server';
import { updateProfileSchema, updatePasswordSchema } from '../validators/user.validator';
import { z } from 'zod';
import { Channel } from '../models/Channel';
import { fold, KEYWORDS_MAX, validTime, validTimeZone } from '../utils/notifyPrefs';
import { clearTries, takeTry, TOO_MANY_TRIES } from '../utils/tries';

export async function updateProfile(req: Request, res: Response): Promise<void> {
  const userId = req.user!.userId;

  const result = updateProfileSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: result.error.issues[0].message });
    return;
  }

  try {
    const user = await User.findById(userId);
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const updates: Record<string, unknown> = {};
    if (result.data.username !== undefined) {
      const existing = await usernameTaken(result.data.username, userId);
      if (existing) {
        res.status(409).json({ error: 'This username is already taken' });
        return;
      }
      updates.username = result.data.username;
    }
    if (result.data.displayName !== undefined) updates.displayName = result.data.displayName;
    const { avatar, banner } = result.data;
    if (avatar !== undefined) {
      if (!(await canUsePicture(avatar, userId, ['avatar'], user.avatar))) {
        res.status(400).json({ error: PICTURE_ERROR });
        return;
      }
      updates.avatar = avatar;
    }
    if (banner !== undefined) {
      if (!HEX_COLOR.test(banner) && !(await canUsePicture(banner, userId, ['banner'], user.banner))) {
        res.status(400).json({ error: PICTURE_ERROR });
        return;
      }
      updates.banner = banner;
    }
    if (result.data.activityStatus !== undefined) updates.activityStatus = result.data.activityStatus;

    const updated = await User.findByIdAndUpdate(userId, updates, { returnDocument: 'after' });
    if (!updated) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const userObj = updated.toJSON();
    if (!userObj.mutedServers) userObj.mutedServers = [];
    res.json({ user: userObj });
  } catch (error) {
    console.error('Update profile error:', error);
    res.status(500).json({ error: 'Failed to update profile' });
  }
}

export async function updatePassword(req: Request, res: Response): Promise<void> {
  const userId = req.user!.userId;

  const result = updatePasswordSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: result.error.issues[0].message });
    return;
  }

  try {
    const user = await User.findById(userId);
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const key = `password:${userId}`;
    if (!takeTry(key, 10)) {
      res.status(429).json({ error: TOO_MANY_TRIES });
      return;
    }
    const isMatch = await user.comparePassword(result.data.currentPassword);
    if (!isMatch) {
      res.status(401).json({ error: 'Current password is incorrect' });
      return;
    }
    clearTries(key);

    const passwordHash = await bcrypt.hash(result.data.newPassword, 12);
    await User.findByIdAndUpdate(userId, {
      passwordHash,
      $inc: { tokenVersion: 1 },
    });

    res.json({ message: 'Password updated successfully' });
  } catch (error) {
    console.error('Update password error:', error);
    res.status(500).json({ error: 'Failed to update password' });
  }
}

export async function toggleMuteServer(req: Request, res: Response): Promise<void> {
  const userId = req.user!.userId;
  const serverId = typeof req.params.serverId === 'string' ? req.params.serverId : req.params.serverId?.[0];
  if (!serverId) {
    res.status(400).json({ error: 'Server ID required' });
    return;
  }

  try {
    const server = await ServerModel.findById(serverId);
    if (!server) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }
    const isMember = server.members.some((m) => m.userId.toString() === userId);
    if (!isMember) {
      res.status(403).json({ error: 'You are not a member of this server' });
      return;
    }

    const user = await User.findById(userId);
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const sid = new mongoose.Types.ObjectId(serverId);
    const muted = (user.mutedServers || []).map((id) => id.toString());
    const isMuted = muted.includes(serverId);

    if (isMuted) {
      await User.findByIdAndUpdate(userId, { $pull: { mutedServers: sid } });
      // unmuting brings a "nothing" level back to the default too
      await User.updateOne(
        { _id: userId, 'notificationPrefs.servers': { $elemMatch: { serverId: sid, level: 'nothing' } } },
        { $set: { 'notificationPrefs.servers.$.level': 'mentions' } }
      );
    } else {
      await User.findByIdAndUpdate(userId, { $addToSet: { mutedServers: sid } });
    }

    const updated = await User.findById(userId).select('mutedServers').lean();
    const mutedServers = (updated?.mutedServers ?? []).map((id: mongoose.Types.ObjectId) => id.toString());
    res.json({ muted: !isMuted, mutedServers });
  } catch (error) {
    console.error('Toggle mute server error:', error);
    res.status(500).json({ error: 'Failed to update notification settings' });
  }
}

export async function getMutedServers(req: Request, res: Response): Promise<void> {
  const userId = req.user!.userId;

  try {
    const user = await User.findById(userId).select('mutedServers').lean();
    const mutedServers = (user?.mutedServers ?? []).map((id: mongoose.Types.ObjectId) => id.toString());
    res.json({ mutedServers });
  } catch (error) {
    console.error('Get muted servers error:', error);
    res.status(500).json({ error: 'Failed to load settings' });
  }
}

export async function updatePrivacySettings(req: Request, res: Response): Promise<void> {
  const userId = req.user!.userId;
  const { allowDMs, allowFriendRequests } = req.body;

  try {
    const updates: Record<string, unknown> = {};
    if (typeof allowDMs === 'boolean') updates.allowDMs = allowDMs;
    if (['everyone', 'friends_of_friends', 'none'].includes(allowFriendRequests)) {
      updates.allowFriendRequests = allowFriendRequests;
    }

    if (Object.keys(updates).length === 0) {
      res.status(400).json({ error: 'No valid privacy settings provided' });
      return;
    }

    const updated = await User.findByIdAndUpdate(userId, updates, { returnDocument: 'after' });
    if (!updated) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    res.json({
      allowDMs: updated.allowDMs,
      allowFriendRequests: updated.allowFriendRequests,
    });
  } catch (error) {
    console.error('Update privacy settings error:', error);
    res.status(500).json({ error: 'Failed to update privacy settings' });
  }
}

export async function updateNotificationSettings(req: Request, res: Response): Promise<void> {
  const userId = req.user!.userId;
  const { notificationSound, desktopNotifications } = req.body;

  try {
    const updates: Record<string, unknown> = {};
    if (typeof notificationSound === 'boolean') updates.notificationSound = notificationSound;
    if (typeof desktopNotifications === 'boolean') updates.desktopNotifications = desktopNotifications;

    if (Object.keys(updates).length === 0) {
      res.status(400).json({ error: 'No valid notification settings provided' });
      return;
    }

    const updated = await User.findByIdAndUpdate(userId, updates, { returnDocument: 'after' });
    if (!updated) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    res.json({
      notificationSound: updated.notificationSound,
      desktopNotifications: updated.desktopNotifications,
    });
  } catch (error) {
    console.error('Update notification settings error:', error);
    res.status(500).json({ error: 'Failed to update notification settings' });
  }
}

const LEVELS = ['all', 'mentions', 'nothing'] as const;
const prefsSchema = z.object({
  server: z
    .object({
      serverId: z.string().refine((v) => mongoose.isValidObjectId(v), 'Invalid server'),
      level: z.enum(LEVELS).optional(),
      suppressEveryone: z.boolean().optional(),
    })
    .optional(),
  channel: z
    .object({
      channelId: z.string().refine((v) => mongoose.isValidObjectId(v), 'Invalid channel'),
      level: z.enum([...LEVELS, 'default']),
    })
    .optional(),
  keywords: z
    .array(z.string().trim().min(2, 'Keywords need at least 2 characters').max(40, 'Keep keywords under 40 characters'))
    .max(KEYWORDS_MAX, `Up to ${KEYWORDS_MAX} keywords`)
    .optional(),
  quietHours: z
    .object({
      enabled: z.boolean(),
      start: z.string().refine(validTime, 'Use HH:mm'),
      end: z.string().refine(validTime, 'Use HH:mm'),
      timeZone: z.string().refine(validTimeZone, 'Unknown time zone'),
    })
    .optional(),
});

/**
 * Fine-grained notifications: a level per server ("all" / "mentions" / "nothing", where
 * "nothing" is the same as muting the server) and per channel (or "default" to follow the
 * server), keywords that notify like a mention, and quiet hours with no pop-ups.
 */
export async function updateNotificationPrefs(req: Request, res: Response): Promise<void> {
  const userId = req.user!.userId;
  const parsed = prefsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0].message });
    return;
  }
  const body = parsed.data;
  try {
    const user = await User.findById(userId);
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    const prefs = user.notificationPrefs;
    const inServer = (id: string) => user.servers.some((s) => String(s) === id);

    if (body.server) {
      const { serverId, level, suppressEveryone } = body.server;
      if (!inServer(serverId)) {
        res.status(403).json({ error: 'You are not in that server' });
        return;
      }
      let entry = prefs.servers.find((s) => String(s.serverId) === serverId);
      if (!entry) {
        prefs.servers.push({
          serverId: new mongoose.Types.ObjectId(serverId),
          level: 'mentions',
          suppressEveryone: false,
        });
        entry = prefs.servers[prefs.servers.length - 1];
      }
      if (level) {
        entry.level = level;
        // "nothing" is muting the server: keep mutedServers (used across the app) in step
        const muted = user.mutedServers.filter((s) => String(s) !== serverId);
        if (level === 'nothing') muted.push(new mongoose.Types.ObjectId(serverId));
        user.mutedServers = muted;
      }
      if (suppressEveryone !== undefined) entry.suppressEveryone = suppressEveryone;
    }

    if (body.channel) {
      const { channelId, level } = body.channel;
      const channel = await Channel.findById(channelId).select('serverId');
      if (!channel || !inServer(String(channel.serverId))) {
        res.status(404).json({ error: 'Channel not found' });
        return;
      }
      prefs.channels = prefs.channels.filter((c) => String(c.channelId) !== channelId);
      if (level !== 'default') prefs.channels.push({ channelId: channel._id, level });
    }

    if (body.keywords) {
      const seen = new Set<string>();
      prefs.keywords = body.keywords.filter((k) => {
        const f = fold(k);
        if (seen.has(f)) return false;
        seen.add(f);
        return true;
      });
    }
    if (body.quietHours) prefs.quietHours = body.quietHours;

    user.markModified('notificationPrefs');
    await user.save();
    res.json({ notificationPrefs: user.notificationPrefs, mutedServers: user.mutedServers });
  } catch (error) {
    console.error('Update notification prefs error:', error);
    res.status(500).json({ error: 'Failed to save notification settings' });
  }
}
