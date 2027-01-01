import { Server, Socket } from 'socket.io';
import { Channel } from '../../models/Channel';
import { Server as ServerModel } from '../../models/Server';
import { User } from '../../models/User';
import { channelPermsFor, getMemberAccess, rankOf } from '../../utils/memberPermissions';
import { hasPermission, Permissions } from '../../utils/permissions';
import { myTurn } from '../../utils/counters';
import { sendWait } from '../../utils/sendRate';
import {
  allVoice,
  findVoice,
  forClients,
  joinVoice,
  leaveVoice,
  patchVoice,
  voiceUsersIn,
  type VoiceEntry,
  type VoiceUser,
} from '../voiceStore';

/** People per voice channel: every caller sends to every other one, so more gets choppy. */
export const VOICE_CHANNEL_LIMIT = 8;

/** Voice changes go to the whole server, so the sidebar shows who's muted to everyone */
export async function emitVoiceState(io: Server, serverId: string, channelId: string): Promise<void> {
  io.to(`server:${serverId}`).emit('voiceStateUpdate', { channelId, users: await voiceUsersIn(channelId) });
}

/**
 * Take people out of voice because they can't be there any more (left or removed from the server,
 * or the channel was deleted).
 */
export async function dropFromVoice(
  io: Server,
  reason: 'removed' | 'deleted',
  match: (e: VoiceEntry) => boolean
): Promise<void> {
  const changed = new Map<string, string>();
  for (const e of (await allVoice()).filter(match)) {
    if (!(await leaveVoice(e.userId, e.socketId))) continue;
    io.in(e.socketId).socketsLeave(`voice:${e.channelId}`);
    io.to(e.socketId).emit('voiceKicked', { channelId: e.channelId, reason });
    changed.set(e.channelId, e.serverId);
  }
  for (const [channelId, serverId] of changed) await emitVoiceState(io, serverId, channelId);
}

/**
 * Every 15s, re-check whoever is held muted in voice, so a moderator's mute (any length) lifts
 * on time without anyone touching it. Only servers with someone suppressed are looked at.
 */
export function startVoiceSpeakSweep(io: Server): NodeJS.Timeout {
  const timer = setInterval(() => {
    void (async () => {
      if (!(await myTurn('voice-speak', 15_000))) return;
      const held = (await allVoice()).filter((e) => e.suppressed).map((e) => e.serverId);
      for (const serverId of new Set(held)) await refreshVoiceSpeak(io, serverId);
    })().catch((err) => console.error('Voice speak sweep error:', (err as Error).message));
  }, 15_000);
  timer.unref();
  return timer;
}

/**
 * Re-check Speak for everyone in a server's voice channels (after a mute, unmute, role or
 * override change). Whoever lost it is muted and told; whoever got it back may unmute again.
 */
