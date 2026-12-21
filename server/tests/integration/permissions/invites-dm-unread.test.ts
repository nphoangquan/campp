/**
 * @file invites-dm-unread.test.ts
 * @description Integration test cho link mời có hạn / giới hạn lượt dùng và số tin DM chưa đọc.
 *
 * - Mọi thành viên tạo được link mời; chỉ Manage Server xem danh sách; người tạo hoặc Manage Server thu hồi
 * - Link hết hạn / hết lượt / bị thu hồi trả 410 hoặc 404; link cố định cũ của server vẫn dùng được
 * - Lượt dùng được đếm nguyên tử: nhiều người cùng vào bằng link 1 lượt chỉ một người vào được
 * - GET /api/dm/conversations trả unreadCount (tin của người kia, chưa đọc, chưa xoá)
 * Cần MongoDB chạy ở MONGODB_URI (mặc định database `campp-test`).
 */

import request from 'supertest';
import app from '../../../src/app';
import { User } from '../../../src/models/User';
import { Server } from '../../../src/models/Server';
import { Invite } from '../../../src/models/Invite';
import { Conversation } from '../../../src/models/Conversation';
import { DirectMessage } from '../../../src/models/DirectMessage';
import { Message } from '../../../src/models/Message';
import { signAccessToken } from '../../../src/utils/jwt';
import { as, buildWorld, connectTestDb, disconnectTestDb, type World } from '../../helpers/world';

let w: World;
const srv = (path = '') => `/api/servers/${w.serverId}${path}`;

let n = 0;
/** A fresh user who isn't in the server yet, with a token. */
async function newcomer() {
  n += 1;
  const u = await User.create({
    username: `t_new${n}`,
    email: `new${n}@test.local`,
    passwordHash: 'x',
    displayName: `New ${n}`,
  });
  const token = signAccessToken({ userId: String(u._id), email: `new${n}@test.local` });
  return {
    id: String(u._id),
    get: (url: string) => request(app).get(url).set('Authorization', `Bearer ${token}`),
    join: (code: string) => request(app).post(`/api/servers/join/${code}`).set('Authorization', `Bearer ${token}`),
  };
}

const isMember = async (userId: string) =>
  (await Server.findById(w.serverId))!.members.some((m) => String(m.userId) === userId);

beforeAll(async () => {
  await connectTestDb();
  w = await buildWorld();
});

afterAll(disconnectTestDb);

describe('creating and listing invites', () => {
  it('lets any member create one with an offered limit', async () => {
    const res = await as(w, 'member').post(srv('/invites'), { maxAgeSeconds: 3600, maxUses: 5 });
    expect(res.status).toBe(201);
    expect(res.body.invite.maxUses).toBe(5);
    expect(new Date(res.body.invite.expiresAt).getTime()).toBeGreaterThan(Date.now());
  });

  it('refuses limits outside the offered ones, and outsiders', async () => {
    expect((await as(w, 'member').post(srv('/invites'), { maxAgeSeconds: 42, maxUses: 0 })).status).toBe(400);
    expect((await as(w, 'member').post(srv('/invites'), { maxAgeSeconds: 3600, maxUses: 7 })).status).toBe(400);
    expect((await as(w, 'outsider').post(srv('/invites'), {})).status).toBe(403);
  });

  it('shows the list to Manage Server only', async () => {
    const res = await as(w, 'admin').get(srv('/invites'));
    expect(res.status).toBe(200);
    expect(res.body.invites.length).toBeGreaterThan(0);
    expect((await as(w, 'member').get(srv('/invites'))).status).toBe(403);
  });
});

