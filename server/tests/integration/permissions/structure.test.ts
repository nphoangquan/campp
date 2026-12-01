/**
 * @file structure.test.ts
 * @description Category thực thụ (emoji, private, chuyển kênh vào, quyền đồng bộ xuống kênh),
 * blueprint tạo server (module, kênh chỉ đọc / chỉ staff, role), remix server, đánh dấu chưa đọc / đã đọc cả server.
 * Cần MongoDB chạy ở MONGODB_URI.
 */

import { Category } from '../../../src/models/Category';
import { Channel } from '../../../src/models/Channel';
import { Role } from '../../../src/models/Role';
import { Server } from '../../../src/models/Server';
import { Message } from '../../../src/models/Message';
import { ReadState } from '../../../src/models/ReadState';
import { mergeBlueprint, BLUEPRINTS } from '../../../src/config/blueprints';
import { as, buildWorld, connectTestDb, disconnectTestDb, VIEW, SEND, type World } from '../../helpers/world';

let w: World;
const srv = (path = '') => `/api/servers/${w.serverId}${path}`;

beforeAll(async () => {
  await connectTestDb();
  w = await buildWorld();
});

afterAll(disconnectTestDb);

describe('categories', () => {
  let catId: string;

  it('creates a private category with an emoji and moves channels in (synced)', async () => {
    const res = await as(w, 'admin').post(srv('/categories'), {
      name: 'Staff',
      emoji: '🛡️',
      private: true,
      channelIds: [w.secret],
    });
    expect(res.status).toBe(201);
    catId = res.body.category._id;
    expect(res.body.category.emoji).toBe('🛡️');
    const secret = await Channel.findById(w.secret).lean();
    expect(String(secret!.categoryId)).toBe(catId);
    const everyone = secret!.permissionOverrides.find((o) => String(o.roleId) === w.roles.everyone);
    expect(everyone!.deny & VIEW).toBeTruthy();
    // members can't see it any more, moderators can
    expect((await as(w, 'member').get(`/api/channels/${w.secret}/messages`)).status).toBe(403);
    expect((await as(w, 'mod').get(`/api/channels/${w.secret}/messages`)).status).toBe(200);
  });

  it('refuses a non-emoji', async () => {
    expect((await as(w, 'admin').post(srv('/categories'), { name: 'x', emoji: 'abc' })).status).toBe(400);
  });

  it('gives new channels in a category its permissions', async () => {
    const ch = await as(w, 'admin').post(srv('/channels'), { name: 'mod-notes', type: 'text', categoryId: catId });
    const doc = await Channel.findById(ch.body.channel._id).lean();
    expect(doc!.permissionOverrides.length).toBeGreaterThan(0);
  });

  it('carries permission changes to synced channels only', async () => {
    // a channel with its own overrides keeps them
    const own = await as(w, 'admin').post(srv('/channels'), { name: 'own-rules', type: 'text', categoryId: catId });
    await as(w, 'admin').patch(`/api/servers/channels/${own.body.channel._id}/permissions`, {
      permissionOverrides: [{ roleId: w.roles.everyone, allow: 0, deny: SEND }],
    });
    const res = await as(w, 'admin').patch(`/api/servers/categories/${catId}/permissions`, { permissionOverrides: [] });
    expect(res.status).toBe(200);
    expect(res.body.syncedChannels).toBe(2); // secret + mod-notes
    expect((await Channel.findById(w.secret).lean())!.permissionOverrides).toHaveLength(0);
    expect((await Channel.findById(own.body.channel._id).lean())!.permissionOverrides).toHaveLength(1);
    // and can be synced back on demand
    expect((await as(w, 'admin').post(`/api/servers/channels/${own.body.channel._id}/permissions/sync`)).status).toBe(
      200
    );
    expect((await Channel.findById(own.body.channel._id).lean())!.permissionOverrides).toHaveLength(0);
  });

  it('needs Manage Roles for category permissions', async () => {
    expect(
      (await as(w, 'member').patch(`/api/servers/categories/${catId}/permissions`, { permissionOverrides: [] })).status
    ).toBe(403);
  });
});

