import { Server, Socket } from 'socket.io';
import { Conversation } from '../../models/Conversation';
import { User } from '../../models/User';
import { isConnected, noteConnection, showOffline } from '../cluster';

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
    const updates: { status: string; invisibleMode: boolean; chosenStatus?: string } = {
      status,
      invisibleMode: status === 'invisible',
    };
    if (status !== 'invisible') updates.chosenStatus = status; // kept for the next time you connect
    await User.findByIdAndUpdate(userId, updates).catch(() => null);
    const rooms = await presenceRooms(userId);
    const self = `user:${userId}`;
    if (status === 'invisible') {
      // everyone else sees you offline; your own tabs (also in those rooms) must not
      if (rooms.length) io.to(rooms).except(self).emit('userStatusChanged', { userId, status: 'offline' });
    } else if (rooms.length) {
      io.to(rooms).emit('userStatusChanged', { userId, status });
    }
    io.to(self).emit('initialStatus', { status }); // every tab of yours follows the change
  });
}

/**
 * Who sees someone's status: their servers, friends and DM partners. Not the whole app: one
 * status change used to go to every connected person.
 */
export async function presenceRooms(userId: string): Promise<string[]> {
  const [user, partners] = await Promise.all([
    User.findById(userId).select('servers friends').lean(),
    Conversation.find({ participants: userId }).distinct('participants'),
  ]);
  const people = new Set([...(user?.friends ?? []), ...partners].map(String));
  people.delete(userId);
  return [...(user?.servers ?? []).map((s) => `server:${String(s)}`), ...[...people].map((id) => `user:${id}`)];
}

export async function handlePresenceConnect(io: Server, socket: Socket, userId: string): Promise<void> {
  // before any wait: a tab closed meanwhile must not join after it has left
  socket.join(`user:${userId}`);
  await noteConnection(io, userId);
  const user = await User.findById(userId).catch(() => null);
  const isInvisible = user?.invisibleMode === true;

  const rooms = await presenceRooms(userId);
  if (isInvisible) {
    await User.findByIdAndUpdate(userId, { status: 'invisible' }).catch(() => null);
    if (rooms.length)
      socket.to(rooms).except(`user:${userId}`).emit('userStatusChanged', { userId, status: 'offline' });
    socket.emit('initialStatus', { status: 'invisible' });
  } else {
    // Do not disturb or Idle stays on through a reload, another tab or a dropped connection
    const status = user?.chosenStatus ?? 'online';
    await User.findByIdAndUpdate(userId, { status }).catch(() => null);
    if (rooms.length) io.to(rooms).emit('userStatusChanged', { userId, status });
    socket.emit('initialStatus', { status });
  }

  if (user?.servers && !socket.disconnected) {
    for (const serverId of user.servers) {
      socket.join(`server:${serverId}`);
    }
  }
}

export async function handlePresenceDisconnect(io: Server, userId: string): Promise<void> {
  // still connected elsewhere (another tab, or a reload that reconnected first): stay as you are
  await noteConnection(io, userId);
  if (await isConnected(io, userId)) return;
  await showOffline(io, userId);
}
