import { Server, Socket } from 'socket.io';
import { verifyAccessToken } from '../utils/jwt';
import { guardSocket } from './guard';
import { registerMessageHandlers } from './handlers/message.handler';
import { registerVoiceHandlers, handleVoiceDisconnect, getVoiceChannelUsers } from './handlers/voice.handler';
import { registerPresenceHandlers, handlePresenceConnect, handlePresenceDisconnect } from './handlers/presence.handler';
import { registerDMHandlers } from './handlers/dm.handler';
import { Server as ServerModel } from '../models/Server';
import { Channel } from '../models/Channel';
import { canViewChannel, getMemberAccess } from '../utils/memberPermissions';

interface AuthenticatedSocket extends Socket {
  userId: string;
  email: string;
}

let ioInstance: Server | null = null;

export function getIO(): Server | null {
  return ioInstance;
}

export function emitToUser(userId: string, event: string, data: unknown): void {
  ioInstance?.to(`user:${userId}`).emit(event, data);
}

export { getVoiceChannelUsers };

export function initSocket(io: Server): void {
  ioInstance = io;

  // Auth middleware
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth.token as string;
      if (!token) return next(new Error('Authentication token required'));
      const payload = verifyAccessToken(token);
      (socket as AuthenticatedSocket).userId = payload.userId;
      socket.data.userId = payload.userId; // readable from fetchSockets()
      socket.data.sid = payload.sid; // signing a device out disconnects its sockets
      (socket as AuthenticatedSocket).email = payload.email;
      next();
    } catch {
      next(new Error('Invalid token'));
    }
  });

  io.on('connection', async (socket) => {
    const authSocket = socket as AuthenticatedSocket;
    const { userId } = authSocket;
    guardSocket(socket);

    // Listeners go on first: anything the client sends right after connecting (it rejoins its
    // rooms on every reconnect) would be dropped if it arrived during an await below.

    // Server/Channel room management
    socket.on('joinServer', async (serverId: string) => {
      try {
        const server = await ServerModel.findById(serverId).select('members.userId');
        if (server?.members.some((m) => m.userId.toString() === userId)) socket.join(`server:${serverId}`);
      } catch {
        /* bad id: ignore */
      }
    });
    socket.on('leaveServer', (serverId: string) => socket.leave(`server:${serverId}`));
    // Only people who can view a channel get its live messages.
    socket.on('joinChannel', async (channelId: string) => {
      try {
        const channel = await Channel.findById(channelId);
        if (!channel) return;
        const server = await ServerModel.findById(channel.serverId);
        if (server && canViewChannel(await getMemberAccess(server, userId), channel))
          socket.join(`channel:${channelId}`);
      } catch {
        /* bad id: ignore */
      }
    });
    socket.on('leaveChannel', (channelId: string) => socket.leave(`channel:${channelId}`));

    // Register all handlers
    registerMessageHandlers(io, socket, userId);
    registerVoiceHandlers(io, socket, userId);
    registerPresenceHandlers(io, socket, userId);
    registerDMHandlers(io, socket, userId);

    // Disconnect cleanup
    socket.on('disconnect', async () => {
      handleVoiceDisconnect(io, userId, socket.id);
      await handlePresenceDisconnect(io, socket, userId);
    });

    // Presence (status, user and server rooms), now that every listener is in place.
    try {
      await handlePresenceConnect(io, socket, userId);
    } catch (error) {
      console.error('Presence connect error:', error);
    }
  });
}
