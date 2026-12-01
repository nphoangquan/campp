import { Server, Socket } from 'socket.io';
import { User } from '../../models/User';

export function registerPresenceHandlers(io: Server, socket: Socket, userId: string): void {
  // Typing indicators
  socket.on('typingStart', (channelId: string) => {
    // only from people who can see the channel (they're in its room after the joinChannel check)
    if (!socket.rooms.has(`channel:${channelId}`)) return;
    socket.to(`channel:${channelId}`).emit('typingStart', { channelId, userId });
  });

  // Status updates
  socket.on('updateStatus', async (status: string) => {
    const validStatuses = ['online', 'idle', 'dnd', 'invisible'];
    if (!validStatuses.includes(status)) return;
    const updates: { status: string; invisibleMode?: boolean } = { status };
    updates.invisibleMode = status === 'invisible';
    await User.findByIdAndUpdate(userId, updates).catch(() => null);
    if (status === 'invisible') {
      socket.broadcast.emit('userStatusChanged', { userId, status: 'offline' });
      socket.emit('initialStatus', { status: 'invisible' });
    } else {
      io.emit('userStatusChanged', { userId, status });
      socket.emit('initialStatus', { status });
    }
  });
}

export async function handlePresenceConnect(io: Server, socket: Socket, userId: string): Promise<void> {
  const user = await User.findById(userId).catch(() => null);
  const isInvisible = user?.invisibleMode === true;

  if (isInvisible) {
    await User.findByIdAndUpdate(userId, { status: 'invisible' }).catch(() => null);
    socket.broadcast.emit('userStatusChanged', { userId, status: 'offline' });
    socket.emit('initialStatus', { status: 'invisible' });
  } else {
    await User.findByIdAndUpdate(userId, { status: 'online' }).catch(() => null);
    io.emit('userStatusChanged', { userId, status: 'online' });
    socket.emit('initialStatus', { status: 'online' });
  }

  socket.join(`user:${userId}`);
  if (user?.servers) {
    for (const serverId of user.servers) {
      socket.join(`server:${serverId}`);
    }
  }
}

export async function handlePresenceDisconnect(io: Server, socket: Socket, userId: string): Promise<void> {
  // still connected elsewhere (another tab, or a reload that reconnected first): stay as you are
  if ((await io.in(`user:${userId}`).fetchSockets()).length) return;
  await User.findByIdAndUpdate(userId, { status: 'offline' }).catch(() => null);
  socket.broadcast.emit('userStatusChanged', { userId, status: 'offline' });
}
