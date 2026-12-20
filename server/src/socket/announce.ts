import type { Server } from 'socket.io';
import { getIO } from '.';
import { Channel } from '../models/Channel';
import { Server as ServerModel } from '../models/Server';
import { usersWhoCanView } from '../utils/memberPermissions';
import type { IMessage } from '../models/Message';

type Posted = Pick<IMessage, 'channelId' | 'authorId' | 'webhook'>;

/**
 * A new channel message (populated): people reading the channel get the message; everyone else in
 * the server who can see that channel gets a light signal, so its unread badge goes up live.
 */
export function announceMessage(message: Posted | null): void {
  const io = getIO();
  if (!io || !message) return;
  io.to(`channel:${String(message.channelId)}`).emit('messageReceived', message);
  void signalOthers(io, message).catch((err) => console.error('Channel activity error:', err));
}

async function signalOthers(io: Server, message: Posted): Promise<void> {
  const channelId = String(message.channelId);
  const channel = await Channel.findById(channelId).select('permissionOverrides serverId parentId').lean();
  if (!channel || channel.parentId) return; // a thread's replies show on its starter message
  const serverId = String(channel.serverId);
  const author = message.authorId as unknown as { _id: unknown; displayName?: string } | null;
  const elsewhere = (await io.in(`server:${serverId}`).fetchSockets()).filter(
    (s) => !s.rooms.has(`channel:${channelId}`) && s.data.userId !== String(author?._id)
  );
  if (!elsewhere.length) return;
  const server = await ServerModel.findById(serverId);
  if (!server) return;
  const viewers = await usersWhoCanView(server, channel, [...new Set(elsewhere.map((s) => String(s.data.userId)))]);
  const to = elsewhere.filter((s) => viewers.has(String(s.data.userId))).map((s) => s.id);
  if (!to.length) return;
  io.to(to).emit('channelActivity', {
    serverId,
    channelId,
    userId: String(author?._id ?? ''),
    name: message.webhook?.name || author?.displayName || 'Someone',
  });
}

/**
 * A new DM reaches both people on every tab, whatever they have open (it used to reach only those
 * with that conversation on screen: no ping, no badge).
 */
export function announceDM(conversation: { participants: unknown[] }, message: unknown): void {
  getIO()
    ?.to(conversation.participants.map((p) => `user:${String(p)}`))
    .emit('dmReceived', message);
}
