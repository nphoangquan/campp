/**
 * @file send-once.test.ts
 * @description Gửi lại cùng một tin (mất mạng, server tắt trước khi kịp trả lời) chỉ lưu một bản,
 * ở kênh và tin nhắn riêng, kể cả khi hai lần gửi tới cùng lúc hoặc kênh đang bật slow mode.
 */
import type { Server as IO, Socket } from 'socket.io';
import { Channel } from '../../../src/models/Channel';
import { Conversation } from '../../../src/models/Conversation';
import { DirectMessage } from '../../../src/models/DirectMessage';
import { Message } from '../../../src/models/Message';
import { User } from '../../../src/models/User';
import { Server } from '../../../src/models/Server';
import { registerDMHandlers } from '../../../src/socket/handlers/dm.handler';
import { registerMessageHandlers } from '../../../src/socket/handlers/message.handler';
import { conversationBetween } from '../../../src/utils/conversation';
import { buildWorld, connectTestDb, disconnectTestDb, type Who, type World } from '../../helpers/world';

type Reply = { success: boolean; error?: string; message?: { _id: unknown; nonce?: string } };
type Handler = (data: unknown, reply: (r: Reply) => void) => void;

let w: World;
const emitted = jest.fn();
const io = { to: () => ({ emit: emitted }) } as unknown as IO;

beforeAll(connectTestDb);
afterAll(disconnectTestDb);
beforeEach(async () => {
  emitted.mockClear();
  await Promise.all([User, Server, Message, DirectMessage, Conversation].map((m) => m.deleteMany({} as never)));
  w = await buildWorld();
});

/** Sends as this person, straight to the handlers */
function sender(who: Who) {
  const handlers = new Map<string, Handler>();
  const socket = { on: (event: string, fn: Handler) => handlers.set(event, fn) } as unknown as Socket;
  registerMessageHandlers(io, socket, w.ids[who]);
  registerDMHandlers(io, socket, w.ids[who]);
  return (event: 'sendMessage' | 'sendDM', data: object) => new Promise<Reply>((ok) => handlers.get(event)!(data, ok));
}

const cases = [
  ['sendMessage', async () => ({ channelId: w.general }), Message],
  [
    'sendDM',
    async () => ({ conversationId: String(await conversationBetween(w.ids.member, w.ids.mod)) }),
    DirectMessage,
  ],
] as const;

describe.each(cases)('%s', (event, place, model) => {
  const count = () => (model as typeof Message).countDocuments({});

  it('saves a repeated send once and answers with the same message', async () => {
    const send = sender('member');
    const message = { ...(await place()), content: 'hello', nonce: 'n1' };
    const first = await send(event, message);
    const again = await send(event, message);
    expect(first.success).toBe(true);
    expect(again.success).toBe(true);
    expect(String(again.message!._id)).toBe(String(first.message!._id));
    expect(first.message).not.toHaveProperty('nonce', 'n1'); // stays on the server
    expect(await count()).toBe(1);
  });

  it('saves it once when both attempts arrive together', async () => {
    const send = sender('member');
    const message = { ...(await place()), content: 'hello', nonce: 'n1' };
    const rs = await Promise.all([1, 2, 3].map(() => send(event, message)));
    expect(rs.map((r) => r.success)).toEqual([true, true, true]);
    expect(new Set(rs.map((r) => String(r.message!._id))).size).toBe(1);
    expect(await count()).toBe(1);
  });

  it('keeps the same words sent twice on purpose, and other people’s messages', async () => {
    const where = await place();
    const mine = sender('member');
    await mine(event, { ...where, content: 'ok', nonce: 'n1' });
    await mine(event, { ...where, content: 'ok', nonce: 'n2' });
    await mine(event, { ...where, content: 'ok' }); // an app from before the nonce
    await mine(event, { ...where, content: 'ok' });
    await sender('mod')(event, { ...where, content: 'ok', nonce: 'n1' });
    expect(await count()).toBe(5);
  });

  it('refuses a nonce that is not plain text', async () => {
    const r = await sender('member')(event, { ...(await place()), content: 'hi', nonce: { $ne: null } });
    expect(r.success).toBe(false);
    expect(await count()).toBe(0);
  });
});

it('does not hold a repeat back in slow mode, and does not bring back a deleted message', async () => {
  await Channel.updateOne({ _id: w.general }, { slowModeSeconds: 60 });
  const send = sender('member');
  const message = { channelId: w.general, content: 'slow', nonce: 'n1' };
  await send('sendMessage', message);
  expect((await send('sendMessage', message)).success).toBe(true);
  expect(emitted).toHaveBeenCalledTimes(1); // shown to those a stopped server never told
  expect((await send('sendMessage', { ...message, nonce: 'n2' })).success).toBe(false);

  await Message.updateMany({}, { deleted: true });
  expect((await send('sendMessage', message)).success).toBe(true);
  expect(emitted).toHaveBeenCalledTimes(1);
});
