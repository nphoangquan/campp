import { dmMessageSchema } from '../../validators/server.validator';
import { Server, Socket } from 'socket.io';
import { Conversation } from '../../models/Conversation';
import { DirectMessage } from '../../models/DirectMessage';
import { previewText, sendPush } from '../../services/push';
import { dmRefusal } from '../../utils/privacy';

const MESSAGE_RATE_LIMIT = 5;
const MESSAGE_RATE_WINDOW_MS = 5000;
const dmRateMap = new Map<string, { count: number; resetAt: number }>();

function checkDMRateLimit(userId: string): boolean {
  const now = Date.now();
  const entry = dmRateMap.get(userId);
  if (!entry || now >= entry.resetAt) {
    dmRateMap.set(userId, { count: 1, resetAt: now + MESSAGE_RATE_WINDOW_MS });
    return true;
  }
  entry.count++;
  return entry.count <= MESSAGE_RATE_LIMIT;
}

export function registerDMHandlers(io: Server, socket: Socket, userId: string): void {
  // Only the two people in a conversation get its live messages.
  socket.on('joinDM', async (conversationId: string) => {
    try {
      const conv = await Conversation.findById(conversationId).select('participants');
      if (conv?.participants.some((p) => p.toString() === userId)) socket.join(`dm:${conversationId}`);
    } catch {
      /* bad id: ignore */
    }
  });

  /** Add or remove your reaction on a DM. Server emoji (`<:name:id>`) aren't used in DMs. */
  socket.on(
    'toggleDMReaction',
    async (
      data: { messageId: string; emoji: string },
      callback?: (res: { success: boolean; error?: string }) => void
    ) => {
      try {
        const emoji = typeof data?.emoji === 'string' ? data.emoji : '';
        if (!emoji || emoji.length > 64 || emoji.startsWith('<')) {
          callback?.({ success: false, error: 'Invalid emoji' });
          return;
        }
        const message = await DirectMessage.findById(data.messageId);
        if (!message || message.deleted) {
          callback?.({ success: false, error: 'Message not found' });
          return;
        }
        const conv = await Conversation.findById(message.conversationId).select('participants');
        if (!conv?.participants.some((p) => p.toString() === userId)) {
          callback?.({ success: false, error: 'Not a participant' });
          return;
        }

        const existing = message.reactions.find((r) => r.emoji === emoji);
        if (existing) {
          const i = existing.users.findIndex((u) => u.toString() === userId);
          if (i >= 0) existing.users.splice(i, 1);
          else existing.users.push(userId as any);
          if (existing.users.length === 0) message.reactions = message.reactions.filter((r) => r.emoji !== emoji);
        } else {
          if (message.reactions.length >= 20) {
            callback?.({ success: false, error: 'This message has too many reactions' });
            return;
          }
          message.reactions.push({ emoji, users: [userId as any] });
        }
        message.markModified('reactions');
        await message.save();

        io.to(`dm:${message.conversationId}`).emit('dmReactionUpdated', {
          messageId: String(message._id),
          conversationId: String(message.conversationId),
          reactions: message.reactions.map((r) => ({ emoji: r.emoji, users: r.users.map(String) })),
        });
        callback?.({ success: true });
      } catch (error) {
        console.error('toggleDMReaction error:', error);
        callback?.({ success: false, error: 'Failed to react' });
      }
    }
  );

  socket.on('leaveDM', (conversationId: string) => {
    socket.leave(`dm:${conversationId}`);
  });

  socket.on(
    'sendDM',
    async (
      data: {
        conversationId: string;
        content: string;
        attachments?: { url: string; type: string; name: string; size: number; spoiler?: boolean }[];
      },
      callback?: (res: { success: boolean; message?: unknown; error?: string }) => void
    ) => {
      try {
        if (!checkDMRateLimit(userId)) {
          callback?.({ success: false, error: 'Rate limit exceeded. Please slow down.' });
          return;
        }
        const parsed = dmMessageSchema.safeParse(data);
        if (!parsed.success) {
          callback?.({ success: false, error: parsed.error.issues[0].message });
          return;
        }
        data = { ...data, ...parsed.data };

        const conversation = await Conversation.findById(data.conversationId);
        if (!conversation) {
          callback?.({ success: false, error: 'Conversation not found' });
          return;
        }

        const isParticipant = conversation.participants.some((p) => p.toString() === userId);
        if (!isParticipant) {
          callback?.({ success: false, error: 'Not a participant' });
          return;
        }

        const hasContent = data.content && data.content.trim().length > 0;
        const hasAttachments = data.attachments && data.attachments.length > 0;
        if (!hasContent && !hasAttachments) {
          callback?.({ success: false, error: 'Message content or attachments required' });
          return;
        }
        const other = conversation.participants.map(String).find((p) => p !== userId);
        const refusal = other ? await dmRefusal(userId, other) : null;
        if (refusal) {
          callback?.({ success: false, error: refusal });
          return;
        }

        const messageData: Record<string, unknown> = {
          conversationId: data.conversationId,
          authorId: userId,
          content: data.content?.trim() || '',
        };
        if (hasAttachments) messageData.attachments = data.attachments;

        const message = await DirectMessage.create(messageData);
        conversation.lastMessage = message._id as any;
        await conversation.save();

        const populated = await DirectMessage.findById(message._id).populate(
          'authorId',
          'username displayName avatar banner status'
        );

        io.to(`dm:${data.conversationId}`).emit('dmReceived', populated);
        callback?.({ success: true, message: populated });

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
      } catch (error) {
        console.error('Socket sendDM error:', error);
        callback?.({ success: false, error: 'Failed to send DM' });
      }
    }
  );

  socket.on('dmTypingStart', (conversationId: string) => {
    const room = `dm:${conversationId}`;
    if (socket.rooms.has(room)) socket.to(room).emit('dmTypingStart', { conversationId, userId });
  });

  socket.on('markDMRead', async (conversationId: string) => {
    try {
      // only for people in the conversation; the room check is quick, the lookup covers a
      // markDMRead that arrives before the joinDM that precedes it has finished
      if (!socket.rooms.has(`dm:${conversationId}`)) {
        const conv = await Conversation.findById(conversationId).select('participants');
        if (!conv?.participants.some((p) => p.toString() === userId)) return;
      }
      await DirectMessage.updateMany(
        {
          conversationId,
          authorId: { $ne: userId },
          readBy: { $nin: [userId] },
        },
        { $addToSet: { readBy: userId } }
      );
      socket.to(`dm:${conversationId}`).emit('dmRead', { conversationId, userId });
    } catch (error) {
      console.error('markDMRead error:', error);
    }
  });
}
