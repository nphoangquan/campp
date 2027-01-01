import { dmMessageSchema } from '../validators/server.validator';
import mongoose from 'mongoose';
import { Request, Response } from 'express';
import { Conversation } from '../models/Conversation';
import { DirectMessage } from '../models/DirectMessage';
import { User } from '../models/User';
import { announceDM } from '../socket/announce';
import { previewText, sendPush } from '../services/push';
import { dmRefusal } from '../utils/privacy';
import { contentRefusal } from '../utils/plus';
import { conversationBetween } from '../utils/conversation';

function mapInvisibleToOffline<T extends { _id?: unknown; status?: string }>(userId: string, arr: T[]): T[] {
  return arr.map((u) => {
    const id = String((u as { _id?: { toString?: () => string } })._id?.toString?.() ?? (u as { _id?: string })._id);
    if (id !== userId && (u as { status?: string }).status === 'invisible') {
      return { ...u, status: 'offline' };
    }
    return u;
  });
}

export async function getConversations(req: Request, res: Response): Promise<void> {
  const userId = req.user!.userId;

  try {
    const conversations = await Conversation.find({ participants: userId })
      .populate('participants', 'username displayName avatar banner status')
      .populate({
        path: 'lastMessage',
        select: 'content authorId createdAt deleted',
        populate: { path: 'authorId', select: 'displayName' },
      })
      .sort({ updatedAt: -1 })
      .lean();

    // Messages from the other person you haven't read yet, per conversation
    const counts = await DirectMessage.aggregate<{ _id: mongoose.Types.ObjectId; n: number }>([
      {
        $match: {
          conversationId: { $in: conversations.map((c) => c._id) },
          authorId: { $ne: new mongoose.Types.ObjectId(userId) },
          readBy: { $ne: new mongoose.Types.ObjectId(userId) },
          deleted: { $ne: true },
        },
      },
      { $group: { _id: '$conversationId', n: { $sum: 1 } } },
    ]);
    const unread = new Map(counts.map((c) => [String(c._id), c.n]));

    const mapped = conversations.map((c) => ({
      ...c,
      unreadCount: unread.get(String(c._id)) ?? 0,
      participants: mapInvisibleToOffline(
        userId,
        (c as { participants: Array<{ _id?: unknown; status?: string }> }).participants
      ),
    }));

    res.json({ conversations: mapped });
  } catch (error) {
    console.error('Get conversations error:', error);
    res.status(500).json({ error: 'Failed to get conversations' });
  }
}

export async function getOrCreateConversation(req: Request, res: Response): Promise<void> {
  const userId = req.user!.userId;
  const { targetId } = req.params as Record<string, string>;

  try {
    const targetUser = await User.findById(targetId);
    if (!targetUser) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    let conversation = await Conversation.findOne({
      participants: { $all: [userId, targetId], $size: 2 },
    })
      .populate('participants', 'username displayName avatar banner status')
      .lean();

    if (!conversation) {
      // An existing conversation stays readable; starting a new one follows their privacy and blocks
      const refusal = await dmRefusal(userId, targetId);
      if (refusal) {
        res.status(403).json({ error: refusal });
        return;
      }
      conversation = await Conversation.findById(await conversationBetween(userId, targetId))
        .populate('participants', 'username displayName avatar banner status')
        .lean();
    }

    if (conversation) {
      const mapped = {
        ...conversation,
        participants: mapInvisibleToOffline(
          userId,
          (conversation as { participants: Array<{ _id?: unknown; status?: string }> }).participants
        ),
      };
      res.json({ conversation: mapped });
    } else {
      res.json({ conversation });
    }
  } catch (error) {
    console.error('Get/create conversation error:', error);
    res.status(500).json({ error: 'Failed to get conversation' });
  }
}

export async function getDirectMessages(req: Request, res: Response): Promise<void> {
  const userId = req.user!.userId;
  const { conversationId } = req.params as Record<string, string>;
  const before = req.query.before as string;

  const beforeId =
    before && mongoose.Types.ObjectId.isValid(before) && String(new mongoose.Types.ObjectId(before)) === before
      ? new mongoose.Types.ObjectId(before)
      : null;

  try {
    const conversation = await Conversation.findById(conversationId);
    if (!conversation) {
      res.status(404).json({ error: 'Conversation not found' });
      return;
    }

    const isParticipant = conversation.participants.some((p) => p.toString() === userId);
    if (!isParticipant) {
      res.status(403).json({ error: 'Not a participant' });
      return;
    }

    const query: Record<string, unknown> = { conversationId };
    if (beforeId) query._id = { $lt: beforeId };

    const messages = await DirectMessage.find(query)
      .sort({ _id: -1 })
      .limit(50)
      .populate('authorId', 'username displayName avatar banner status')
      .lean();

    const mapped = (messages as Array<{ authorId?: { _id?: unknown; status?: string } }>).map((m) => {
      const author = m.authorId as { _id?: unknown; status?: string } | undefined;
      if (author && String(author._id) !== userId && author.status === 'invisible') {
        return { ...m, authorId: { ...author, status: 'offline' } };
      }
      return m;
    });

    res.json({ messages: [...mapped].reverse() });
  } catch (error) {
    console.error('Get DMs error:', error);
    res.status(500).json({ error: 'Failed to get messages' });
  }
}

export async function sendDirectMessage(req: Request, res: Response): Promise<void> {
  const userId = req.user!.userId;
  const { conversationId } = req.params as Record<string, string>;
  const parsed = dmMessageSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0].message });
    return;
  }
  const { content, attachments } = parsed.data;

  try {
    const conversation = await Conversation.findById(conversationId);
    if (!conversation) {
      res.status(404).json({ error: 'Conversation not found' });
      return;
    }

    const isParticipant = conversation.participants.some((p) => p.toString() === userId);
    if (!isParticipant) {
      res.status(403).json({ error: 'Not a participant' });
      return;
    }

    const hasContent = content && content.trim().length > 0;
    const hasAttachments = attachments && attachments.length > 0;
    if (!hasContent && !hasAttachments) {
      res.status(400).json({ error: 'Message content or attachments required' });
      return;
    }
    const other = conversation.participants.map(String).find((p) => p !== userId);
    const blocked = other ? await dmRefusal(userId, other) : null;
    const refusal = blocked ? { error: blocked } : await contentRefusal(userId, content ?? '', null);
    if (refusal) {
      res.status(403).json(refusal);
      return;
    }

    const messageData: Record<string, unknown> = {
      conversationId,
      authorId: userId,
      content: content?.trim() || '',
    };

    if (hasAttachments) {
      messageData.attachments = attachments;
    }

    const message = await DirectMessage.create(messageData);

    conversation.lastMessage = message._id as any;
    await conversation.save();

    const populated = await DirectMessage.findById(message._id).populate(
      'authorId',
      'username displayName avatar banner status'
    );

    // Same as sending over the socket: the open chat updates live, and closed devices get a push
    announceDM(conversation, populated);

    // The other side gets a push on devices where they turned it on, if Camp isn't open
    const author = populated?.authorId as unknown as { displayName?: string; username?: string } | undefined;
    void sendPush(
      conversation.participants.map(String).filter((id) => id !== userId),
      {
        title: author?.displayName || author?.username || 'New message',
        body: previewText(message.content),
        url: `/channels/@me/${conversation._id}`,
        tag: `dm:${conversation._id}`,
      }
    );

    res.status(201).json({ message: populated });
  } catch (error) {
    console.error('Send DM error:', error);
    res.status(500).json({ error: 'Failed to send message' });
  }
}