export async function refreshVoiceSpeak(io: Server, serverId: string): Promise<void> {
  const inCalls = (await allVoice()).filter((e) => e.serverId === serverId);
  if (!inCalls.length) return;
  const server = await ServerModel.findById(serverId);
  if (!server) return;
  for (const ch of await Channel.find({ _id: { $in: inCalls.map((e) => e.channelId) } })) {
    let changed = false;
    for (const u of inCalls.filter((e) => e.channelId === String(ch._id))) {
      const serverMuted = !!server.members.find((m) => m.userId.toString() === u.userId)?.voiceMuted;
      const suppressed =
        serverMuted ||
        !hasPermission(channelPermsFor(await getMemberAccess(server, u.userId), ch), Permissions.SPEAK_VOICE);
      if (!!u.suppressed === suppressed && !!u.serverMuted === serverMuted) continue;
      if (!(await patchVoice(u.userId, { suppressed, serverMuted }, u.socketId))) continue;
      changed = true;
      io.to(u.socketId).emit('voiceSuppressed', { suppressed, serverMuted });
    }
    if (changed) await emitVoiceState(io, serverId, String(ch._id));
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
        const vServer = await ServerModel.findById(channel.serverId);
        const vPerms = vServer ? channelPermsFor(await getMemberAccess(vServer, userId), channel) : 0;
        if (!hasPermission(vPerms, Permissions.CONNECT_VOICE)) {
          callback?.({ success: false, error: "You don't have permission to join this voice channel" });
          return;
        }

        const account = await User.findById(userId).select('username displayName avatar').lean();
        const own = channel.userLimit > 0 ? Math.min(channel.userLimit, VOICE_CHANNEL_LIMIT) : VOICE_CHANNEL_LIMIT;
        const limit = hasPermission(vPerms, Permissions.MOVE_MEMBERS) ? VOICE_CHANNEL_LIMIT : own;
        const member = vServer?.members.find((m) => m.userId.toString() === userId);
        const serverMuted = !!member?.voiceMuted;
        const serverDeafened = !!member?.voiceDeafened;
        const canSpeak = hasPermission(vPerms, Permissions.SPEAK_VOICE) && !serverMuted;
        const serverId = String(channel.serverId);
        const joined = await joinVoice(
          {
            channelId,
            serverId,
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
          },
          limit
        );
        if (!joined) {
          callback?.({ success: false, error: `This voice channel is full (${limit} people).` });
          return;
        }
        // the tab was closed while joining: its disconnect found nothing to clean up
        if (socket.disconnected) return await handleVoiceDisconnect(io, userId, socket.id);

        const { previous } = joined;
        if (previous && previous.socketId !== socket.id) {
          // In voice from another tab or device: that one hands over to this one
          io.to(previous.socketId).emit('voiceKicked', { channelId: previous.channelId, elsewhere: true });
          io.in(previous.socketId).socketsLeave(`voice:${previous.channelId}`);
        }
        if (previous && previous.channelId !== channelId) {
          socket.leave(`voice:${previous.channelId}`);
          // the server you were in voice in, which may not be this one
          await emitVoiceState(io, previous.serverId, previous.channelId);
        }
        socket.join(`voice:${channelId}`);

        const users = await voiceUsersIn(channelId);
        io.to(`server:${serverId}`).emit('voiceStateUpdate', { channelId, users });
        callback?.({ success: true, users, canSpeak, serverMuted, serverDeafened } as never);
      } catch (error) {
        console.error('joinVoice error:', error);
        callback?.({ success: false, error: 'Failed to join voice' });
      }
    }
  );

  socket.on('leaveVoice', async (callback?: (res: { success: boolean }) => void) => {
    const left = await leaveVoice(userId, socket.id);
    if (left) {
      socket.leave(`voice:${left.channelId}`);
      await emitVoiceState(io, left.serverId, left.channelId);
    }
    callback?.({ success: true });
  });

  /** The voice entry of this socket (another tab of the same person can't change it) */
  const mine = async () => {
    const me = await findVoice(userId);
    return me?.socketId === socket.id ? me : null;
  };
  const change = async (to: Partial<VoiceUser>) => {
    const me = await patchVoice(userId, to, socket.id);
    if (me) await emitVoiceState(io, me.serverId, me.channelId);
  };

  // unmuting does nothing without Speak or under a server mute, nor undeafening under a server deafen
  socket.on('voiceToggleMute', (muted: boolean) => change({ muted }));
  socket.on('voiceToggleDeafen', (deafened: boolean) => change({ deafened }));
  socket.on('voiceToggleCamera', (camera: boolean) => change({ camera }));
  // so viewers can clear the picture when the sharer stops
  socket.on('voiceScreenShare', (screenShare: boolean) => change({ screenShare }));

  /**
   * Soundboard: pass a sound's id to everyone in the call (each app makes the sound itself).
   * Needs a voice of your own: not without Speak, under a server mute, or while deafened.
   */
  socket.on('voiceSound', async (sound: string, callback?: (res: { success: boolean; error?: string }) => void) => {
    const reply = typeof callback === 'function' ? callback : () => {};
    const me = await mine();
    if (!me) return reply({ success: false, error: "You aren't in a call." });
    if (me.suppressed) return reply({ success: false, error: "You can't play sounds here." });
    if (me.deafened) return reply({ success: false, error: 'Undeafen to play sounds.' });
    if (typeof sound !== 'string' || !/^[a-z-]{2,20}$/.test(sound))
      return reply({ success: false, error: 'Unknown sound.' });
    const wait = await sendWait(`sound:${userId}`);
    if (wait) return reply({ success: false, error: `That's a lot of sounds. Try again in ${wait}s.` });
    io.to(`voice:${me.channelId}`).emit('voiceSound', { userId, sound });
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
        const target = await findVoice(targetId);
        if (!target) return fail("They aren't in voice any more.");
        const from = target.channelId;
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
          await patchVoice(targetId, { serverDeafened: on });
          io.to(target.socketId).emit('voiceServerDeafened', { deafened: on });
          await emitVoiceState(io, serverId, from);
        } else if (data.action === 'disconnect') {
          await leaveVoice(targetId, target.socketId);
          io.in(target.socketId).socketsLeave(`voice:${from}`);
          io.to(target.socketId).emit('voiceKicked', { channelId: from });
          await emitVoiceState(io, serverId, from);
        } else {
          const dest = await Channel.findById(String(data.channelId ?? ''));
          if (!dest || dest.type !== 'voice' || String(dest.serverId) !== serverId || String(dest._id) === from)
            return fail('Pick another voice channel in this server.');
          if (!hasPermission(channelPermsFor(actor, dest), Permissions.MOVE_MEMBERS))
            return fail("You can't move people into that channel.");
          if ((await voiceUsersIn(String(dest._id))).length >= VOICE_CHANNEL_LIMIT)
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
  const inMyCall = async (socketId: string) => {
    const all = await allVoice();
    const me = all.find((e) => e.socketId === socket.id);
    return !!me && all.some((e) => e.socketId === socketId && e.channelId === me.channelId);
  };

  // Legacy signaling support (offer/answer/ICE separately)
  socket.on('voiceOffer', async (data: { targetSocketId: string; offer: unknown }) => {
    if (!(await inMyCall(data?.targetSocketId))) return;
    io.to(data.targetSocketId).emit('voiceOffer', {
      fromSocketId: socket.id,
      fromUserId: userId,
      offer: data.offer,
    });
  });

  socket.on('voiceAnswer', async (data: { targetSocketId: string; answer: unknown }) => {
    if (!(await inMyCall(data?.targetSocketId))) return;
    io.to(data.targetSocketId).emit('voiceAnswer', {
      fromSocketId: socket.id,
      answer: data.answer,
    });
  });

  socket.on('voiceIceCandidate', async (data: { targetSocketId: string; candidate: unknown }) => {
    if (!(await inMyCall(data?.targetSocketId))) return;
    io.to(data.targetSocketId).emit('voiceIceCandidate', {
      fromSocketId: socket.id,
      candidate: data.candidate,
    });
  });

  // Viewer requests a fresh offer from a peer (e.g. to get screen share stream when renegotiation was missed)
  socket.on('voiceRequestOffer', async (data: { targetSocketId: string }) => {
    if (!(await inMyCall(data?.targetSocketId))) return;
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
      for (const e of await allVoice()) {
        if (mineToo.has(e.serverId)) (states[e.channelId] ??= []).push(...forClients([e]));
      }
    } catch (error) {
      console.error('getVoiceStates error:', error);
    }
    callback?.(states);
  });
}

export async function handleVoiceDisconnect(io: Server, userId: string, socketId: string): Promise<void> {
  // closing another tab mustn't drop the one that's in voice
  const left = await leaveVoice(userId, socketId);
  if (left) await emitVoiceState(io, left.serverId, left.channelId);
}
