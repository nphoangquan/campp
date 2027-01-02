import { Server, Socket } from 'socket.io';
import { notifyReaction } from '../../services/notification.service';
import { sendWait, slowDownMessage } from '../../utils/sendRate';
import { enforceAutomod } from '../../utils/automod';
import { Message } from '../../models/Message';
import { Channel } from '../../models/Channel';
import { Server as ServerModel, type IServer } from '../../models/Server';
import { getMemberChannelPermissions, hasChannelPermission } from '../../utils/channelPermission';
import { Permissions } from '../../utils/permissions';
import { resolveMentions, createMentionNotifications } from '../../services/notification.service';
import { applyEdit } from '../../utils/editHistory';
import { slowModeMessage, slowModeWait } from '../../utils/slowMode';
import { noteThreadMessage } from '../../controllers/thread.controller';
import { socketMessageSchema } from '../../validators/server.validator';
import { softDeleteMessage } from '../../utils/softDelete';
import { contentRefusal } from '../../utils/plus';
import { toggleReactionOn } from '../../utils/reactions';
import { alreadySent, saveOnce } from '../../utils/sendOnce';
import { announceMessage } from '../announce';

export function registerMessageHandlers(io: Server, socket: Socket, userId: string): void {
  socket.on(
    'sendMessage',
    async (
      data: {
        channelId: string;
        content: string;
        replyTo?: string;
        attachments?: { url: string; type: string; name: string; size: number; spoiler?: boolean }[];
        nonce?: string;
      },
      callback?: (res: { success: boolean; message?: unknown; error?: string }) => void
    ) => {
      /** Show a saved message and answer. `again`: an earlier attempt saved it, maybe without telling anyone */
      const deliver = async (id: unknown, again: boolean) => {
        const populated = await Message.findById(id)
          .populate('authorId', 'username displayName avatar banner status')
          .populate({
            path: 'replyTo',
            select: 'content authorId deleted',
            populate: { path: 'authorId', select: 'username displayName' },
          });
        if (!again) announceMessage(populated);
        // no unread badge the second time; an app that has the message already ignores it
        else if (populated && !populated.deleted)
          io.to(`channel:${populated.channelId}`).emit('messageReceived', populated);
        callback?.({ success: true, message: populated });
      };
      try {
        const parsed = socketMessageSchema.safeParse(data);
        if (!parsed.success) {
          callback?.({ success: false, error: parsed.error.issues[0].message });
          return;
        }
        data = parsed.data;
        const sent = await alreadySent(Message, userId, data.nonce);
        if (sent) return await deliver(sent, true);

        const tooFast = await sendWait(`msg:${userId}`);
        if (tooFast) {
          callback?.({ success: false, error: slowDownMessage(tooFast), retryAfter: tooFast, tooFast: true } as never);
          return;
        }

        const channel = await Channel.findById(data.channelId);
        if (!channel) {
          callback?.({ success: false, error: 'Channel not found' });
          return;
        }

        const server = await ServerModel.findById(channel.serverId).lean<IServer>();
        if (!server) {
          callback?.({ success: false, error: 'Server not found' });
          return;
        }

        const isMember = server.members.some((m) => m.userId.toString() === userId);
        if (!isMember) {
          callback?.({ success: false, error: 'Not a member' });
          return;
        }

        const perms = await getMemberChannelPermissions(userId, channel, server);
        if (!hasChannelPermission(perms, Permissions.SEND_MESSAGES)) {
          callback?.({ success: false, error: 'No permission to send in this channel' });
          return;
        }
        if (data.attachments?.length && !hasChannelPermission(perms, Permissions.ATTACH_FILES)) {
          callback?.({ success: false, error: "You can't attach files in this channel" });
          return;
        }
        const wait = await slowModeWait(channel, userId, perms);
        if (wait > 0) {
          callback?.({ success: false, error: slowModeMessage(wait), retryAfter: wait } as never);
          return;
        }
        const blocked = await enforceAutomod(server, channel, userId, data.content ?? '');
        if (blocked) {
          callback?.({ success: false, error: blocked, automod: true } as never);
          return;
        }

        const hasContent = data.content && data.content.trim().length > 0;
        const hasAttachments = data.attachments && data.attachments.length > 0;
        if (!hasContent && !hasAttachments) {
          callback?.({ success: false, error: 'Message content or attachments required' });
          return;
        }
        const tooMuch = hasContent ? await contentRefusal(userId, data.content!, String(channel.serverId)) : null;
        if (tooMuch) {
          callback?.({ success: false, ...tooMuch });
          return;
        }

        const content = (data.content?.trim() || '') as string;
        const { mentionIds, everyoneIds, hereIds } = await resolveMentions(content, channel.serverId, userId);
        const allMentions = [...mentionIds, ...everyoneIds, ...hereIds];

        const messageData: Record<string, unknown> = {
          content,
          authorId: userId,
          channelId: data.channelId,
          serverId: channel.serverId,
          type: 'default',
          mentions: allMentions,
          nonce: data.nonce,
        };

        if (data.replyTo) {
          const replyMsg = await Message.findById(data.replyTo);
          if (replyMsg && replyMsg.channelId.toString() === data.channelId) {
            messageData.type = 'reply';
            messageData.replyTo = data.replyTo;
          }
        }

        if (data.attachments && data.attachments.length > 0) {
          messageData.attachments = data.attachments;
        }

        const { id, again } = await saveOnce(Message, messageData);
        if (again) return await deliver(id, true);
        createMentionNotifications(id, channel._id, channel.serverId, userId, content).catch((err) =>
          console.error('createMentionNotifications error:', err)
        );
        await deliver(id, false);
        void noteThreadMessage(channel);
      } catch (error) {
        console.error('Socket sendMessage error:', error);
        callback?.({ success: false, error: 'Failed to send message' });
      }
    }
  );

  socket.on(
    'editMessage',
    async (
      data: { messageId: string; content: string },
      callback?: (res: { success: boolean; error?: string }) => void
    ) => {
      try {
        const message = await Message.findById(data.messageId);
        if (!message || message.deleted) {
          callback?.({ success: false, error: 'Message not found' });
          return;
        }
        if (message.authorId.toString() !== userId) {
          callback?.({ success: false, error: 'Not authorized' });
          return;
        }

        const channel = await Channel.findById(message.channelId);
        const server = await ServerModel.findById(message.serverId);
        if (channel && server) {
          const perms = await getMemberChannelPermissions(userId, channel, server);
          if (!hasChannelPermission(perms, Permissions.SEND_MESSAGES)) {
            callback?.({ success: false, error: 'No permission to send in this channel' });
            return;
          }
          const blocked = await enforceAutomod(server, channel, userId, data.content ?? '');
          if (blocked) {
            callback?.({ success: false, error: blocked, automod: true } as never);
            return;
          }
        }

        if (typeof data.content !== 'string' || data.content.trim().length === 0) {
          callback?.({ success: false, error: 'Invalid content' });
          return;
        }
        const tooMuch = await contentRefusal(userId, data.content, String(message.serverId), message.content);
        if (tooMuch) {
          callback?.({ success: false, ...tooMuch });
          return;
        }

        if (message.poll || message.webhook) {
          callback?.({
            success: false,
            error: message.poll ? "Polls can't be edited" : "Webhook posts can't be edited",
          });
          return;
        }
        if (!(await applyEdit(message, data.content.trim()))) {
          callback?.({ success: true });
          return;
        }

        const populated = await Message.findById(data.messageId)
          .populate('authorId', 'username displayName avatar banner status')
          .populate({
            path: 'replyTo',
            select: 'content authorId deleted',
            populate: { path: 'authorId', select: 'username displayName' },
          });

        io.to(`channel:${message.channelId}`).emit('messageUpdated', populated);
        callback?.({ success: true });
      } catch (error) {
        console.error('Socket editMessage error:', error);
        callback?.({ success: false, error: 'Failed to edit message' });
      }
    }
  );

  socket.on(
    'deleteMessage',
    async (messageId: string, callback?: (res: { success: boolean; error?: string }) => void) => {
      try {
        const message = await Message.findById(messageId);
        if (!message || message.deleted) {
          callback?.({ success: false, error: 'Message not found' });
          return;
        }

        const server = await ServerModel.findById(message.serverId);
        const channel = await Channel.findById(message.channelId);
        const isAuthor = message.authorId.toString() === userId;

        if (!isAuthor && server && channel) {
          const perms = await getMemberChannelPermissions(userId, channel, server);
          if (!hasChannelPermission(perms, Permissions.MANAGE_MESSAGES)) {
            callback?.({ success: false, error: 'No permission to delete' });
            return;
          }
        } else if (!isAuthor) {
          callback?.({ success: false, error: 'Not authorized' });
          return;
        }

        await softDeleteMessage(message);
        callback?.({ success: true });
      } catch (error) {
        console.error('Socket deleteMessage error:', error);
        callback?.({ success: false, error: 'Failed to delete message' });
      }
    }
  );

  socket.on(
    'toggleReaction',
    async (
      data: { messageId: string; emoji: string },
      callback?: (res: { success: boolean; error?: string }) => void
    ) => {
      try {
        if (typeof data?.emoji !== 'string' || !data.emoji || data.emoji.length > 64) {
          callback?.({ success: false, error: 'Invalid emoji' });
          return;
        }
        const message = await Message.findById(data.messageId);
        if (!message || message.deleted) {
          callback?.({ success: false, error: 'Message not found' });
          return;
        }

        const channel = await Channel.findById(message.channelId);
        const server = await ServerModel.findById(message.serverId);
        if (channel && server) {
          const perms = await getMemberChannelPermissions(userId, channel, server);
          if (!hasChannelPermission(perms, Permissions.ADD_REACTIONS)) {
            callback?.({ success: false, error: 'No permission to add reactions' });
            return;
          }
        }
        // another server's emoji needs Plus to add; taking your own reaction back never does
        const mine = message.reactions.some(
          (r) => r.emoji === data.emoji && r.users.some((u) => u.toString() === userId)
        );
        const notAllowed =
          data.emoji.startsWith('<') && !mine
            ? await contentRefusal(userId, data.emoji, String(message.serverId))
            : null;
        if (notAllowed) {
          callback?.({ success: false, ...notAllowed });
          return;
        }

        const result = await toggleReactionOn(Message, message._id, userId, data.emoji);
        if (!result || result === 'full') {
          const error = result ? 'This message has too many different reactions' : 'Message not found';
          callback?.({ success: false, error });
          return;
        }
        if (result.added) void notifyReaction(message, userId, data.emoji);
        io.to(`channel:${message.channelId}`).emit('reactionUpdated', {
          messageId: data.messageId,
          reactions: result.reactions,
        });
        callback?.({ success: true });
      } catch (error) {
        console.error('Socket toggleReaction error:', error);
        callback?.({ success: false, error: 'Failed to toggle reaction' });
      }
    }
  );
}
