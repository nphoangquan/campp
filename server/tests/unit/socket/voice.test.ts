/**
 * @file voice.test.ts
 * @description Unit test: mỗi người một phiên voice. Vào voice từ tab khác thì tab mới thay chỗ;
 * đóng tab không ở trong voice thì không làm rớt tab đang ở trong voice.
 */

jest.mock('../../../src/models/Channel', () => ({
  Channel: { findById: jest.fn(() => Promise.resolve(null)) },
}));

import type { Server } from 'socket.io';
import {
  addVoiceUser,
  getVoiceUsers,
  handleVoiceDisconnect,
  voiceSocketOf,
  type VoiceUser,
} from '../../../src/socket/handlers/voice.handler';

const user = (socketId: string, userId = 'u1'): VoiceUser => ({
  socketId,
  userId,
  muted: false,
  deafened: false,
  camera: false,
  screenShare: false,
});
const io = {} as Server;

describe('voice sessions', () => {
  it('a second tab joining takes over the first one’s place', () => {
    addVoiceUser('c1', user('tabA'));
    addVoiceUser('c1', user('tabB'));
    expect(getVoiceUsers('c1')).toHaveLength(1);
    expect(voiceSocketOf('u1')).toBe('tabB');
  });

  it('closing the other tab keeps you in voice; closing the voice tab takes you out', () => {
    handleVoiceDisconnect(io, 'u1', 'tabA');
    expect(voiceSocketOf('u1')).toBe('tabB');
    handleVoiceDisconnect(io, 'u1', 'tabB');
    expect(voiceSocketOf('u1')).toBeNull();
  });
});
