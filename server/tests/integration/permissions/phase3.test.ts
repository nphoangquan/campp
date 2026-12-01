/**
 * @file phase3.test.ts
 * @description Integration test cho đợt 3: mẫu server chia sẻ bằng mã (không chép thread, không
 * trao Administrator), webhook (URL bí mật, đăng tin, không sửa được, xoá là hết hiệu lực),
 * tải dữ liệu cá nhân, ảnh đại diện riêng từng server, tìm thành viên an toàn và dọn dẹp khi xoá server.
 */
import { Upload } from '../../../src/models/Upload';
import request from 'supertest';
import app from '../../../src/app';
import { Server } from '../../../src/models/Server';
import { Channel } from '../../../src/models/Channel';
import { Category } from '../../../src/models/Category';
import { Role } from '../../../src/models/Role';
import { Message } from '../../../src/models/Message';
import { ServerTemplate } from '../../../src/models/ServerTemplate';
import { Webhook } from '../../../src/models/Webhook';
import { User } from '../../../src/models/User';
import { as, buildWorld, connectTestDb, disconnectTestDb, type World } from '../../helpers/world';

let w: World;
beforeAll(async () => {
  await connectTestDb();
  w = await buildWorld();
  await User.updateMany({}, { $addToSet: { servers: w.serverId } });
});
afterAll(disconnectTestDb);

describe('server templates', () => {
  let code: string;

  it('only managers make one', async () => {
    expect((await as(w, 'mod').put(`/api/servers/${w.serverId}/template`, { name: 'T' })).status).toBe(403);
  });

  it('captures roles and channels, but not threads or Administrator', async () => {
    await Role.create({
      serverId: w.serverId,
      name: 'Boss',
      type: 'member',
      isSystemRole: false,
      permissions: 1 | 8, // ADMINISTRATOR | something
      position: 5,
    });
    const general = await Channel.findById(w.general);
    await Channel.create({ name: 'a thread', type: 'text', serverId: w.serverId, parentId: general!._id, position: 0 });
    const res = await as(w, 'admin').put(`/api/servers/${w.serverId}/template`, {
      name: 'Study crew',
      description: 'Our setup',
    });
    expect(res.status).toBe(200);
    code = res.body.template.code;
    const names = [
      ...res.body.template.preview.loose,
      ...res.body.template.preview.categories.flatMap((c: { channels: unknown[] }) => c.channels),
    ].map((c: { name: string }) => c.name);
    expect(names).toContain('general');
    expect(names).not.toContain('a thread');
    const t = await ServerTemplate.findOne({ code });
    expect(t!.snapshot.roles.find((r) => r.name === 'Boss')!.permissions & 1).toBe(0);
  });

  it('anyone signed in can preview it by code', async () => {
    const res = await as(w, 'outsider').get(`/api/templates/${code}`);
    expect(res.status).toBe(200);
    expect(res.body.template.name).toBe('Study crew');
    expect((await as(w, 'outsider').get('/api/templates/nope-nope')).status).toBe(404);
  });

  it('a new server can start from it, keeping private channels private', async () => {
    const res = await as(w, 'outsider').post('/api/servers', { name: 'From template', fromTemplate: code });
    expect(res.status).toBe(201);
    const sid = res.body.server._id;
    const channels = await Channel.find({ serverId: sid });
    expect(channels.map((c) => c.name).sort()).toEqual(['general', 'secret']);
    const secret = channels.find((c) => c.name === 'secret')!;
    const everyone = await Role.findOne({ serverId: sid, isSystemRole: true, type: 'member' });
    // #secret hides from Member in the source world; the copy points at the new server's Member role
    const src = await Channel.findOne({ serverId: w.serverId, name: 'secret' });
    expect(secret.permissionOverrides.length).toBe(src!.permissionOverrides.length);
    if (secret.permissionOverrides.length) {
      expect(secret.permissionOverrides.some((o) => String(o.roleId) === String(everyone!._id))).toBe(true);
    }
    expect((await ServerTemplate.findOne({ code }))!.uses).toBe(1);
  });

  it('a wrong code makes nothing', async () => {
    const before = await Server.countDocuments();
    const res = await as(w, 'outsider').post('/api/servers', { name: 'Nope', fromTemplate: 'missing00' });
    expect(res.status).toBe(404);
    expect(await Server.countDocuments()).toBe(before);
  });
});