describe('joining with an invite', () => {
  it('joins and counts the use; a never-expiring unlimited invite has no expiry', async () => {
    const { body } = await as(w, 'member').post(srv('/invites'), { maxAgeSeconds: 0, maxUses: 0 });
    expect(body.invite.expiresAt).toBeNull();
    const a = await newcomer();
    expect((await a.join(body.invite.code)).status).toBe(200);
    expect(await isMember(a.id)).toBe(true);
    expect((await Invite.findOne({ code: body.invite.code }))!.uses).toBe(1);
  });

  it('turns people away once the uses run out', async () => {
    const { body } = await as(w, 'member').post(srv('/invites'), { maxAgeSeconds: 3600, maxUses: 1 });
    const [a, b] = [await newcomer(), await newcomer()];
    expect((await a.join(body.invite.code)).status).toBe(200);
    expect((await b.join(body.invite.code)).status).toBe(410);
    expect(await isMember(b.id)).toBe(false);
  });

  it('lets only one of several simultaneous joins through a one-use invite', async () => {
    const { body } = await as(w, 'member').post(srv('/invites'), { maxAgeSeconds: 3600, maxUses: 1 });
    const people = await Promise.all([newcomer(), newcomer(), newcomer(), newcomer()]);
    const results = await Promise.all(people.map((p) => p.join(body.invite.code)));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect((await Invite.findOne({ code: body.invite.code }))!.uses).toBe(1);
  });

  it('refuses an expired invite, in the preview too', async () => {
    const { body } = await as(w, 'member').post(srv('/invites'), { maxAgeSeconds: 1800, maxUses: 0 });
    await Invite.updateOne({ code: body.invite.code }, { expiresAt: new Date(Date.now() - 1000) });
    const a = await newcomer();
    expect((await a.join(body.invite.code)).status).toBe(410);
    expect((await request(app).get(`/api/invite/${body.invite.code}/preview`)).status).toBe(410);
  });

  it('does not use up an invite for someone already in the server', async () => {
    const { body } = await as(w, 'member').post(srv('/invites'), { maxAgeSeconds: 3600, maxUses: 1 });
    const res = await request(app)
      .post(`/api/servers/join/${body.invite.code}`)
      .set('Authorization', `Bearer ${w.tokens.mod}`);
    expect(res.body.alreadyMember).toBe(true);
    expect((await Invite.findOne({ code: body.invite.code }))!.uses).toBe(0);
  });

  it('still accepts the server’s permanent link', async () => {
    const code = (await Server.findById(w.serverId))!.inviteCode;
    const a = await newcomer();
    expect((await a.join(code)).status).toBe(200);
  });
});

describe('revoking invites', () => {
  it('lets the creator revoke their own invite, and it stops working', async () => {
    const { body } = await as(w, 'member').post(srv('/invites'), { maxAgeSeconds: 3600, maxUses: 0 });
    expect((await as(w, 'member').delete(srv(`/invites/${body.invite.code}`))).status).toBe(200);
    const a = await newcomer();
    expect((await a.join(body.invite.code)).status).toBe(404);
  });

  it('keeps other people’s invites to Manage Server', async () => {
    const { body } = await as(w, 'member').post(srv('/invites'), { maxAgeSeconds: 3600, maxUses: 0 });
    expect((await as(w, 'mod').delete(srv(`/invites/${body.invite.code}`))).status).toBe(403);
    expect((await as(w, 'admin').delete(srv(`/invites/${body.invite.code}`))).status).toBe(200);
  });
});

describe('channel unread counts', () => {
  it('leaves out what was said before someone joined', async () => {
    const say = (content: string) =>
      Message.create({ content, authorId: w.ids.owner, channelId: w.general, serverId: w.serverId });
    await say('old');
    const code = (await Server.findById(w.serverId))!.inviteCode;
    const u = await newcomer();
    expect((await u.join(code)).status).toBe(200);
    const unread = async () => (await u.get(srv('/unread-counts'))).body.unreadCounts;
    expect(await unread()).toEqual({});
    await say('new');
    expect(await unread()).toEqual({ [w.general]: 1 });
  });
});

describe('DM unread counts', () => {
  it('counts the other person’s unread, undeleted messages only', async () => {
    const conv = await Conversation.create({ participants: [w.ids.member, w.ids.mod] });
    const dm = (authorId: string, extra: object = {}) =>
      DirectMessage.create({ conversationId: conv._id, authorId, content: 'hi', ...extra });
    await dm(w.ids.mod); // unread
    await dm(w.ids.mod); // unread
    await dm(w.ids.mod, { readBy: [w.ids.member] }); // read
    await dm(w.ids.mod, { deleted: true }); // deleted
    await dm(w.ids.member); // their own

    const forMember = await as(w, 'member').get('/api/dm/conversations');
    expect(forMember.status).toBe(200);
    expect(forMember.body.conversations.find((c: { _id: string }) => c._id === String(conv._id)).unreadCount).toBe(2);

    const forMod = await as(w, 'mod').get('/api/dm/conversations');
    expect(forMod.body.conversations.find((c: { _id: string }) => c._id === String(conv._id)).unreadCount).toBe(1);
  });
});

describe('marking a channel read', () => {
  it('reports how many were unread just before (none on a first visit)', async () => {
    const read = () => as(w, 'member').post(`/api/channels/${w.general}/read`);
    expect((await read()).body.unread).toBe(0);
    await Message.create([
      { channelId: w.general, serverId: w.serverId, authorId: w.ids.mod, content: 'one' },
      { channelId: w.general, serverId: w.serverId, authorId: w.ids.mod, content: 'two' },
    ]);
    expect((await read()).body.unread).toBe(2);
    expect((await read()).body.unread).toBe(0);
  });
});
