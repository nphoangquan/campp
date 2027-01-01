import type { Socket } from 'socket.io';
import { getIO } from '.';
import { Channel } from '../models/Channel';
import { Server as ServerModel, type IServer } from '../models/Server';
import { onEveryNode } from './everyNode';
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
  const author = message.authorId as unknown as { _id: unknown; displayName?: string } | null;
  signalOthers(
    String(message.channelId),
    String(author?._id ?? ''),
    message.webhook?.name || author?.displayName || 'Someone'
  );
}

const signalOthers = onEveryNode('channelActivity', async (io, channelId: string, authorId: string, name: string) => {
  const channel = await Channel.findById(channelId).select('permissionOverrides serverId parentId').lean();
  if (!channel || channel.parentId) return; // a thread's replies show on its starter message
  const serverId = String(channel.serverId);
  const elsewhere = [...(io.sockets.adapter.rooms.get(`server:${serverId}`) ?? [])]
    .map((id) => io.sockets.sockets.get(id))
    .filter((s) => s && !s.rooms.has(`channel:${channelId}`) && s.data.userId !== authorId) as Socket[];
  if (!elsewhere.length) return;
  const server = await ServerModel.findById(serverId).lean<IServer>();
  if (!server) return;
  const viewers = await usersWhoCanView(server, channel, [...new Set(elsewhere.map((s) => String(s.data.userId)))]);
  const to = elsewhere.filter((s) => viewers.has(String(s.data.userId))).map((s) => s.id);
  if (!to.length) return;
  io.local.to(to).emit('channelActivity', { serverId, channelId, userId: authorId, name });
});

/**
 * A new DM reaches both people on every tab, whatever they have open (it used to reach only those
 * with that conversation on screen: no ping, no badge).
 */
export function announceDM(conversation: { participants: unknown[] }, message: unknown): void {
  getIO()
    ?.to(conversation.participants.map((p) => `user:${String(p)}`))
    .emit('dmReceived', message);
}
