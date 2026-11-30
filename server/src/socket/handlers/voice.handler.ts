import { Server, Socket } from 'socket.io';
import { Channel } from '../../models/Channel';
import { Server as ServerModel } from '../../models/Server';
import { Server as VoiceServerModel } from '../../models/Server';
import { channelPermsFor, getMemberAccess } from '../../utils/memberPermissions';
import { hasPermission, Permissions } from '../../utils/permissions';

export interface VoiceUser {
  socketId: string;
  userId: string;
  muted: boolean;
  deafened: boolean;
  camera: boolean;
  screenShare: boolean;
  /** No Speak permission here (channel setting or a moderator's mute): held muted */
  suppressed?: boolean;
}

const voiceChannels = new Map<string, VoiceUser[]>();

export function getVoiceUsers(channelId: string): VoiceUser[] {
  return voiceChannels.get(channelId) || [];
}

export function addVoiceUser(channelId: string, user: VoiceUser): void {
  if (!voiceChannels.has(channelId)) voiceChannels.set(channelId, []);
  const users = voiceChannels.get(channelId)!;
  if (!users.some((u) => u.userId === user.userId)) {
    users.push(user);
  }
}

export function removeVoiceUser(channelId: string, usrId: string): void {
  const users = voiceChannels.get(channelId);
  if (!users) return;
  const filtered = users.filter((u) => u.userId !== usrId);
  if (filtered.length === 0) voiceChannels.delete(channelId);
  else voiceChannels.set(channelId, filtered);
}

export function findUserVoiceChannel(usrId: string): string | null {
  for (const [channelId, users] of voiceChannels) {
    if (users.some((u) => u.userId === usrId)) return channelId;
  }
  return null;
}

export function getVoiceChannelUsers(): Map<string, VoiceUser[]> {
  return voiceChannels;
}

/**
 * Re-check Speak for everyone in a server's voice channels (after a mute, unmute, role or
 * override change). Whoever lost it is muted and told; whoever got it back may unmute again.
 */
/**
 * Every 15s, re-check whoever is held muted in voice, so a moderator's mute (any length) lifts
 * on time without anyone touching it. Only channels with someone suppressed are looked at.
 */
export function startVoiceSpeakSweep(io: Server): NodeJS.Timeout {
  const timer = setInterval(() => {
    void (async () => {
      const held = [...voiceChannels.entries()].filter(([, users]) => users.some((u) => u.suppressed));
      if (!held.length) return;
      const servers = await Channel.find({ _id: { $in: held.map(([id]) => id) } }).distinct('serverId');
      for (const sid of servers) await refreshVoiceSpeak(io, String(sid));
    })().catch((err) => console.error('Voice speak sweep error:', err));
  }, 15_000);
  timer.unref();
  return timer;
}

export async function refreshVoiceSpeak(io: Server, serverId: string): Promise<void> {
  const channels = await Channel.find({ serverId, type: 'voice', _id: { $in: [...voiceChannels.keys()] } });
  if (!channels.length) return;
  const server = await VoiceServerModel.findById(serverId);
  if (!server) return;
  for (const ch of channels) {
    const users = getVoiceUsers(String(ch._id));
    let changed = false;
    for (const u of users) {
      const canSpeak = hasPermission(
        channelPermsFor(await getMemberAccess(server, u.userId), ch),
        Permissions.SPEAK_VOICE
      );
      if (!!u.suppressed === !canSpeak) continue;
      u.suppressed = !canSpeak;
      if (u.suppressed) u.muted = true;
      changed = true;
      io.to(u.socketId).emit('voiceSuppressed', { suppressed: u.suppressed });
    }
    if (changed) io.to(`server:${serverId}`).emit('voiceStateUpdate', { channelId: String(ch._id), users });
  }
}

