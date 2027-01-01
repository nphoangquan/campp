import { Server, Socket } from 'socket.io';
import { verifyAccessToken } from '../utils/jwt';
import { joinCluster } from './cluster';
import { guardSocket } from './guard';
import { registerMessageHandlers } from './handlers/message.handler';
import { registerVoiceHandlers, handleVoiceDisconnect } from './handlers/voice.handler';
import { registerPresenceHandlers, handlePresenceConnect, handlePresenceDisconnect } from './handlers/presence.handler';
import { registerDMHandlers } from './handlers/dm.handler';
import { Server as ServerModel, type IServer } from '../models/Server';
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

export function initSocket(io: Server): void {
  ioInstance = io;
  joinCluster(io);

  // Auth middleware
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth.token as string;
      if (!token) return next(new Error('Authentication token required'));
      const payload = verifyAccessToken(token);
      (socket as AuthenticatedSocket).userId = payload.userId;
      socket.data.userId = payload.userId;
      socket.data.sid = payload.sid;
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
    socket.join(`session:${socket.data.sid}`); // signing a device out disconnects its sockets

    // Listeners go on first: anything the client sends right after connecting (it rejoins its
    // rooms on every reconnect) would be dropped if it arrived during an await below.

    // Server/Channel room management
    socket.on('joinServer', async (serverId: string) => {
      try {
        if (await ServerModel.exists({ _id: serverId, 'members.userId': userId })) socket.join(`server:${serverId}`);
      } catch {
        /* bad id: ignore */
      }
    });
    // Only people who can view a channel get its live messages.
    socket.on('joinChannel', async (channelId: string) => {
      try {
        const channel = await Channel.findById(channelId);
        if (!channel) return;
        const server = await ServerModel.findById(channel.serverId).lean<IServer>();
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
      // each on its own: Redis being away must not leave someone looking online
      await Promise.all([
        handleVoiceDisconnect(io, userId, socket.id).catch((err) => console.error('Voice disconnect error:', err)),
        handlePresenceDisconnect(io, userId),
      ]);
    });

    // Presence (status, user and server rooms), now that every listener is in place.
    try {
      await handlePresenceConnect(io, socket, userId);
    } catch (error) {
      console.error('Presence connect error:', error);
    }
  });
}
