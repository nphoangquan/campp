// first: error reporting has to be set up before the modules it watches are loaded
import './instrument';
import * as Sentry from '@sentry/node';
import { createServer } from 'http';
import { Role } from './models/Role';
import { Permissions } from './utils/permissions';
import { startUploadCleanup } from './services/media';
import { startPlusSweep } from './services/plusOrders';
import mongoose from 'mongoose';
import { Server } from 'socket.io';
import app from './app';
import { connectDatabase } from './config/database';
import { env } from './config/env';
import { initSocket } from './socket';
import { User } from './models/User';
import { markShuttingDown } from './utils/lifecycle';
import { startEventNotices } from './controllers/event.controller';
import { connectRedis } from './config/redis';
import { startHeartbeat } from './socket/cluster';
import { startVoiceSpeakSweep } from './socket/handlers/voice.handler';

/** How long a shutdown may take before the process is stopped anyway. */
const SHUTDOWN_TIMEOUT_MS = 10_000;

async function main() {
  await Promise.all([connectDatabase(), connectRedis()]);
  // once: moderator roles made before Move/Deafen Members existed get them (voice moderation)
  await Role.collection
    .updateMany(
      { type: 'moderator', isSystemRole: true, voiceModBits: { $exists: false } },
      {
        $bit: { permissions: { or: Permissions.MOVE_MEMBERS | Permissions.DEAFEN_MEMBERS } },
        $set: { voiceModBits: true },
      }
    )
    .catch((e) => console.error('Role migration error:', e));

  const httpServer = createServer(app);

  const io = new Server(httpServer, {
    // the largest real message is a video call offer, well under this
    maxHttpBufferSize: 256 * 1024,
    cors: {
      origin: env.CLIENT_URL,
      credentials: true,
    },
  });

  initSocket(io);
  const cluster = await startHeartbeat(io);
  // Nobody is connected yet: people left "online" by a crash would look online until they came back.
  // With other servers running, they notice a crash themselves.
  if (cluster.alone) {
    await User.updateMany({ status: { $in: ['online', 'idle', 'dnd'] } }, { status: 'offline' }).catch((e) =>
      console.error('Presence reset error:', e)
    );
  }
  // "Starting now" notices for scheduled events
  const eventTimer = startEventNotices();
  // mutes in voice lift when they run out (text checks the date on every message)
  const voiceTimer = startVoiceSpeakSweep(io);
  // uploads started but never finished
  const uploadTimer = startUploadCleanup();
  // Camp Plus payments whose webhook never came
  const plusTimer = startPlusSweep();

  httpServer.listen(Number(env.PORT), () => {
    console.log(`Server running on port ${env.PORT} (${env.NODE_ENV})`);
  });

  /**
   * Graceful shutdown (Docker sends SIGTERM on stop/deploy; Ctrl+C sends SIGINT):
   * report unhealthy, stop taking connections, close sockets (clients reconnect to the next
   * instance), let in-flight requests finish, close MongoDB, then exit.
   */
  let stopping = false;
  const shutdown = (signal: string, exitCode = 0) => {
    if (stopping) return;
    stopping = true;
    markShuttingDown();
    clearInterval(eventTimer);
    clearInterval(voiceTimer);
    clearInterval(uploadTimer);
    clearInterval(plusTimer);
    console.log(`${signal} received, shutting down…`);

    const force = setTimeout(() => {
      console.error(`Shutdown took over ${SHUTDOWN_TIMEOUT_MS / 1000}s, exiting anyway`);
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    force.unref();

    // io.close() disconnects every socket and then closes the HTTP server, which waits for
    // in-flight requests; idle keep-alive connections are dropped so that wait can end.
    io.close(async (err) => {
      if (err && (err as NodeJS.ErrnoException).code !== 'ERR_SERVER_NOT_RUNNING') {
        console.error('Error closing the HTTP server:', err);
      }
      await cluster.stop();
      try {
        await mongoose.disconnect();
      } catch (dbErr) {
        console.error('Error closing MongoDB:', dbErr);
      }
      console.log('Shutdown complete');
      // send error reports still queued (a no-op when reporting is off)
      await Sentry.flush(2000);
      process.exit(exitCode);
    });
    httpServer.closeIdleConnections();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  // A crash still gets logged and a clean exit (Docker's restart policy brings it back).
  process.on('uncaughtException', (err) => {
    console.error('Uncaught exception:', err);
    shutdown('uncaughtException', 1);
  });
  process.on('unhandledRejection', (reason) => {
    console.error('Unhandled promise rejection:', reason);
  });
}

main().catch(async (error) => {
  console.error('Failed to start server:', error);
  await Sentry.flush(2000);
  process.exit(1);
});
