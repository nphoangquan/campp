/**
 * @file server-management.test.ts
 * @description Integration test cho quản lý server theo quyền (không còn "chỉ chủ server").
 *
 * - Kênh / danh mục cần Manage Channels; Overview và link mời cần Manage Server
 * - Sắp xếp kênh / danh mục chỉ nhận id của chính server đó; chuyển kênh giữa danh mục
 * - Role: cần Manage Roles, không ai trao được quyền mình không có, chỉ chủ server trao Administrator
 * - Chuyển quyền chủ server, đặt biệt danh
 * Cần MongoDB chạy ở MONGODB_URI (mặc định database `campp-test`).
 */

import { Server } from '../../../src/models/Server';
import { Category } from '../../../src/models/Category';
import { Channel } from '../../../src/models/Channel';
import { Role } from '../../../src/models/Role';
import { as, buildWorld, connectTestDb, disconnectTestDb, type World } from '../../helpers/world';

let w: World;
const srv = (path = '') => `/api/servers/${w.serverId}${path}`;
const ADMINISTRATOR = 1 << 0;
const MANAGE_ROLES = 1 << 3;
const SEND = 1 << 7;

beforeAll(async () => {
  await connectTestDb();
  w = await buildWorld();
});

afterAll(disconnectTestDb);

describe('channels and categories need Manage Channels, not ownership', () => {
  it('lets an admin create a channel and a category', async () => {
    expect((await as(w, 'admin').post(srv('/channels'), { name: 'by-admin', type: 'text' })).status).toBe(201);
    expect((await as(w, 'admin').post(srv('/categories'), { name: 'Admin stuff' })).status).toBe(201);
  });

  it('refuses a moderator and a member', async () => {
    expect((await as(w, 'mod').post(srv('/channels'), { name: 'nope', type: 'text' })).status).toBe(403);
    expect((await as(w, 'member').post(srv('/categories'), { name: 'nope' })).status).toBe(403);
  });
});

describe('server settings and invites need Manage Server', () => {
  it('lets an admin update the overview and replace the invite link', async () => {
    expect((await as(w, 'admin').patch(srv(), { description: 'Run by the admins' })).status).toBe(200);
    const before = (await Server.findById(w.serverId))!.inviteCode;
    expect((await as(w, 'admin').post(srv('/regenerate-invite'))).status).toBe(200);
    expect((await Server.findById(w.serverId))!.inviteCode).not.toBe(before);
  });

  it('refuses a member', async () => {
    expect((await as(w, 'member').patch(srv(), { description: 'x' })).status).toBe(403);
  });

  it('still keeps deleting the server to the owner', async () => {
    expect((await as(w, 'admin').delete(srv())).status).toBe(403);
  });
});

describe('reordering', () => {
  let categoryId: string;
  beforeAll(async () => {
    categoryId = String((await Category.create({ name: 'Moved here', serverId: w.serverId, position: 5 }))._id);
    await Server.updateOne({ _id: w.serverId }, { $push: { categories: categoryId } });
  });

  it('refuses channel ids from another server', async () => {
    const other = await Channel.create({
      name: 'elsewhere',
      type: 'text',
      serverId: '0123456789abcdef01234567',
      position: 0,
    });
    const res = await as(w, 'admin').patch(srv('/channels/reorder'), {
      categoryId: null,
      order: [w.general, String(other._id)],
    });
    expect(res.status).toBe(400);
    expect((await Channel.findById(other._id))!.position).toBe(0);
  });

  it('moves a channel into a category in the given order', async () => {
    const res = await as(w, 'admin').patch(srv('/channels/reorder'), { categoryId, order: [w.secret, w.general] });
    expect(res.status).toBe(200);
    const cat = await Category.findById(categoryId);
    expect(cat!.channels.map(String)).toEqual([w.secret, w.general]);
    expect(String((await Channel.findById(w.general))!.categoryId)).toBe(categoryId);
  });

  it('moves them back out to no category', async () => {
    const res = await as(w, 'admin').patch(srv('/channels/reorder'), {
      categoryId: null,
      order: [w.general, w.secret],
    });
    expect(res.status).toBe(200);
    expect((await Category.findById(categoryId))!.channels).toHaveLength(0);
    expect((await Channel.findById(w.general))!.categoryId).toBeNull();
  });

  it("requires a category order that lists exactly this server's categories", async () => {
    const all = (await Category.find({ serverId: w.serverId })).map((c) => String(c._id));
    expect((await as(w, 'admin').patch(srv('/categories/reorder'), { order: all.slice(1) })).status).toBe(400);
    expect((await as(w, 'admin').patch(srv('/categories/reorder'), { order: [...all].reverse() })).status).toBe(200);
  });
});

