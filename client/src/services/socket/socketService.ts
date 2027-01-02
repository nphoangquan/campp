import { io, Socket, type ManagerOptions, type SocketOptions } from 'socket.io-client';
import { useAuthStore } from '../../stores/useAuthStore';
import { refreshSession } from '../api/session';
import { flushDeletes } from '../../utils/pendingDeletes';

// Production (Docker): empty, so the socket uses the page's own address and goes through Nginx's
// /socket.io/ proxy. Development: the API runs separately on :5000.
const SOCKET_URL: string | undefined =
  import.meta.env.VITE_SOCKET_URL || (import.meta.env.DEV ? 'http://localhost:5000' : undefined);

/**
 * Fired on window after the socket comes back, so open views can catch up on what they missed. With
 * detail 'catchUp' the connection itself held (so calls did too), but the server missed some events.
 */
export const SOCKET_RECONNECTED_EVENT = 'camp:socket-reconnected';

let socket: Socket | null = null;
let hasConnectedBefore = false;
let refreshingAuth = false;

/**
 * Rooms the open views need (the current channel, the open DM). The server forgets them when a
 * connection drops, so they're joined again on every reconnect. Key: "joinChannel:<id>".
 */
const keptRooms = new Map<string, { event: string; id: string }>();

export function getSocket(): Socket | null {
  return socket;
}

/**
 * Join a room and keep it across reconnects until the returned function is called.
 * `event` is the join event the server listens for ('joinChannel', 'joinDM').
 */
export function stayInRoom(event: 'joinChannel' | 'joinDM', id: string): () => void {
  const key = `${event}:${id}`;
  keptRooms.set(key, { event, id });
  socket?.emit(event, id);
  return () => {
    keptRooms.delete(key);
  };
}

/**
 * Send something and always get an answer back: if the connection drops or the server stays quiet,
 * the reply is a failure instead of never coming (which left messages "sending" for good). While
 * offline it waits, as the Reconnecting banner promises, and goes out once the connection is back.
 */
export function ask<T extends { success: boolean; error?: string; noAnswer?: boolean }>(
  event: string,
  data: unknown,
  reply: (res: T) => void
): void {
  if (!socket) return reply({ success: false, error: "You're offline" } as T);
  if (!socket.connected) {
    socket.once('connect', () => ask(event, data, reply));
    return;
  }
  socket
    .timeout(10000)
    .emit(event, data, (err: Error | null, res: T) =>
      reply(err ? ({ success: false, noAnswer: true, error: "Camp didn't answer. Check your connection" } as T) : res)
    );
}

/**
 * `ask` for a new message. No answer doesn't mean it wasn't saved (the connection or the server can
 * go away in between), so it's sent again with the same nonce, and the server saves it only once.
 * shortcut: after the last try it goes back in the box and a resend is a new message; keep the nonce
 * with the draft if that ever shows up as a double.
 */
export function askToSend<T extends { success: boolean; error?: string; noAnswer?: boolean }>(
  event: 'sendMessage' | 'sendDM',
  data: object,
  reply: (res: T) => void
): void {
  // not crypto.randomUUID: browsers only have it on https and localhost
  const message = { ...data, nonce: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}` };
  const attempt = (left: number) =>
    ask<T>(event, message, (res) => (res.noAnswer && left > 0 ? attempt(left - 1) : reply(res)));
  attempt(2);
}

export function connectSocket(): Socket {
  if (socket) return socket;

  const options: Partial<ManagerOptions & SocketOptions> = {
    // Read the token at every (re)connect, so a refreshed token is used, never the one from login.
    auth: (cb) => cb({ token: useAuthStore.getState().accessToken }),
    transports: ['websocket'],
    reconnection: true,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 10000,
  };
  socket = SOCKET_URL ? io(SOCKET_URL, options) : io(options);

  socket.on('connect', () => {
    for (const { event, id } of keptRooms.values()) socket?.emit(event, id);
    if (hasConnectedBefore) window.dispatchEvent(new Event(SOCKET_RECONNECTED_EVENT));
    hasConnectedBefore = true;
  });

  // spread out, or everyone's app would ask for messages in the same instant
  socket.on('catchUp', () =>
    window.setTimeout(
      () => window.dispatchEvent(new CustomEvent(SOCKET_RECONNECTED_EVENT, { detail: 'catchUp' })),
      Math.random() * 3000
    )
  );

  // The server's auth check refused the token (it expired while we were away). Socket.IO doesn't
  // retry these by itself: get a fresh token and connect again. A dead session signs out.
  socket.on('connect_error', async (error) => {
    if (!/token/i.test(error.message) || refreshingAuth) return;
    refreshingAuth = true;
    try {
      const r = await refreshSession();
      if (r.status === 'ok') {
        useAuthStore.getState().setAccessToken(r.accessToken);
        socket?.connect();
      } else if (r.status === 'expired') {
        useAuthStore.getState().logout();
      } else {
        window.setTimeout(() => socket?.connect(), r.retryAfterMs);
      }
    } finally {
      refreshingAuth = false;
    }
  });

  return socket;
}

export function disconnectSocket(): void {
  flushDeletes();
  if (socket) {
    socket.disconnect();
    socket = null;
  }
  hasConnectedBefore = false;
  keptRooms.clear();
}
