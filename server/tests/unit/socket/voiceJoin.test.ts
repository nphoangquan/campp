/**
 * @file voiceJoin.test.ts
 * @description Unit test: vào voice thì tên và ảnh đi kèm (biệt danh/ảnh trong server được ưu tiên),
 * để người đang mở server khác vẫn thấy đúng ai trong phòng; phòng đầy 8 người thì từ chối.
 */

const people: Record<string, object> = {};
jest.mock('../../../src/models/Channel', () => ({
  Channel: { findById: jest.fn(async () => ({ type: 'voice', serverId: 'srv', userLimit: 0 })) },
}));
jest.mock('../../../src/models/Server', () => ({
  Server: {
    findById: jest.fn(async () => ({
      members: [
        { userId: 'anna', nickname: 'Boss', avatar: '/server.png' },
        { userId: 'ben', nickname: '', avatar: '' },
      ],
    })),
  },
}));
jest.mock('../../../src/models/User', () => ({
  User: { findById: (id: string) => ({ select: () => ({ lean: async () => people[id] ?? null }) }) },
}));
jest.mock('../../../src/utils/memberPermissions', () => ({
  getMemberAccess: jest.fn(async () => ({})),
  // everything but Move Members (which may pass a channel's own limit)
  channelPermsFor: () => jest.requireActual('../../../src/utils/permissions').Permissions.CONNECT_VOICE,
  rankOf: () => 0,
}));

import type { Server, Socket } from 'socket.io';
import { registerVoiceHandlers } from '../../../src/socket/handlers/voice.handler';
import type { VoiceUser } from '../../../src/socket/voiceStore';

type Reply = { success: boolean; users?: VoiceUser[]; error?: string };
const io = { to: () => ({ emit: () => {} }) } as unknown as Server;
const join = (userId: string, channelId: string) => {
  const on: Record<string, (...a: unknown[]) => void> = {};
  const socket = { id: `s-${userId}`, join: () => {}, leave: () => {}, on: (e: string, f: () => void) => (on[e] = f) };
  registerVoiceHandlers(io, socket as unknown as Socket, userId);
  return new Promise<Reply>((ok) => on.joinVoice(channelId, ok));
};

it('sends the name and picture people go by in that server', async () => {
  people.anna = { username: 'anna', displayName: 'Anna', avatar: '/anna.png' };
  people.ben = { username: 'ben', displayName: 'Ben', avatar: '/ben.png' };
  await join('anna', 'room');
  const { users } = await join('ben', 'room');
  expect(users?.map((u) => [u.displayName, u.avatar])).toEqual([
    ['Boss', '/server.png'],
    ['Ben', '/ben.png'],
  ]);
});

it('keeps a room to 8 even when everyone joins at once', async () => {
  const replies = await Promise.all(Array.from({ length: 10 }, (_, i) => join(`p${i}`, 'full')));
  expect(replies.filter((r) => r.success)).toHaveLength(8);
});