describe('roles', () => {
  it('needs Manage Roles (a moderator has none by default)', async () => {
    expect((await as(w, 'mod').post(srv('/roles'), { name: 'Helpers' })).status).toBe(403);
  });

  it('strips Administrator when an admin (not the owner) creates a role', async () => {
    const res = await as(w, 'admin').post(srv('/roles'), { name: 'Sneaky', permissions: ADMINISTRATOR | SEND });
    expect(res.status).toBe(201);
    expect(res.body.role.permissions & ADMINISTRATOR).toBe(0);
    expect(res.body.role.permissions & SEND).toBe(SEND);
  });

  it('lets only the owner hand out the admin role', async () => {
    expect((await as(w, 'admin').patch(srv(`/members/${w.ids.member}/role`), { role: 'admin' })).status).toBe(403);
    expect((await as(w, 'admin').patch(srv(`/members/${w.ids.member}/role`), { role: 'moderator' })).status).toBe(200);
    expect((await as(w, 'admin').patch(srv(`/members/${w.ids.member}/role`), { role: 'member' })).status).toBe(200);
  });

  it("won't let an admin hand out a custom role carrying Administrator", async () => {
    const powerful = await Role.create({
      name: 'Co-owner',
      type: 'member',
      permissions: ADMINISTRATOR,
      serverId: w.serverId,
      isSystemRole: false,
      position: 9,
    });
    const res = await as(w, 'admin').post(srv(`/members/${w.ids.member}/roles/${powerful._id}`));
    expect(res.status).toBe(403);
    expect((await as(w, 'owner').post(srv(`/members/${w.ids.member}/roles/${powerful._id}`))).status).toBe(200);
    await as(w, 'owner').delete(srv(`/members/${w.ids.member}/roles/${powerful._id}`));
  });

  it("keeps bits an admin can't grant when they edit a role", async () => {
    const role = await Role.create({
      name: 'Kept',
      type: 'member',
      permissions: ADMINISTRATOR | SEND,
      serverId: w.serverId,
      isSystemRole: false,
      position: 8,
    });
    const res = await as(w, 'admin').patch(`/api/servers/roles/${role._id}`, { permissions: MANAGE_ROLES });
    expect(res.status).toBe(200);
    expect(res.body.role.permissions & ADMINISTRATOR).toBe(ADMINISTRATOR);
    expect(res.body.role.permissions & MANAGE_ROLES).toBe(MANAGE_ROLES);
  });
});

describe('nicknames', () => {
  it('sets, trims and clears your own nickname', async () => {
    expect((await as(w, 'member').patch(srv('/members/me/nickname'), { nickname: '  Minh  A  ' })).body.nickname).toBe(
      'Minh A'
    );
    const list = await as(w, 'member').get(srv('/members'));
    expect(list.body.members.find((m: { _id: string }) => m._id === w.ids.member).nickname).toBe('Minh A');
    expect((await as(w, 'member').patch(srv('/members/me/nickname'), { nickname: '' })).body.nickname).toBe('');
  });

  it('refuses one over 32 characters, and non-members', async () => {
    expect((await as(w, 'member').patch(srv('/members/me/nickname'), { nickname: 'x'.repeat(33) })).status).toBe(400);
    expect((await as(w, 'outsider').patch(srv('/members/me/nickname'), { nickname: 'hi' })).status).toBe(403);
  });
});

describe('transferring ownership', () => {
  it('is owner-only and refuses yourself', async () => {
    expect((await as(w, 'admin').post(srv('/transfer-ownership'), { newOwnerId: w.ids.admin })).status).toBe(403);
    expect((await as(w, 'owner').post(srv('/transfer-ownership'), { newOwnerId: w.ids.owner })).status).toBe(400);
    expect((await as(w, 'owner').post(srv('/transfer-ownership'), { newOwnerId: w.ids.outsider })).status).toBe(400);
  });

  it('hands the server over and keeps the old owner as Admin', async () => {
    const res = await as(w, 'owner').post(srv('/transfer-ownership'), { newOwnerId: w.ids.mod });
    expect(res.status).toBe(200);
    const server = await Server.findById(w.serverId);
    expect(String(server!.ownerId)).toBe(w.ids.mod);
    expect(server!.members.find((m) => String(m.userId) === w.ids.owner)!.role).toBe('admin');
    expect(server!.members.find((m) => String(m.userId) === w.ids.mod)!.role).toBe('admin');
    // the new owner can now delete the server; the old one can't
    expect((await as(w, 'owner').delete(srv())).status).toBe(403);
  });
});
