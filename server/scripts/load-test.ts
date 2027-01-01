/**
 * Load test: many people connected at once, chatting at a set rate (docs/scaling.md).
 *
 *   MONGODB_URI=...campp-load JWT_ACCESS_SECRET=<the server's> TARGET=http://localhost:3000 \
 *     node --import tsx scripts/load-test.ts [people=1000] [seconds=6] [rates=20,40,80]
 *
 * Makes its own accounts in that database, which must be a throwaway one (its name has "load" in it)
 * that the server under test uses too. Delivery time is from sending to each reader's tab.
 */
process.env.JWT_REFRESH_SECRET ??= 'unused-by-the-load-test';
import { monitorEventLoopDelay } from 'perf_hooks';
import mongoose from 'mongoose';
import { io, type Socket } from 'socket.io-client';
import { initDefaultRoles } from '../src/controllers/role.controller';
import { Channel } from '../src/models/Channel';
import { Message } from '../src/models/Message';
import { Server } from '../src/models/Server';
import { User } from '../src/models/User';
import { signAccessToken } from '../src/utils/jwt';

const PER_SERVER = 50;
const people = Number(process.argv[2] ?? 1000);
const seconds = Number(process.argv[3] ?? 6);
const rates = (process.argv[4] ?? '20,40,80').split(',').map(Number);
const target = process.env.TARGET ?? 'http://localhost:3000';
const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const pct = (sorted: number[], p: number) => Math.round(sorted[Math.floor((sorted.length - 1) * p)] ?? NaN);

interface Person {
  id: string;
  serverId: string;
  channelId: string;
  socket?: Socket;
}

async function seed(): Promise<Person[]> {
  const run = Date.now().toString(36);
  const users = await User.insertMany(
    Array.from({ length: people }, (_, i) => ({
      username: `l${run}${i}`,
      email: `l${run}${i}@load.local`,
      passwordHash: 'x',
      displayName: `Load ${i}`,
    }))
  );
  const out: Person[] = [];
  for (let i = 0; i < users.length; i += PER_SERVER) {
    const members = users.slice(i, i + PER_SERVER);
    const server = await Server.create({
      name: `Load ${i / PER_SERVER}`,
      ownerId: members[0]._id,
      members: members.map((m, n) => ({ userId: m._id, role: n ? 'member' : 'admin' })),
    });
    await initDefaultRoles(String(server._id));
    const channel = await Channel.create({ name: 'general', type: 'text', serverId: server._id, position: 0 });
    await User.updateMany({ _id: { $in: members.map((m) => m._id) } }, { $set: { servers: [server._id] } });
    for (const m of members)
      out.push({ id: String(m._id), serverId: String(server._id), channelId: String(channel._id) });
  }
  return out;
}

async function main() {
  await mongoose.connect(process.env.MONGODB_URI!);
  if (!/load/.test(mongoose.connection.name)) throw new Error('Use a throwaway database with "load" in its name.');
  const all = await seed();
  const loop = monitorEventLoopDelay({ resolution: 10 });

  let delivery: number[] = [];
  const t0 = Date.now();
  let failed = 0;
  const connect = (p: Person) =>
    new Promise<void>((done) => {
      const s = io(target, {
        auth: { token: signAccessToken({ userId: p.id, email: 'x@load.local' }) },
        transports: ['websocket'],
        forceNew: true,
      });
      p.socket = s;
      const giveUp = setTimeout(() => (failed++, done()), 20_000);
      s.once('initialStatus', () => (clearTimeout(giveUp), done()));
      s.on('connect', () => s.emit('joinChannel', p.channelId));
      s.on('messageReceived', (m: { content: string }) => delivery.push(Date.now() - Number(m.content.split(' ')[1])));
    });
  for (let i = 0; i < all.length; i += 50) await Promise.all(all.slice(i, i + 50).map(connect));
  console.log(`${people - failed}/${people} connected in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  await wait(10_000); // the rush of everyone connecting at once must not count

  for (const rate of rates) {
    delivery = [];
    const answers: number[] = [];
    let sent = 0;
    let refused = 0;
    loop.reset();
    loop.enable();
    const start = Date.now();
    while (Date.now() - start < seconds * 1000) {
      // catch up with the clock: timers on Windows are too coarse for one timer per message
      while (sent < ((Date.now() - start) / 1000) * rate) {
        const p = all[(sent * 7919) % all.length];
        const at = Date.now();
        sent++;
        p.socket!.emit(
          'sendMessage',
          { channelId: p.channelId, serverId: p.serverId, content: `at ${at}` },
          (r: { success: boolean }) => (r.success ? answers.push(Date.now() - at) : refused++)
        );
      }
      await wait(5);
    }
    // what is still on its way gets 10 seconds
    const due = () => (sent - refused) * PER_SERVER;
    for (const end = Date.now() + 10_000; Date.now() < end && delivery.length < due();) await wait(100);
    loop.disable();
    answers.sort((a, b) => a - b);
    delivery.sort((a, b) => a - b);
    console.log(
      `${String(rate).padStart(4)} msg/s | answered ${answers.length}/${sent} (refused ${refused}) ` +
        `p50 ${pct(answers, 0.5)} p95 ${pct(answers, 0.95)} ms | delivered ${delivery.length}/${due()} ` +
        `p50 ${pct(delivery, 0.5)} p95 ${pct(delivery, 0.95)} p99 ${pct(delivery, 0.99)} ms | ` +
        `this script's own lag p99 ${Math.round(loop.percentile(99) / 1e6)} ms`
    );
    if (delivery.length < due()) {
      console.log('     more than it can carry, stopping here');
      break;
    }
  }
  all.forEach((p) => p.socket?.disconnect());
  await Message.deleteMany({ serverId: { $in: all.map((p) => p.serverId) } });
  await mongoose.disconnect();
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
