import { Server, Socket } from 'socket.io';
import { Channel } from '../../models/Channel';
import { Server as ServerModel } from '../../models/Server';
import { Server as VoiceServerModel } from '../../models/Server';
import { User } from '../../models/User';
import { channelPermsFor, getMemberAccess, rankOf } from '../../utils/memberPermissions';
import { hasPermission, Permissions } from '../../utils/permissions';
import { sendWait } from '../../utils/sendRate';

export interface VoiceUser {
  socketId: string;
  userId: string;
  /** As they were on joining: for people in the call who have another server (or DMs) open */
  displayName?: string;
  avatar?: string;
  muted: boolean;
  deafened: boolean;
  camera: boolean;
  screenShare: boolean;
  /** No Speak permission here (channel setting or a moderator's mute): held muted */
  suppressed?: boolean;
  /** A moderator's server mute / deafen (held until lifted, even after rejoining) */
  serverMuted?: boolean;
  serverDeafened?: boolean;
}

const voiceChannels = new Map<string, VoiceUser[]>();
/** Which server each voice channel in use belongs to (voice state goes to the whole server) */
const channelServer = new Map<string, string>();

/** Voice changes go to the whole server, so the sidebar shows who's muted to everyone */
const roomOf = (channelId: string) =>
  channelServer.has(channelId) ? `server:${channelServer.get(channelId)}` : `voice:${channelId}`;

export function getVoiceUsers(channelId: string): VoiceUser[] {
  return voiceChannels.get(channelId) || [];
}

export function addVoiceUser(channelId: string, user: VoiceUser): void {
  if (!voiceChannels.has(channelId)) voiceChannels.set(channelId, []);
  const users = voiceChannels.get(channelId)!;
  const i = users.findIndex((u) => u.userId === user.userId);
  if (i >= 0) users[i] = user;
  else users.push(user);
}

/** People per voice channel: every caller sends to every other one, so more gets choppy. */
export const VOICE_CHANNEL_LIMIT = 8;

