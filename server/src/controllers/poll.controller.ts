import { Request, Response } from 'express';
import { enforceAutomod } from '../utils/automod';
import mongoose from 'mongoose';
import { z } from 'zod';
import { Message } from '../models/Message';
import { Channel } from '../models/Channel';
import { Server } from '../models/Server';
import { getMemberChannelPermissions, hasChannelPermission } from '../utils/channelPermission';
import { Permissions } from '../utils/permissions';
import { slowModeMessage, slowModeWait } from '../utils/slowMode';
import { getIO } from '../socket';
import { announceMessage } from '../socket/announce';

/** How long a poll can run (hours). */
export const POLL_DURATIONS = [1, 4, 8, 24, 72, 168] as const;
export const POLL_MAX_OPTIONS = 10;

const createSchema = z.object({
  question: z.string().trim().min(1, 'Ask a question').max(300),
  options: z
    .array(z.string().trim().min(1, 'Options can’t be empty').max(55))
    .min(2, 'Add at least two options')
    .max(POLL_MAX_OPTIONS, `Up to ${POLL_MAX_OPTIONS} options`)
    .refine((o) => new Set(o.map((x) => x.toLowerCase())).size === o.length, 'Each option must be different'),
  allowMultiple: z.boolean().optional(),
  durationHours: z
    .number()
    .refine((h) => (POLL_DURATIONS as readonly number[]).includes(h), 'Pick one of the offered durations'),
});

const populateMessage = (id: unknown) =>
  Message.findById(id)
    .populate('authorId', 'username displayName avatar banner status')
    .populate({
      path: 'replyTo',
      select: 'content authorId deleted',
      populate: { path: 'authorId', select: 'username displayName' },
    });

/** Loads a message's channel + server and the caller's permissions there (null if not visible). */
async function access(messageOrChannel: { channelId: unknown } | null, userId: string) {
  if (!messageOrChannel) return null;
  const channel = await Channel.findById(messageOrChannel.channelId);
  const server = channel ? await Server.findById(channel.serverId) : null;
  if (!channel || !server || !server.members.some((m) => String(m.userId) === userId)) return null;
  const perms = await getMemberChannelPermissions(userId, channel, server);
  if (!hasChannelPermission(perms, Permissions.READ_MESSAGES)) return null;
  return { channel, server, perms };
}

/** POST /channels/:channelId/polls: a message whose body is a poll. */
export async function createPoll(req: Request, res: Response): Promise<void> {
  const userId = req.user!.userId;
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0].message });
    return;
  }
  try {
    const ctx = mongoose.isValidObjectId(req.params.channelId)
      ? await access({ channelId: req.params.channelId }, userId)
      : null;
    if (!ctx || ctx.channel.type !== 'text') {
      res.status(404).json({ error: 'Channel not found' });
      return;
    }
    if (!hasChannelPermission(ctx.perms, Permissions.SEND_MESSAGES)) {
      res.status(403).json({ error: 'You do not have permission to send messages in this channel' });
      return;
    }
    const wait = await slowModeWait(ctx.channel, userId, ctx.perms);
    if (wait > 0) {
      res.status(429).json({ error: slowModeMessage(wait), retryAfter: wait });
      return;
    }
    const { question, options, allowMultiple, durationHours } = parsed.data;
    const blocked = await enforceAutomod(ctx.server, ctx.channel, userId, [question, ...options].join(' '));
    if (blocked) {
      res.status(422).json({ error: blocked, automod: true });
      return;
    }
    const message = await Message.create({
      content: question, // keeps search, previews and notifications meaningful
      authorId: userId,
      channelId: ctx.channel._id,
      serverId: ctx.server._id,
      type: 'poll',
      poll: {
        question,
        options: options.map((text) => ({ text, votes: [] })),
        allowMultiple: !!allowMultiple,
        endsAt: new Date(Date.now() + durationHours * 3600 * 1000),
      },
    });
    const populated = await populateMessage(message._id);
    announceMessage(populated);
    res.status(201).json({ message: populated });
  } catch (error) {
    console.error('Create poll error:', error);
    res.status(500).json({ error: 'Failed to create the poll' });
  }
}

/** POST /channels/messages/:messageId/poll/vote { optionIds }: replaces your vote; [] removes it. */
export async function votePoll(req: Request, res: Response): Promise<void> {
  const userId = req.user!.userId;
  const optionIds: unknown = req.body?.optionIds;
  if (!Array.isArray(optionIds) || !optionIds.every((id) => typeof id === 'string')) {
    res.status(400).json({ error: 'optionIds must be a list' });
    return;
  }
  try {
    const message = mongoose.isValidObjectId(req.params.messageId)
      ? await Message.findById(req.params.messageId)
      : null;
    if (!message?.poll || message.deleted || !(await access(message, userId))) {
      res.status(404).json({ error: 'Poll not found' });
      return;
    }
    if (message.poll.endsAt.getTime() <= Date.now()) {
      res.status(400).json({ error: 'This poll has ended' });
      return;
    }
    const valid = new Set(message.poll.options.map((o) => String(o._id)));
    const chosen = [...new Set(optionIds as string[])];
    if (chosen.some((id) => !valid.has(id)) || (!message.poll.allowMultiple && chosen.length > 1)) {
      res.status(400).json({ error: message.poll.allowMultiple ? 'Unknown option' : 'Pick one option' });
      return;
    }
    // Atomic: drop this person from every option, then add them to the chosen ones
    const uid = new mongoose.Types.ObjectId(userId);
    await Message.updateOne({ _id: message._id }, { $pull: { 'poll.options.$[].votes': uid } });
    if (chosen.length) {
      await Message.updateOne(
        { _id: message._id },
        { $addToSet: { 'poll.options.$[o].votes': uid } },
        { arrayFilters: [{ 'o._id': { $in: chosen.map((id) => new mongoose.Types.ObjectId(id)) } }] }
      );
    }
    const populated = await populateMessage(message._id);
    getIO()?.to(`channel:${message.channelId}`).emit('messageUpdated', populated);
    res.json({ message: populated });
  } catch (error) {
    console.error('Vote poll error:', error);
    res.status(500).json({ error: 'Failed to vote' });
  }
}

/** POST /channels/messages/:messageId/poll/end: the author (or Manage Messages) closes it early. */
export async function endPoll(req: Request, res: Response): Promise<void> {
  const userId = req.user!.userId;
  try {
    const message = mongoose.isValidObjectId(req.params.messageId)
      ? await Message.findById(req.params.messageId)
      : null;
    const ctx = message?.poll && !message.deleted ? await access(message, userId) : null;
    if (!message?.poll || !ctx) {
      res.status(404).json({ error: 'Poll not found' });
      return;
    }
    if (String(message.authorId) !== userId && !hasChannelPermission(ctx.perms, Permissions.MANAGE_MESSAGES)) {
      res.status(403).json({ error: 'Only the person who made the poll or a moderator can end it' });
      return;
    }
    if (message.poll.endsAt.getTime() > Date.now()) {
      await Message.updateOne({ _id: message._id }, { 'poll.endsAt': new Date() });
    }
    const populated = await populateMessage(message._id);
    getIO()?.to(`channel:${message.channelId}`).emit('messageUpdated', populated);
    res.json({ message: populated });
  } catch (error) {
    console.error('End poll error:', error);
    res.status(500).json({ error: 'Failed to end the poll' });
  }
}
