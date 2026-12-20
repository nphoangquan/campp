/**
 * @file presence.test.ts
 * @description Unit test: một kết nối ngắt không đánh dấu người dùng offline khi họ còn kết nối
 * khác; trạng thái chỉ gửi tới server, bạn bè và người từng nhắn riêng, không gửi cả app.
 */

jest.mock('../../../src/models/User', () => ({
  User: {
    findByIdAndUpdate: jest.fn(() => Promise.resolve()),
    findById: jest.fn(() => ({
      select: () => ({ lean: () => Promise.resolve({ servers: ['s1'], friends: ['f1', 'u1'] }) }),
    })),
  },
}));
jest.mock('../../../src/models/Conversation', () => ({
  Conversation: { find: jest.fn(() => ({ distinct: () => Promise.resolve(['u1', 'd1', 'f1']) })) },
}));

import type { Server, Socket } from 'socket.io';
import { User } from '../../../src/models/User';
import { handlePresenceDisconnect, presenceRooms } from '../../../src/socket/handlers/presence.handler';

function fakes(stillConnected: number) {
  const emit = jest.fn();
  const to = jest.fn(() => ({ emit }));
  const io = { in: jest.fn(() => ({ fetchSockets: () => Promise.resolve(new Array(stillConnected).fill({})) })) };
  return { io: io as unknown as Server, socket: { to } as unknown as Socket, emit, to };
}

describe('presence', () => {
  beforeEach(() => jest.clearAllMocks());

  it('reaches servers, friends and DM partners only, never yourself', async () => {
    expect((await presenceRooms('u1')).sort()).toEqual(['server:s1', 'user:d1', 'user:f1']);
  });

  it('stays online while another connection is open', async () => {
    const { io, socket, emit } = fakes(1);
    await handlePresenceDisconnect(io, socket, 'u1');
    expect(User.findByIdAndUpdate).not.toHaveBeenCalled();
    expect(emit).not.toHaveBeenCalled();
  });

  it('goes offline when the last connection closes, to those rooms', async () => {
    const { io, socket, emit, to } = fakes(0);
    await handlePresenceDisconnect(io, socket, 'u1');
    expect(User.findByIdAndUpdate).toHaveBeenCalledWith('u1', { status: 'offline' });
    expect(to).toHaveBeenCalledWith(expect.arrayContaining(['server:s1', 'user:f1', 'user:d1']));
    expect(emit).toHaveBeenCalledWith('userStatusChanged', { userId: 'u1', status: 'offline' });
  });
});
