/**
 * @file world.ts
 * @description Dữ liệu test dùng chung cho integration test về quyền.
 *
 * Tạo một server với owner, admin, moderator, member và hai người làm mục tiêu
 * (kick / ban / mute), role mặc định, kênh #general (công khai) và #secret.
 * Mỗi Jest worker dùng database riêng `campp-test-w<n>` (gốc từ MONGODB_URI trong
 * tests/setup/jest.setup.ts); database này bị xoá khi bắt đầu và khi kết thúc mỗi file test.
 */

import os from 'os';
import mongoose from 'mongoose';
import request from 'supertest';
import app from '../../src/app';
import { User } from '../../src/models/User';
import { Server } from '../../src/models/Server';
import { Channel } from '../../src/models/Channel';
import { Role } from '../../src/models/Role';
import { initDefaultRoles } from '../../src/controllers/role.controller';
import { signAccessToken } from '../../src/utils/jwt';

export type Who = 'owner' | 'admin' | 'mod' | 'member' | 'target' | 'target2' | 'outsider';

export interface World {
  serverId: string;
  ids: Record<Who, string>;
  tokens: Record<Who, string>;
  roles: { admin: string; moderator: string; everyone: string };
  general: string;
  secret: string;
}

/** Refuse anything but a test database, so a misconfigured env can't wipe real data. */
function assertTestDb(uri: string) {
  const name = uri.split('/').pop()?.split('?')[0] ?? '';
  if (!/test/i.test(name))
    throw new Error(`Refusing to run integration tests against "${name}"; use a *-test database.`);
}

/** One database per Jest worker, so test files running in parallel never wipe each other's data. */
export function workerUri(base: string): string {
  const worker = process.env.JEST_WORKER_ID ?? '1';
  return base.replace(/\/([^/?]+)(\?|$)/, (_m, name: string, q: string) => `/${name}-w${worker}${q}`);
}

export async function connectTestDb(): Promise<void> {
  const uri = workerUri(process.env.MONGODB_URI!);
  assertTestDb(uri);
  // The MongoDB driver loads `os` with a dynamic import(), which Jest's CommonJS sandbox can't
  // run; without it the handshake lacks its driver info and the server refuses the connection.
  // Handing the driver `os` directly avoids that (test-only; the app connects normally).
  await mongoose.connect(uri, { runtimeAdapters: { os } } as mongoose.ConnectOptions);
  await mongoose.connection.db!.dropDatabase();
  await Promise.all(Object.values(mongoose.models).map((m) => m.syncIndexes()));
}

export async function disconnectTestDb(): Promise<void> {
  await mongoose.connection.db?.dropDatabase();
  await mongoose.disconnect();
}

export async function buildWorld(): Promise<World> {
  const people: Who[] = ['owner', 'admin', 'mod', 'member', 'target', 'target2', 'outsider'];
  const users = await User.insertMany(
    people.map((w) => ({ username: `t_${w}`, email: `${w}@test.local`, passwordHash: 'x', displayName: w }))
  );
  const ids = Object.fromEntries(people.map((w, i) => [w, String(users[i]._id)])) as Record<Who, string>;
  const tokens = Object.fromEntries(
    people.map((w) => [w, signAccessToken({ userId: ids[w], email: `${w}@test.local` })])
  ) as Record<Who, string>;

  const role = (w: Who) => (w === 'owner' || w === 'admin' ? 'admin' : w === 'mod' ? 'moderator' : 'member');
  const server = await Server.create({
    name: 'Test server',
    ownerId: ids.owner,
    members: people.filter((w) => w !== 'outsider').map((w) => ({ userId: ids[w], role: role(w) })),
  });
  const serverId = String(server._id);
  await initDefaultRoles(serverId);
  const allRoles = await Role.find({ serverId });
  const byType = (t: string) => String(allRoles.find((r) => r.type === t)!._id);

  const [general, secret] = await Channel.insertMany([
    { name: 'general', type: 'text', serverId, position: 0 },
    { name: 'secret', type: 'text', serverId, position: 1 },
  ]);
  server.channels = [general._id, secret._id] as never;
  server.roles = allRoles.map((r) => r._id) as never;
  await server.save();

  return {
    serverId,
    ids,
    tokens,
    roles: { admin: byType('admin'), moderator: byType('moderator'), everyone: byType('member') },
    general: String(general._id),
    secret: String(secret._id),
  };
}

/** supertest with someone's token: as(world, 'mod').get('/api/...') */
export function as(world: World, who: Who) {
  const auth = (r: request.Test) => r.set('Authorization', `Bearer ${world.tokens[who]}`);
  return {
    get: (url: string) => auth(request(app).get(url)),
    post: (url: string, body: object = {}) => auth(request(app).post(url).send(body)),
    patch: (url: string, body: object = {}) => auth(request(app).patch(url).send(body)),
    delete: (url: string) => auth(request(app).delete(url)),
    put: (url: string, body: object = {}) => auth(request(app).put(url).send(body)),
  };
}

export const VIEW = 1 << 8;
export const SEND = 1 << 7;
export const ATTACH = 1 << 9;
