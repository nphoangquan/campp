/**
 * @file legal.test.ts
 * @description Giai đoạn 4: đăng ký phải tick ô 16 tuổi + điều khoản, người cũ được hỏi đồng ý bản
 * mới, và xoá tài khoản biến hồ sơ thành "Deleted User" mà không làm hỏng tin nhắn còn lại.
 * Cần MongoDB chạy ở MONGODB_URI (mặc định database `campp-test`).
 */
import request from 'supertest';
import app from '../../../src/app';
import { TERMS_VERSION } from '../../../src/config/legal';
import { User } from '../../../src/models/User';
import { Server } from '../../../src/models/Server';
import { Message } from '../../../src/models/Message';
import { Notification } from '../../../src/models/Notification';
import { PushSubscription } from '../../../src/models/PushSubscription';
import { DELETED_NAME, deleteAccountData } from '../../../src/utils/accountDeletion';
import { dmRefusal } from '../../../src/utils/privacy';
import { as, buildWorld, connectTestDb, disconnectTestDb, type World } from '../../helpers/world';

let w: World;
beforeAll(async () => {
  await connectTestDb();
  w = await buildWorld();
});
afterAll(disconnectTestDb);

describe('sign-up consent', () => {
  const form = { username: 'newbie', email: 'newbie@example.test', password: 'long-enough-1', displayName: 'New' };
  it.each([[{}], [{ acceptTerms: false }], [{ acceptTerms: 'yes' }]])(
    'refuses without the checkbox %j',
    async (extra) => {
      const res = await request(app)
        .post('/api/auth/register')
        .send({ ...form, ...extra });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/16 or older/);
    }
  );
});

describe('terms acceptance', () => {
  it('asks people who never agreed, and records the current version', async () => {
    expect((await as(w, 'member').get('/api/users/me/terms')).body).toEqual({
      version: TERMS_VERSION,
      accepted: false,
    });
    expect((await as(w, 'member').post('/api/users/me/terms', { version: 'old' })).status).toBe(409);
    const ok = await as(w, 'member').post('/api/users/me/terms', { version: TERMS_VERSION });
    expect(ok.body).toEqual({ version: TERMS_VERSION, accepted: true });
    expect((await as(w, 'member').get('/api/users/me/terms')).body.accepted).toBe(true);
    const saved = await User.findById(w.ids.member).lean();
    expect(saved?.termsAcceptedAt).toBeInstanceOf(Date);
  });
});

describe('account deletion', () => {
  it('refuses while the person owns a server, before sending any code', async () => {
    const res = await as(w, 'owner').post('/api/auth/delete-account/request');
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/Transfer ownership or delete it first/);
    expect(res.body.servers).toHaveLength(1);
  });

  it('turns the account into "Deleted User" and removes what is personal', async () => {
    const id = w.ids.target;
    const other = w.ids.member;
    const before = await User.findById(id).lean();
    await User.updateOne({ _id: other }, { $push: { friends: id, blockedUsers: id } });
    await User.updateOne({ _id: id }, { $set: { avatar: '/api/uploads/a.png', activityStatus: 'hi' } });
    const msg = await Message.create({
      content: 'still here',
      authorId: id,
      channelId: w.general,
      serverId: w.serverId,
    });
    await Notification.create({
      userId: id,
      type: 'mention',
      messageId: msg._id,
      channelId: w.general,
      serverId: w.serverId,
      authorId: other,
    });
    await PushSubscription.create({
      userId: id,
      endpoint: 'https://push.example.test/1',
      keys: { p256dh: 'p', auth: 'a' },
    });

    await deleteAccountData(id);

    const after = await User.findById(id).select('+twoFactorSecret').lean();
    expect(after).toMatchObject({
      displayName: DELETED_NAME,
      username: `deleted_${id}`,
      email: `deleted-${id}@deleted.invalid`,
      avatar: '',
      activityStatus: '',
      friends: [],
      servers: [],
      allowDMs: false,
      allowFriendRequests: 'none',
    });
    expect(after?.deletedAt).toBeInstanceOf(Date);
    expect(after?.tokenVersion).toBe((before?.tokenVersion ?? 0) + 1);
    const text = JSON.stringify(after);
    expect(text).not.toContain(before!.email);
    expect(text).not.toContain(before!.passwordHash);

    // the real email and username are free again
    expect(await User.exists({ email: before!.email })).toBeNull();
    expect(await User.exists({ username: before!.username })).toBeNull();

    const server = await Server.findById(w.serverId).lean();
    expect(server?.members.some((m) => String(m.userId) === id)).toBe(false);
    const friend = await User.findById(other).lean();
    expect(friend?.friends.map(String)).not.toContain(id);
    expect(friend?.blockedUsers.map(String)).not.toContain(id);
    expect(await Notification.countDocuments({ userId: id })).toBe(0);
    expect(await PushSubscription.countDocuments({ userId: id })).toBe(0);

    // their messages stay, still pointing at the (now anonymous) record
    expect(await Message.findById(msg._id).populate('authorId', 'displayName').lean()).toMatchObject({
      content: 'still here',
      authorId: { displayName: DELETED_NAME },
    });
  });

  it('keeps the deleted account out of search, friend requests and DMs', async () => {
    const id = w.ids.target;
    const search = await as(w, 'member').get(`/api/friends/search?q=${encodeURIComponent('Deleted')}`);
    expect((search.body.users ?? []).map((u: { _id: string }) => u._id)).not.toContain(id);
    expect((await as(w, 'member').post(`/api/friends/request/${id}`)).status).toBe(404);
    expect(await dmRefusal(w.ids.member, id)).toBe('This account has been deleted.');
  });
});
