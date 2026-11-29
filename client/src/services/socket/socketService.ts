import { io, Socket, type ManagerOptions, type SocketOptions } from 'socket.io-client';
import { useAuthStore } from '../../stores/useAuthStore';
import { refreshSession } from '../api/session';

// Production (Docker): empty, so the socket uses the page's own address and goes through Nginx's
// /socket.io/ proxy. Development: the API runs separately on :5000.
const SOCKET_URL: string | undefined =
  import.meta.env.VITE_SOCKET_URL || (import.meta.env.DEV ? 'http://localhost:5000' : undefined);

/** Fired on window after the socket comes back, so open views can catch up on what they missed. */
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
  if (socket) {
    socket.disconnect();
    socket = null;
  }
  hasConnectedBefore = false;
  keptRooms.clear();
}