describe('webhooks', () => {
  let id: string;
  let url: string;

  it('managers create one and see the secret URL once', async () => {
    expect(
      (await as(w, 'member').post(`/api/servers/${w.serverId}/webhooks`, { name: 'CI', channelId: w.general })).status
    ).toBe(403);
    const res = await as(w, 'admin').post(`/api/servers/${w.serverId}/webhooks`, { name: 'CI', channelId: w.general });
    expect(res.status).toBe(201);
    id = res.body.webhook._id;
    url = res.body.webhook.url;
    expect(url).toMatch(/^\/api\/hooks\//);
    const list = await as(w, 'admin').get(`/api/servers/${w.serverId}/webhooks`);
    expect(list.body.webhooks[0].url).toBeUndefined();
    expect(JSON.stringify(await Webhook.findById(id).select('+tokenHash').lean())).not.toContain(url.split('/').pop()!);
  });

  it('posting with the URL puts a message in the channel, shown as the webhook', async () => {
    const res = await request(app).post(url).send({ content: 'Build passed ✅', username: 'GitHub' });
    expect(res.status).toBe(201);
    const m = await Message.findById(res.body.id);
    expect(m!.webhook!.name).toBe('GitHub');
    expect(String(m!.channelId)).toBe(w.general);
  });

  it('a wrong token or empty content is refused', async () => {
    expect((await request(app).post(`/api/hooks/${id}/not-the-token`).send({ content: 'x' })).status).toBe(404);
    expect((await request(app).post(url).send({ content: '' })).status).toBe(400);
  });

  it('nobody can edit a webhook post, not even its maker', async () => {
    const posted = await request(app).post(url).send({ content: 'original' });
    const edit = await as(w, 'admin').patch(`/api/channels/messages/${posted.body.id}`, { content: 'changed' });
    expect(edit.status).toBe(400);
  });

  it('a reset token retires the old URL; deleting retires it for good', async () => {
    const reset = await as(w, 'admin').patch(`/api/webhooks/${id}`, { resetToken: true });
    expect((await request(app).post(url).send({ content: 'old' })).status).toBe(404);
    const fresh = reset.body.webhook.url;
    expect((await request(app).post(fresh).send({ content: 'new' })).status).toBe(201);
    expect((await as(w, 'admin').delete(`/api/webhooks/${id}`)).status).toBe(200);
    expect((await request(app).post(fresh).send({ content: 'gone' })).status).toBe(404);
  });
});

describe('my data', () => {
  it('downloads my profile and my messages, never secrets', async () => {
    await Message.create({ channelId: w.general, serverId: w.serverId, authorId: w.ids.member, content: 'export me' });
    const res = await as(w, 'member').get('/api/users/me/export');
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="camp-data-t_member/);
    const body = JSON.parse(res.text);
    expect(body.profile.username).toBe('t_member');
    expect(body.profile.passwordHash).toBeUndefined();
    expect(body.messages.some((m: { content: string }) => m.content === 'export me')).toBe(true);
    expect(body.servers[0].id).toBe(w.serverId);
  });

  it('not twice in a row', async () => {
    expect((await as(w, 'member').get('/api/users/me/export')).status).toBe(429);
  });
});

describe('server profile and member search', () => {
  it('sets a picture for one server, uploads only', async () => {
    const mine = '/api/uploads/avatars/mine256.webp';
    await Upload.create({
      ownerId: w.ids.member,
      kind: 'avatar',
      status: 'ready',
      rawKey: 'incoming/x',
      declaredSize: 1,
      url: '/api/uploads/avatars/mine512.webp',
      urls: ['/api/uploads/avatars/mine512.webp', mine],
    });
    // someone else's upload
    expect((await as(w, 'admin').patch(`/api/servers/${w.serverId}/members/me/avatar`, { avatar: mine })).status).toBe(
      400
    );
    expect(
      (
        await as(w, 'member').patch(`/api/servers/${w.serverId}/members/me/avatar`, {
          avatar: 'https://evil.example/a.png',
        })
      ).status
    ).toBe(400);
    expect(
      (
        await as(w, 'member').patch(`/api/servers/${w.serverId}/members/me/avatar`, {
          avatar: '/api/uploads/files/me.png',
        })
      ).status
    ).toBe(400);
    expect((await as(w, 'member').patch(`/api/servers/${w.serverId}/members/me/avatar`, { avatar: mine })).status).toBe(
      200
    );
    const list = await as(w, 'member').get(`/api/servers/${w.serverId}/members`);
    const me = list.body.members.find((m: { _id: string }) => m._id === w.ids.member);
    expect(me.serverAvatar).toBe(mine);
  });

  it('treats the member search as text', async () => {
    const res = await as(w, 'member').get(`/api/servers/${w.serverId}/members?search=${encodeURIComponent('(')}`);
    expect(res.status).toBe(200);
  });
});

describe('deleting a server', () => {
  it('takes its categories, template and webhooks with it', async () => {
    const created = await as(w, 'member').post('/api/servers', { name: 'Throwaway' });
    const sid = created.body.server._id;
    expect(await Category.countDocuments({ serverId: sid })).toBeGreaterThan(0);
    await as(w, 'member').put(`/api/servers/${sid}/template`, { name: 'tmp' });
    const ch = await Channel.findOne({ serverId: sid, type: 'text' });
    await as(w, 'member').post(`/api/servers/${sid}/webhooks`, { name: 'x', channelId: String(ch!._id) });
    expect((await as(w, 'member').delete(`/api/servers/${sid}`)).status).toBe(200);
    await new Promise((r) => setTimeout(r, 300));
    expect(await Category.countDocuments({ serverId: sid })).toBe(0);
    expect(await ServerTemplate.countDocuments({ serverId: sid })).toBe(0);
    expect(await Webhook.countDocuments({ serverId: sid })).toBe(0);
  });
});
