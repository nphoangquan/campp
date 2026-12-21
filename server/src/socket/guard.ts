import type { Socket } from 'socket.io';

/**
 * What each event's first argument must be; after it only the reply callback may follow. Handlers
 * can then trust the type, and an event missing from this list is never delivered: add new ones here.
 */
const STRING = new Set(
  (
    'joinServer leaveServer joinChannel leaveChannel joinDM leaveDM markDMRead dmTypingStart typingStart ' +
    'updateStatus deleteMessage joinVoice voiceSound getVoiceStates'
  ).split(' ')
);
const BOOLEAN = new Set(['voiceToggleMute', 'voiceToggleDeafen', 'voiceToggleCamera', 'voiceScreenShare']);
const OBJECT = new Set(
  (
    'sendMessage editMessage toggleReaction sendDM toggleDMReaction voiceModerate ' +
    'voiceOffer voiceAnswer voiceIceCandidate voiceRequestOffer'
  ).split(' ')
);

const MAX_STRING = 100; // ids, statuses and sound names
/** Far above real use: a full voice call connecting sends a few hundred set-up messages at once. */
const LIMIT = 500;
const WINDOW_MS = 10_000;

export function validArgs(event: string, args: unknown[]): boolean {
  if (event === 'leaveVoice') return args.length === 0;
  if (args.length !== 1) return false;
  const [a] = args;
  if (STRING.has(event)) return typeof a === 'string' && a.length <= MAX_STRING;
  if (BOOLEAN.has(event)) return typeof a === 'boolean';
  return OBJECT.has(event) && typeof a === 'object' && a !== null && !Array.isArray(a);
}

/**
 * Call before adding any listener. Malformed or flooding events never reach a handler, and an error
 * in a handler is logged: uncaught, one bad message would shut the server down for everyone.
 */
export function guardSocket(socket: Socket): void {
  let count = 0;
  let resetAt = 0;
  socket.use(([event, ...args], next) => {
    const ack = typeof args.at(-1) === 'function' ? (args.pop() as (res: unknown) => void) : undefined;
    const now = Date.now();
    if (now >= resetAt) {
      count = 0;
      resetAt = now + WINDOW_MS;
    }
    if (++count > LIMIT) return ack?.({ success: false, error: 'Too many actions at once. Wait a few seconds.' });
    if (!validArgs(event, args)) return ack?.({ success: false, error: 'Invalid request' });
    next();
  });

  const on = socket.on.bind(socket) as (event: string, fn: (...args: unknown[]) => void) => Socket;
  socket.on = ((event: string, handler: (...args: unknown[]) => unknown) =>
    on(event, async (...args) => {
      try {
        await handler(...args);
      } catch (error) {
        console.error(`Socket ${event} error:`, error);
      }
    })) as typeof socket.on;
}
