/**
 * @file voice.test.ts
 * @description Unit test: mỗi người một phiên voice. Vào voice từ tab khác thì tab mới thay chỗ;
 * đóng tab không ở trong voice thì không làm rớt tab đang ở trong voice.
 */

jest.mock('../../../src/models/Channel', () => ({
  Channel: { findById: jest.fn(() => Promise.resolve(null)) },
}));

import type { Server, Socket } from 'socket.io';
import { handleVoiceDisconnect, registerVoiceHandlers } from '../../../src/socket/handlers/voice.handler';
import { findVoice, joinVoice, voiceUsersIn, type VoiceUser } from '../../../src/socket/voiceStore';

const user = (socketId: string, userId = 'u1'): VoiceUser => ({
  socketId,
  userId,
  muted: false,
  deafened: false,
  camera: false,
  screenShare: false,
});
const addVoiceUser = (channelId: string, u: VoiceUser) => joinVoice({ ...u, channelId, serverId: 'srv' }, 8);
const io = { to: () => ({ emit: () => {} }) } as unknown as Server;

describe('voice sessions', () => {
  it('a second tab joining takes over the first one’s place', async () => {
    await addVoiceUser('c1', user('tabA'));
    await addVoiceUser('c1', user('tabB'));
    expect(await voiceUsersIn('c1')).toHaveLength(1);
    expect((await findVoice('u1'))?.socketId).toBe('tabB');
  });

  it('closing the other tab keeps you in voice; closing the voice tab takes you out', async () => {
    await handleVoiceDisconnect(io, 'u1', 'tabA');
    expect((await findVoice('u1'))?.socketId).toBe('tabB');
    await handleVoiceDisconnect(io, 'u1', 'tabB');
    expect(await findVoice('u1')).toBeNull();
  });
});

describe('soundboard', () => {
  const sent: { room: string; event: string; data: unknown }[] = [];
  const soundIo = {
    to: (room: string) => ({ emit: (event: string, data: unknown) => sent.push({ room, event, data }) }),
  } as unknown as Server;

  /** A signed-in socket: returns a way to play a sound and read the reply */
  const connect = (userId: string, socketId: string) => {
    const on: Record<string, (...a: unknown[]) => void> = {};
    registerVoiceHandlers(
      soundIo,
      { id: socketId, on: (e: string, f: never) => (on[e] = f) } as unknown as Socket,
      userId
    );
    return (sound: unknown) =>
      new Promise<{ success: boolean; error?: string }>((reply) => on.voiceSound(sound, reply));
  };
  beforeEach(() => (sent.length = 0));

  it('plays to the call you are in, and only there', async () => {
    await addVoiceUser('room', user('s1', 'anna'));
    expect(await connect('anna', 's1')('quack')).toEqual({ success: true });
    expect(sent).toEqual([{ room: 'voice:room', event: 'voiceSound', data: { userId: 'anna', sound: 'quack' } }]);
  });

  it('refuses outside a call, from another tab, without a voice, deafened, or with a bad id', async () => {
    expect((await connect('nobody', 'x')('quack')).success).toBe(false);
    await addVoiceUser('room', user('s2', 'ben'));
    expect((await connect('ben', 'otherTab')('quack')).success).toBe(false);
    expect((await connect('ben', 's2')({ $gt: '' })).success).toBe(false);
    expect((await connect('ben', 's2')('<script>')).success).toBe(false);
    await addVoiceUser('room', { ...user('s2', 'ben'), suppressed: true });
    expect((await connect('ben', 's2')('quack')).success).toBe(false);
    await addVoiceUser('room', { ...user('s2', 'ben'), deafened: true });
    expect((await connect('ben', 's2')('quack')).success).toBe(false);
    expect(sent).toHaveLength(0);
  });

  it('stops someone spamming', async () => {
    await addVoiceUser('room', user('s3', 'cara'));
    const play = connect('cara', 's3');
    const all = await Promise.all(Array.from({ length: 8 }, () => play('quack')));
    const ok = all.filter((r) => r.success);
    expect(ok).toHaveLength(5);
    expect((await play('quack')).error).toMatch(/Try again in/);
  });
});