export function registerVoiceHandlers(io: Server, socket: Socket, userId: string): void {
  socket.on(
    'joinVoice',
    async (channelId: string, callback?: (res: { success: boolean; users?: VoiceUser[]; error?: string }) => void) => {
      try {
        const channel = await Channel.findById(channelId);
        if (!channel || channel.type !== 'voice') {
          callback?.({ success: false, error: 'Voice channel not found' });
          return;
        }
        const vServer = await VoiceServerModel.findById(channel.serverId);
        const vPerms = vServer ? channelPermsFor(await getMemberAccess(vServer, userId), channel) : 0;
        if (!hasPermission(vPerms, Permissions.CONNECT_VOICE)) {
          callback?.({ success: false, error: "You don't have permission to join this voice channel" });
          return;
        }

        // Leave current voice channel if in one
        const currentChannel = findUserVoiceChannel(userId);
        if (currentChannel && currentChannel !== channelId) {
          removeVoiceUser(currentChannel, userId);
          socket.leave(`voice:${currentChannel}`);
          io.to(`server:${channel.serverId}`).emit('voiceStateUpdate', {
            channelId: currentChannel,
            users: getVoiceUsers(currentChannel),
          });
        }

        const canSpeak = hasPermission(vPerms, Permissions.SPEAK_VOICE);
        addVoiceUser(channelId, {
          socketId: socket.id,
          userId,
          suppressed: !canSpeak,
          muted: !canSpeak,
          deafened: false,
          camera: false,
          screenShare: false,
        });
        socket.join(`voice:${channelId}`);

        const users = getVoiceUsers(channelId);
        io.to(`server:${channel.serverId}`).emit('voiceStateUpdate', { channelId, users });
        callback?.({ success: true, users, canSpeak } as never);
      } catch (error) {
        console.error('joinVoice error:', error);
        callback?.({ success: false, error: 'Failed to join voice' });
      }
    }
  );

  socket.on('leaveVoice', async (callback?: (res: { success: boolean }) => void) => {
    const channelId = findUserVoiceChannel(userId);
    if (channelId) {
      removeVoiceUser(channelId, userId);
      socket.leave(`voice:${channelId}`);
      const channel = await Channel.findById(channelId).catch(() => null);
      if (channel) {
        io.to(`server:${channel.serverId}`).emit('voiceStateUpdate', {
          channelId,
          users: getVoiceUsers(channelId),
        });
      }
    }
    callback?.({ success: true });
  });

  socket.on('voiceToggleMute', (muted: boolean) => {
    const channelId = findUserVoiceChannel(userId);
    if (!channelId) return;
    const users = getVoiceUsers(channelId);
    const me = users.find((u) => u.userId === userId);
    if (me) me.muted = muted || !!me.suppressed; // no unmuting without Speak
    io.to(`voice:${channelId}`).emit('voiceStateUpdate', { channelId, users });
  });

  socket.on('voiceToggleDeafen', (deafened: boolean) => {
    const channelId = findUserVoiceChannel(userId);
    if (!channelId) return;
    const users = getVoiceUsers(channelId);
    const me = users.find((u) => u.userId === userId);
    if (me) {
      me.deafened = deafened;
    }
    io.to(`voice:${channelId}`).emit('voiceStateUpdate', { channelId, users });
  });

  // Camera toggle
  socket.on('voiceToggleCamera', (camera: boolean) => {
    const channelId = findUserVoiceChannel(userId);
    if (!channelId) return;
    const users = getVoiceUsers(channelId);
    const me = users.find((u) => u.userId === userId);
    if (me) me.camera = camera;
    io.to(`voice:${channelId}`).emit('voiceStateUpdate', { channelId, users });
  });

  // Screen share toggle (so viewers can clear UI when sharer stops)
  socket.on('voiceScreenShare', (enabled: boolean) => {
    const channelId = findUserVoiceChannel(userId);
    if (!channelId) return;
    const users = getVoiceUsers(channelId);
    const me = users.find((u) => u.userId === userId);
    if (me) me.screenShare = enabled;
    io.to(`voice:${channelId}`).emit('voiceStateUpdate', { channelId, users });
  });

  // Kick user from voice channel (Owner/Admin/Moderator)
  socket.on('voiceKickUser', async (data: { targetSocketId: string }) => {
    try {
      const channelId = findUserVoiceChannel(userId);
      if (!channelId) return;
      const users = getVoiceUsers(channelId);
      const target = users.find((u) => u.socketId === data.targetSocketId);
      if (!target) return;
      if (target.userId === userId) return;

      const channel = await Channel.findById(channelId).catch(() => null);
      if (!channel) return;
      const server = await ServerModel.findById(channel.serverId).catch(() => null);
      if (!server) return;

      const isOwner = server.ownerId.toString() === userId;
      const me = server.members.find((m) => m.userId.toString() === userId);
      const isAdminOrMod = me?.role === 'admin' || me?.role === 'moderator';
      if (!isOwner && !isAdminOrMod) return;

      // Don't allow kicking the server owner
      if (target.userId === server.ownerId.toString()) return;

      removeVoiceUser(channelId, target.userId);

      // Force socket to leave room and notify client
      const targetSocket = io.sockets.sockets.get(data.targetSocketId);
      await targetSocket?.leave(`voice:${channelId}`);
      io.to(data.targetSocketId).emit('voiceKicked', { channelId });

      io.to(`voice:${channelId}`).emit('voiceStateUpdate', { channelId, users: getVoiceUsers(channelId) });
    } catch (err) {
      console.error('voiceKickUser error:', err);
    }
  });

  // Legacy signaling support (offer/answer/ICE separately)
  socket.on('voiceOffer', (data: { targetSocketId: string; offer: unknown }) => {
    io.to(data.targetSocketId).emit('voiceOffer', {
      fromSocketId: socket.id,
      fromUserId: userId,
      offer: data.offer,
    });
  });

  socket.on('voiceAnswer', (data: { targetSocketId: string; answer: unknown }) => {
    io.to(data.targetSocketId).emit('voiceAnswer', {
      fromSocketId: socket.id,
      answer: data.answer,
    });
  });

  socket.on('voiceIceCandidate', (data: { targetSocketId: string; candidate: unknown }) => {
    io.to(data.targetSocketId).emit('voiceIceCandidate', {
      fromSocketId: socket.id,
      candidate: data.candidate,
    });
  });

  // Viewer requests a fresh offer from a peer (e.g. to get screen share stream when renegotiation was missed)
  socket.on('voiceRequestOffer', (data: { targetSocketId: string }) => {
    io.to(data.targetSocketId).emit('voiceRequestOffer', {
      fromSocketId: socket.id,
      fromUserId: userId,
    });
  });

  socket.on('getVoiceStates', (serverId: string, callback: (states: Record<string, VoiceUser[]>) => void) => {
    const states: Record<string, VoiceUser[]> = {};
    for (const [channelId, users] of voiceChannels) {
      if (users.length > 0) states[channelId] = users;
    }
    callback(states);
  });
}

export function handleVoiceDisconnect(io: Server, userId: string): void {
  const channelId = findUserVoiceChannel(userId);
  if (channelId) {
    removeVoiceUser(channelId, userId);
    Channel.findById(channelId)
      .then((channel) => {
        if (channel) {
          io.to(`server:${channel.serverId}`).emit('voiceStateUpdate', {
            channelId,
            users: getVoiceUsers(channelId),
          });
        }
      })
      .catch(() => {});
  }
}