describe('blueprints', () => {
  it('lists blueprints with modules and groups', async () => {
    const res = await as(w, 'member').get('/api/servers/templates');
    expect(res.body.templates.length).toBeGreaterThanOrEqual(10);
    expect(res.body.modules.map((m: { id: string }) => m.id)).toContain('staff-room');
  });

  it('merges modules without doubling channels', () => {
    const bp = BLUEPRINTS.find((b) => b.id === 'class')!;
    const plan = mergeBlueprint(bp, ['announcements', 'staff-room']);
    const names = plan.categories.flatMap((c) => c.channels.map((ch) => `${ch.type}:${ch.name}`));
    expect(new Set(names).size).toBe(names.length); // "announcements" is in both: added once
    expect(plan.categories[plan.categories.length - 1].name).toBe('Staff');
  });

  it('builds read-only and staff-only channels, roles and slow mode', async () => {
    const res = await as(w, 'member').post('/api/servers', {
      name: 'My class',
      templateId: 'class',
      modules: ['welcome', 'staff-room'],
    });
    expect(res.status).toBe(201);
    const sid = res.body.server._id;
    const roles = await Role.find({ serverId: sid }).lean();
    expect(roles.map((r) => r.name)).toEqual(expect.arrayContaining(['Teacher', 'TA', 'Student']));
    const memberRole = String(roles.find((r) => r.isSystemRole && r.type === 'member')!._id);
    const rules = await Channel.findOne({ serverId: sid, name: 'rules' }).lean();
    expect(rules!.permissionOverrides.find((o) => String(o.roleId) === memberRole)!.deny & SEND).toBeTruthy();
    const staffChat = await Channel.findOne({ serverId: sid, name: 'staff-chat' }).lean();
    expect(staffChat!.permissionOverrides.find((o) => String(o.roleId) === memberRole)!.deny & VIEW).toBeTruthy();
    const qa = await Channel.findOne({ serverId: sid, name: 'q-and-a' }).lean();
    expect(qa!.slowModeSeconds).toBe(15);
    const start = await Category.findOne({ serverId: sid, name: 'Start here' }).lean();
    expect(start!.position).toBe(0); // the welcome module comes first
  });
});

describe('remix', () => {
  it('copies structure and roles (never Administrator) from a server you manage', async () => {
    await Role.create({
      name: 'Helpers',
      type: 'member',
      color: '#123456',
      permissions: 1 | 128,
      position: 5,
      serverId: w.serverId,
      isSystemRole: false,
    });
    expect((await as(w, 'member').post('/api/servers', { name: 'Copy', remixFrom: w.serverId })).status).toBe(400);
    const res = await as(w, 'admin').post('/api/servers', { name: 'Remixed', remixFrom: w.serverId });
    expect(res.status).toBe(201);
    const sid = res.body.server._id;
    const copied = await Role.findOne({ serverId: sid, name: 'Helpers' }).lean();
    expect(copied!.permissions & 1).toBe(0);
    const src = await Channel.countDocuments({ serverId: w.serverId, type: { $ne: 'thread' } });
    expect(await Channel.countDocuments({ serverId: sid })).toBe(src);
    const s = await Server.findById(sid).lean();
    expect(s!.members).toHaveLength(1); // only the creator
  });
});

describe('read state', () => {
  it('marks a channel unread from a message', async () => {
    const msgs = await Message.insertMany([
      { channelId: w.general, serverId: w.serverId, authorId: w.ids.admin, content: 'a' },
      { channelId: w.general, serverId: w.serverId, authorId: w.ids.admin, content: 'b' },
    ]);
    await as(w, 'member').post(`/api/channels/${w.general}/read`);
    await as(w, 'member').post(`/api/channels/${w.general}/read`, { unreadFrom: String(msgs[0]._id) });
    const counts = await as(w, 'member').get(srv('/unread-counts'));
    expect(counts.body.unreadCounts[w.general]).toBeGreaterThanOrEqual(2);
  });

  it('marks a whole server read', async () => {
    expect((await as(w, 'member').post(srv('/read-all'))).status).toBe(200);
    const counts = await as(w, 'member').get(srv('/unread-counts'));
    expect(counts.body.unreadCounts[w.general]).toBeUndefined();
    expect(await ReadState.countDocuments({ userId: w.ids.member })).toBeGreaterThan(0);
    expect((await as(w, 'outsider').post(srv('/read-all'))).status).toBe(404);
  });
});
