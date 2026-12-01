/**
 * @file presence.test.ts
 * @description Unit test: một kết nối ngắt (tải lại trang, tab thứ hai đóng) không được đánh dấu
 * người dùng offline khi họ vẫn còn kết nối khác.
 */

jest.mock('../../../src/models/User', () => ({ User: { findByIdAndUpdate: jest.fn(() => Promise.resolve()) } }));

import type { Server, Socket } from 'socket.io';
import { User } from '../../../src/models/User';
import { handlePresenceDisconnect } from '../../../src/socket/handlers/presence.handler';

function fakes(stillConnected: number) {
  const emit = jest.fn();
  const io = { in: jest.fn(() => ({ fetchSockets: () => Promise.resolve(new Array(stillConnected).fill({})) })) };
  const socket = { broadcast: { emit } };
  return { io: io as unknown as Server, socket: socket as unknown as Socket, emit };
}

describe('handlePresenceDisconnect', () => {
  beforeEach(() => jest.clearAllMocks());

  it('stays online while another connection is open', async () => {
    const { io, socket, emit } = fakes(1);
    await handlePresenceDisconnect(io, socket, 'u1');
    expect(User.findByIdAndUpdate).not.toHaveBeenCalled();
    expect(emit).not.toHaveBeenCalled();
  });

  it('goes offline when the last connection closes', async () => {
    const { io, socket, emit } = fakes(0);
    await handlePresenceDisconnect(io, socket, 'u1');
    expect(User.findByIdAndUpdate).toHaveBeenCalledWith('u1', { status: 'offline' });
    expect(emit).toHaveBeenCalledWith('userStatusChanged', { userId: 'u1', status: 'offline' });
  });
});
