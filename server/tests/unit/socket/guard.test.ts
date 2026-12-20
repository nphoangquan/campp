/**
 * @file guard.test.ts
 * @description Unit test: gói tin socket sai kiểu hoặc gửi dồn dập không tới được hàm xử lý, và lỗi
 * trong hàm xử lý không làm dừng server.
 */

import { readdirSync, readFileSync } from 'fs';
import path from 'path';
import type { Socket } from 'socket.io';
import { guardSocket, validArgs } from '../../../src/socket/guard';

type Fn = (...args: unknown[]) => unknown;

/** A fake socket: `send` runs an event the way socket.io does (middleware, then the listener). */
function connect() {
  const on: Record<string, Fn> = {};
  let middleware: (packet: unknown[], next: () => void) => void = () => {};
  const socket = { use: (f: typeof middleware) => (middleware = f), on: (e: string, f: Fn) => (on[e] = f) };
  guardSocket(socket as unknown as Socket);
  const send = (event: string, ...args: unknown[]) => {
    let result: unknown;
    middleware([event, ...args], () => (result = on[event]?.(...args)));
    return result;
  };
  return { socket: socket as unknown as Socket, send };
}

it('lets well-formed events through, with their reply callback', () => {
  const { socket, send } = connect();
  const handler = jest.fn();
  socket.on('typingStart', handler);
  socket.on('sendMessage', handler);
  socket.on('leaveVoice', handler);
  const reply = jest.fn();
  send('typingStart', 'c1');
  send('sendMessage', { channelId: 'c1' }, reply);
  send('leaveVoice');
  expect(handler.mock.calls).toEqual([['c1'], [{ channelId: 'c1' }, reply], []]);
});

it('drops the message that used to stop the server, and other wrong shapes', () => {
  const { socket, send } = connect();
  const handler = jest.fn();
  for (const e of ['typingStart', 'voiceToggleCamera', 'sendMessage', 'leaveVoice']) socket.on(e, handler);
  send('typingStart', { toString: 1, valueOf: 1 });
  send('typingStart', 'x'.repeat(101));
  send('typingStart');
  send('voiceToggleCamera', { big: 'payload' });
  send('sendMessage', null);
  send('sendMessage', { channelId: 'c1' }, 'not a callback');
  send('leaveVoice', 'extra');
  expect(handler).not.toHaveBeenCalled();
  const reply = jest.fn();
  send('sendMessage', [], reply);
  expect(reply).toHaveBeenCalledWith({ success: false, error: 'Invalid request' });
});

it('logs an error in a handler instead of throwing it', async () => {
  const log = jest.spyOn(console, 'error').mockImplementation(() => {});
  const { socket, send } = connect();
  socket.on('joinServer', () => {
    throw new Error('boom');
  });
  await expect(send('joinServer', 's1')).resolves.toBeUndefined();
  expect(log).toHaveBeenCalled();
  log.mockRestore();
});

it('stops a flood, then lets the person go on', () => {
  jest.useFakeTimers();
  const { socket, send } = connect();
  const handler = jest.fn();
  socket.on('typingStart', handler);
  for (let i = 0; i < 600; i++) send('typingStart', 'c1');
  expect(handler).toHaveBeenCalledTimes(500);
  jest.advanceTimersByTime(10_000);
  send('typingStart', 'c1');
  expect(handler).toHaveBeenCalledTimes(501);
  jest.useRealTimers();
});

it('knows every event the server listens to', () => {
  const dir = path.join(__dirname, '../../../src/socket');
  const files = [path.join(dir, 'index.ts'), ...readdirSync(`${dir}/handlers`).map((f) => `${dir}/handlers/${f}`)];
  const events = files.flatMap((f) =>
    [...readFileSync(f, 'utf8').matchAll(/socket\.on\(\s*'(\w+)'/g)].map((m) => m[1])
  );
  expect(events.length).toBeGreaterThan(25);
  const known = (e: string) => [['x'], [true], [{}], []].some((args) => validArgs(e, args));
  expect(events.filter((e) => e !== 'disconnect' && !known(e))).toEqual([]);
});
