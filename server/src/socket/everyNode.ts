import type { Server } from 'socket.io';
import { redis } from '../config/redis';

/**
 * Makes a function run on every Camp server, each looking only at the people connected to it. Asking
 * the other servers for their sockets (fetchSockets) would send everyone's headers, login cookie
 * included, through Redis on each call. Define these at the top of a module, so every server has them.
 */
let server: Server | null = null;
const handlers: Record<string, (...args: string[]) => void> = {};

export function onEveryNode<A extends string[]>(name: string, run: (io: Server, ...args: A) => Promise<void>) {
  const here = (...args: A) => {
    if (server) void run(server, ...args).catch((err) => console.error(`${name} error:`, (err as Error).message));
  };
  handlers[name] = (...args) => here(...(args as A));
  return (...args: A): void => {
    here(...args);
    // also while Redis is away: that it got lost is then noticed (cluster.ts)
    if (redis) server?.serverSideEmit('everyNode', name, ...args);
  };
}

export function listenEveryNode(io: Server): void {
  server = io;
  io.on('everyNode', (name: string, ...args: string[]) => handlers[name]?.(...args));
}
