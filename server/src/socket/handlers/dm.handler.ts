import { dmMessageSchema } from '../../validators/server.validator';
import { sendWait, slowDownMessage } from '../../utils/sendRate';
import { Server, Socket } from 'socket.io';
import { Conversation } from '../../models/Conversation';
import { DirectMessage } from '../../models/DirectMessage';
import { previewText, sendPush } from '../../services/push';
import { dmRefusal } from '../../utils/privacy';
import { contentRefusal } from '../../utils/plus';
import { announceDM } from '../announce';
import { toggleReactionOn } from '../../utils/reactions';
import { alreadySent, saveOnce } from '../../utils/sendOnce';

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

  /** Add or remove your reaction on a DM. Server emoji (`<:name:id>`) need Camp Plus here. */
  socket.on(
    'toggleDMReaction',
    async (
      data: { messageId: string; emoji: string },
      callback?: (res: { success: boolean; error?: string }) => void
    ) => {
      try {
        const emoji = typeof data?.emoji === 'string' ? data.emoji : '';
        if (!emoji || emoji.length > 64) {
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

        // taking your own reaction back is always allowed, even after Plus ends
        const removing = message.reactions.some(
          (r) => r.emoji === emoji && r.users.some((u) => u.toString() === userId)
        );
        const notAllowed = emoji.startsWith('<') && !removing ? await contentRefusal(userId, emoji, null) : null;
        if (notAllowed) {
          callback?.({ success: false, ...notAllowed });
          return;
        }
        const result = await toggleReactionOn(DirectMessage, message._id, userId, emoji);
        if (!result || result === 'full') {
          callback?.({
            success: false,
            error: result ? 'This message has too many reactions' : 'Message not found',
          });
          return;
        }

        io.to(`dm:${message.conversationId}`).emit('dmReactionUpdated', {
          messageId: String(message._id),
          conversationId: String(message.conversationId),
          reactions: result.reactions,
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
        nonce?: string;
      },
      callback?: (res: { success: boolean; message?: unknown; error?: string }) => void
    ) => {
      /** An earlier attempt saved it, maybe without telling anyone: finish that and answer */
      const deliverAgain = async (id: unknown) => {
        const message = await DirectMessage.findById(id).populate(
          'authorId',
          'username displayName avatar banner status'
        );
        if (message && !message.deleted) {
          const conversation = await Conversation.findByIdAndUpdate(message.conversationId, {
            $max: { lastMessage: message._id },
          });
          if (conversation) announceDM(conversation, message);
        }
        callback?.({ success: true, message });
      };
      try {
        const parsed = dmMessageSchema.safeParse(data);
        if (!parsed.success) {
          callback?.({ success: false, error: parsed.error.issues[0].message });
          return;
        }
        data = { ...data, ...parsed.data };
        const sent = await alreadySent(DirectMessage, userId, data.nonce);
        if (sent) return await deliverAgain(sent);

        const tooFast = await sendWait(`dm:${userId}`);
        if (tooFast) {
          callback?.({ success: false, error: slowDownMessage(tooFast), retryAfter: tooFast, tooFast: true } as never);
          return;
        }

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
        const blocked = other ? await dmRefusal(userId, other) : null;
        const refusal = blocked ? { error: blocked } : await contentRefusal(userId, data.content ?? '', null);
        if (refusal) {
          callback?.({ success: false, ...refusal });
          return;
        }

        const messageData: Record<string, unknown> = {
          conversationId: data.conversationId,
          authorId: userId,
          content: data.content?.trim() || '',
          nonce: data.nonce,
        };
        if (hasAttachments) messageData.attachments = data.attachments;

        const { id, again } = await saveOnce(DirectMessage, messageData);
        if (again) return await deliverAgain(id);
        conversation.lastMessage = id as any;
        await conversation.save();

        const populated = await DirectMessage.findById(id).populate(
          'authorId',
          'username displayName avatar banner status'
        );

        announceDM(conversation, populated);
        callback?.({ success: true, message: populated });

        // The other side gets a push on devices where they turned it on, if Camp isn't open
        const author = populated?.authorId as unknown as { displayName?: string; username?: string } | undefined;
        void sendPush(
          conversation.participants.map(String).filter((id) => id !== userId),
          {
            title: author?.displayName || author?.username || 'New message',
            body: previewText(String(messageData.content)),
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