/** The socket a person is in voice from, if any */
export function voiceSocketOf(usrId: string): string | null {
  for (const users of voiceChannels.values()) {
    const u = users.find((x) => x.userId === usrId);
    if (u) return u.socketId;
  }
  return null;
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

/**
 * Take people out of voice because they can't be there any more (left or removed from the server,
 * or the channel was deleted).
 */
export function dropFromVoice(
  io: Server,
  reason: 'removed' | 'deleted',
  match: (serverId: string | undefined, u: VoiceUser, ch: string) => boolean
) {
  for (const [channelId, users] of [...voiceChannels]) {
    const gone = users.filter((u) => match(channelServer.get(channelId), u, channelId));
    if (!gone.length) continue;
    for (const u of gone) {
      removeVoiceUser(channelId, u.userId);
      io.in(u.socketId).socketsLeave(`voice:${channelId}`);
      io.to(u.socketId).emit('voiceKicked', { channelId, reason });
    }
    io.to(roomOf(channelId)).emit('voiceStateUpdate', { channelId, users: getVoiceUsers(channelId) });
  }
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
      const serverMuted = !!server.members.find((m) => m.userId.toString() === u.userId)?.voiceMuted;
      const canSpeak =
        !serverMuted &&
        hasPermission(channelPermsFor(await getMemberAccess(server, u.userId), ch), Permissions.SPEAK_VOICE);
      if (!!u.suppressed === !canSpeak && !!u.serverMuted === serverMuted) continue;
      u.suppressed = !canSpeak;
      u.serverMuted = serverMuted;
      if (u.suppressed) u.muted = true;
      changed = true;
      io.to(u.socketId).emit('voiceSuppressed', { suppressed: u.suppressed, serverMuted });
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

        // read before counting people: nothing may wait between the limit check and taking the place
        const account = await User.findById(userId).select('username displayName avatar').lean();
        const already = getVoiceUsers(channelId);
        const own = channel.userLimit > 0 ? Math.min(channel.userLimit, VOICE_CHANNEL_LIMIT) : VOICE_CHANNEL_LIMIT;
        const limit = hasPermission(vPerms, Permissions.MOVE_MEMBERS) ? VOICE_CHANNEL_LIMIT : own;
        if (already.length >= limit && !already.some((u) => u.userId === userId)) {
          callback?.({ success: false, error: `This voice channel is full (${limit} people).` });
          return;
        }

        // In voice from another tab or device: that one hands over to this one
        const oldSocket = voiceSocketOf(userId);
        if (oldSocket && oldSocket !== socket.id) {
          io.to(oldSocket).emit('voiceKicked', { channelId: findUserVoiceChannel(userId), elsewhere: true });
          io.in(oldSocket).socketsLeave(`voice:${findUserVoiceChannel(userId)}`);
        }

        // Leave current voice channel if in one
        const currentChannel = findUserVoiceChannel(userId);
        if (currentChannel && currentChannel !== channelId) {
          removeVoiceUser(currentChannel, userId);
          socket.leave(`voice:${currentChannel}`);
          // the server you were in voice in, which may not be this one
          io.to(roomOf(currentChannel)).emit('voiceStateUpdate', {
            channelId: currentChannel,
            users: getVoiceUsers(currentChannel),
          });
        }

        const member = vServer?.members.find((m) => m.userId.toString() === userId);
        const serverMuted = !!member?.voiceMuted;
        const serverDeafened = !!member?.voiceDeafened;
        const canSpeak = hasPermission(vPerms, Permissions.SPEAK_VOICE) && !serverMuted;
        channelServer.set(channelId, String(channel.serverId));
        addVoiceUser(channelId, {
          socketId: socket.id,
          userId,
          displayName: member?.nickname || account?.displayName || account?.username,
          avatar: member?.avatar || account?.avatar,
          suppressed: !canSpeak,
          serverMuted,
          serverDeafened,
          muted: !canSpeak,
          deafened: serverDeafened,
          camera: false,
          screenShare: false,
        });
        socket.join(`voice:${channelId}`);

        const users = getVoiceUsers(channelId);
        io.to(`server:${channel.serverId}`).emit('voiceStateUpdate', { channelId, users });
        callback?.({ success: true, users, canSpeak, serverMuted, serverDeafened } as never);
      } catch (error) {
        console.error('joinVoice error:', error);
        callback?.({ success: false, error: 'Failed to join voice' });
      }
    }
  );

  socket.on('leaveVoice', async (callback?: (res: { success: boolean }) => void) => {
    const channelId = voiceSocketOf(userId) === socket.id ? findUserVoiceChannel(userId) : null;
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

  /** The voice entry of this socket (another tab of the same person can't change it) */
  const mine = () => {
    const channelId = findUserVoiceChannel(userId);
    const me = channelId ? getVoiceUsers(channelId).find((u) => u.userId === userId) : undefined;
    return channelId && me?.socketId === socket.id ? { channelId, me, users: getVoiceUsers(channelId) } : null;
  };

  socket.on('voiceToggleMute', (muted: boolean) => {
    const v = mine();
    if (!v) return;
    v.me.muted = muted || !!v.me.suppressed; // no unmuting without Speak or under a server mute
    io.to(roomOf(v.channelId)).emit('voiceStateUpdate', { channelId: v.channelId, users: v.users });
  });

  socket.on('voiceToggleDeafen', (deafened: boolean) => {
    const v = mine();
    if (!v) return;
    v.me.deafened = deafened || !!v.me.serverDeafened;
    io.to(roomOf(v.channelId)).emit('voiceStateUpdate', { channelId: v.channelId, users: v.users });
  });

  // Camera toggle
  socket.on('voiceToggleCamera', (camera: boolean) => {
    const v = mine();
    if (!v) return;
    v.me.camera = camera;
    io.to(roomOf(v.channelId)).emit('voiceStateUpdate', { channelId: v.channelId, users: v.users });
  });

  // Screen share toggle (so viewers can clear UI when sharer stops)
  socket.on('voiceScreenShare', (enabled: boolean) => {
    const v = mine();
    if (!v) return;
    v.me.screenShare = enabled;
    io.to(roomOf(v.channelId)).emit('voiceStateUpdate', { channelId: v.channelId, users: v.users });
  });

  /**
   * Soundboard: pass a sound's id to everyone in the call (each app makes the sound itself).
   * Needs a voice of your own: not without Speak, under a server mute, or while deafened.
   */
  socket.on('voiceSound', (sound: string, callback?: (res: { success: boolean; error?: string }) => void) => {
    const reply = typeof callback === 'function' ? callback : () => {};
    const v = mine();
    if (!v) return reply({ success: false, error: "You aren't in a call." });
    if (v.me.suppressed) return reply({ success: false, error: "You can't play sounds here." });
    if (v.me.deafened) return reply({ success: false, error: 'Undeafen to play sounds.' });
    if (typeof sound !== 'string' || !/^[a-z-]{2,20}$/.test(sound))
      return reply({ success: false, error: 'Unknown sound.' });
    const wait = sendWait(`sound:${userId}`);
    if (wait) return reply({ success: false, error: `That's a lot of sounds. Try again in ${wait}s.` });
    io.to(`voice:${v.channelId}`).emit('voiceSound', { userId, sound });
    reply({ success: true });
  });

  /**
   * Voice moderation, like Discord: server mute (Mute Members), server deafen (Deafen Members),
   * disconnect and move to another voice channel (Move Members). Only on people ranked below you.
   */
  socket.on(
    'voiceModerate',
    async (
      data: {
        targetUserId: string;
        action: 'mute' | 'unmute' | 'deafen' | 'undeafen' | 'disconnect' | 'move';
        channelId?: string;
      },
      callback?: (res: { success: boolean; error?: string }) => void
    ) => {
      const fail = (error: string) => callback?.({ success: false, error });
      try {
        const targetId = String(data?.targetUserId ?? '');
        const from = findUserVoiceChannel(targetId);
        const target = from ? getVoiceUsers(from).find((u) => u.userId === targetId) : undefined;
        if (!from || !target) return fail("They aren't in voice any more.");
        const channel = await Channel.findById(from);
        const server = channel ? await ServerModel.findById(channel.serverId) : null;
        if (!channel || !server) return fail('Voice channel not found');
        const actor = await getMemberAccess(server, userId);
        const perms = channelPermsFor(actor, channel);
        const need = {
          mute: Permissions.MUTE_MEMBERS,
          unmute: Permissions.MUTE_MEMBERS,
          deafen: Permissions.DEAFEN_MEMBERS,
          undeafen: Permissions.DEAFEN_MEMBERS,
          disconnect: Permissions.MOVE_MEMBERS,
          move: Permissions.MOVE_MEMBERS,
        }[data.action];
        if (!need) return fail('Unknown action');
        if (!hasPermission(perms, need)) return fail("You don't have permission to do that here.");
        if (targetId !== userId && rankOf(server, targetId) >= rankOf(server, userId))
          return fail('You can only do that to people ranked below you.');

        const serverId = String(server._id);
        if (data.action === 'mute' || data.action === 'unmute') {
          await ServerModel.updateOne(
            { _id: server._id, 'members.userId': targetId },
            { $set: { 'members.$.voiceMuted': data.action === 'mute' } }
          );
          await refreshVoiceSpeak(io, serverId);
        } else if (data.action === 'deafen' || data.action === 'undeafen') {
          const on = data.action === 'deafen';
          await ServerModel.updateOne(
            { _id: server._id, 'members.userId': targetId },
            { $set: { 'members.$.voiceDeafened': on } }
          );
          target.serverDeafened = on;
          if (on) target.deafened = true;
          io.to(target.socketId).emit('voiceServerDeafened', { deafened: on });
          io.to(`server:${serverId}`).emit('voiceStateUpdate', { channelId: from, users: getVoiceUsers(from) });
        } else if (data.action === 'disconnect') {
          removeVoiceUser(from, targetId);
          io.in(target.socketId).socketsLeave(`voice:${from}`);
          io.to(target.socketId).emit('voiceKicked', { channelId: from });
          io.to(`server:${serverId}`).emit('voiceStateUpdate', { channelId: from, users: getVoiceUsers(from) });
        } else {
          const dest = await Channel.findById(String(data.channelId ?? ''));
          if (!dest || dest.type !== 'voice' || String(dest.serverId) !== serverId || String(dest._id) === from)
            return fail('Pick another voice channel in this server.');
          if (!hasPermission(channelPermsFor(actor, dest), Permissions.MOVE_MEMBERS))
            return fail("You can't move people into that channel.");
          if (getVoiceUsers(String(dest._id)).length >= VOICE_CHANNEL_LIMIT)
            return fail(`That channel is full (${VOICE_CHANNEL_LIMIT} people).`);
          // their app leaves and joins the new channel (joining checks their own access)
          io.to(target.socketId).emit('voiceMoved', { channelId: String(dest._id), channelName: dest.name, serverId });
        }
        callback?.({ success: true });
      } catch (err) {
        console.error('voiceModerate error:', err);
        fail('Something went wrong. Try again.');
      }
    }
  );

  /** Call set-up goes only between people in the same voice channel */
  const inMyCall = (socketId: string) => !!mine()?.users.some((u) => u.socketId === socketId);

  // Legacy signaling support (offer/answer/ICE separately)
  socket.on('voiceOffer', (data: { targetSocketId: string; offer: unknown }) => {
    if (!inMyCall(data?.targetSocketId)) return;
    io.to(data.targetSocketId).emit('voiceOffer', {
      fromSocketId: socket.id,
      fromUserId: userId,
      offer: data.offer,
    });
  });

  socket.on('voiceAnswer', (data: { targetSocketId: string; answer: unknown }) => {
    if (!inMyCall(data?.targetSocketId)) return;
    io.to(data.targetSocketId).emit('voiceAnswer', {
      fromSocketId: socket.id,
      answer: data.answer,
    });
  });

  socket.on('voiceIceCandidate', (data: { targetSocketId: string; candidate: unknown }) => {
    if (!inMyCall(data?.targetSocketId)) return;
    io.to(data.targetSocketId).emit('voiceIceCandidate', {
      fromSocketId: socket.id,
      candidate: data.candidate,
    });
  });

  // Viewer requests a fresh offer from a peer (e.g. to get screen share stream when renegotiation was missed)
  socket.on('voiceRequestOffer', (data: { targetSocketId: string }) => {
    if (!inMyCall(data?.targetSocketId)) return;
    io.to(data.targetSocketId).emit('voiceRequestOffer', {
      fromSocketId: socket.id,
      fromUserId: userId,
    });
  });

  // Who is in voice, in your own servers only
  socket.on('getVoiceStates', async (_serverId: string, callback: (states: Record<string, VoiceUser[]>) => void) => {
    const states: Record<string, VoiceUser[]> = {};
    try {
      const mineToo = new Set((await ServerModel.find({ 'members.userId': userId }).distinct('_id')).map(String));
      for (const [channelId, users] of voiceChannels) {
        if (users.length > 0 && mineToo.has(channelServer.get(channelId) ?? '')) states[channelId] = users;
      }
    } catch (error) {
      console.error('getVoiceStates error:', error);
    }
    callback?.(states);
  });
}

export function handleVoiceDisconnect(io: Server, userId: string, socketId: string): void {
  // closing another tab mustn't drop the one that's in voice
  const channelId = voiceSocketOf(userId) === socketId ? findUserVoiceChannel(userId) : null;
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
