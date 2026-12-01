/**
 * @file p2-safety.test.ts
 * @description Integration test cho P2 và các lỗ hổng nghiệp vụ đã vá:
 * slow mode, chặn người dùng + quyền riêng tư DM / lời mời kết bạn, báo cáo tin nhắn,
 * phiên đăng nhập theo thiết bị, quyền @everyone, dọn dữ liệu khi xoá kênh, tìm kiếm an toàn.
 * Cần MongoDB chạy ở MONGODB_URI (mặc định database `campp-test`).
 */

import request from 'supertest';
import bcrypt from 'bcryptjs';
import app from '../../../src/app';
import { Message } from '../../../src/models/Message';
import { Notification } from '../../../src/models/Notification';
import { User } from '../../../src/models/User';
import { Conversation } from '../../../src/models/Conversation';
import { as, buildWorld, connectTestDb, disconnectTestDb, type World } from '../../helpers/world';

let w: World;
const send = (who: Parameters<typeof as>[1], content: string, channel = () => w.general) =>
  as(w, who).post(`/api/channels/${channel()}/messages`, { content });
const until = async (fn: () => Promise<boolean>, ms = 3000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
};

beforeAll(async () => {
  await connectTestDb();
  w = await buildWorld();
});

afterAll(disconnectTestDb);

describe('slow mode', () => {
  it('only takes the offered delays, and needs Manage Channels', async () => {
    expect((await as(w, 'admin').patch(`/api/servers/channels/${w.general}`, { slowModeSeconds: 7 })).status).toBe(400);
    expect((await as(w, 'member').patch(`/api/servers/channels/${w.general}`, { slowModeSeconds: 30 })).status).toBe(
      403
    );
    expect((await as(w, 'admin').patch(`/api/servers/channels/${w.general}`, { slowModeSeconds: 30 })).status).toBe(
      200
    );
  });

  it('makes members wait between messages, but not moderators', async () => {
    expect((await send('member', 'one')).status).toBe(201);
    const second = await send('member', 'two');
    expect(second.status).toBe(429);
    expect(second.body.retryAfter).toBeGreaterThan(0);
    expect((await send('mod', 'a')).status).toBe(201);
    expect((await send('mod', 'b')).status).toBe(201);
    await as(w, 'admin').patch(`/api/servers/channels/${w.general}`, { slowModeSeconds: 0 });
  });
});

describe('@everyone needs Mention @everyone', () => {
  it('does not notify the server when a member uses it', async () => {
    const before = await Notification.countDocuments({ type: 'everyone' });
    await send('member', '@everyone look');
    await new Promise((r) => setTimeout(r, 300));
    expect(await Notification.countDocuments({ type: 'everyone' })).toBe(before);
  });

  it('notifies everyone else when a moderator uses it', async () => {
    await send('mod', '@everyone meeting now');
    expect(await until(async () => (await Notification.countDocuments({ type: 'everyone' })) > 0)).toBe(true);
  });
});

describe('blocking and DM privacy', () => {
  let convId: string;

  it('lets people who share a server start a DM, but not strangers', async () => {
    const res = await as(w, 'target').post(`/api/dm/conversations/${w.ids.member}`);
    expect(res.status).toBe(200);
    convId = res.body.conversation._id;
    expect((await as(w, 'outsider').post(`/api/dm/conversations/${w.ids.member}`)).status).toBe(403);
  });

  it('stops DMs and friend requests from someone you blocked, both ways', async () => {
    expect((await as(w, 'member').patch('/api/users/me/blocks/x', {})).status).toBe(404); // wrong verb
    expect(
      (await request(app).put(`/api/users/me/blocks/${w.ids.target}`).set('Authorization', `Bearer ${w.tokens.member}`))
        .status
    ).toBe(200);
    expect((await as(w, 'target').post(`/api/dm/${convId}/messages`, { content: 'hi' })).status).toBe(403);
    expect((await as(w, 'member').post(`/api/dm/${convId}/messages`, { content: 'hi' })).status).toBe(403);
    expect((await as(w, 'target').post(`/api/friends/request/${w.ids.member}`)).status).toBe(403);
    const blocked = await as(w, 'member').get('/api/users/me/blocks');
    expect(blocked.body.blocked.map((u: { _id: string }) => u._id)).toEqual([w.ids.target]);
  });

  it('lets them talk again after unblocking', async () => {
    expect((await as(w, 'member').delete(`/api/users/me/blocks/${w.ids.target}`)).status).toBe(200);
    expect((await as(w, 'target').post(`/api/dm/${convId}/messages`, { content: 'hi again' })).status).toBe(201);
  });

  it('stops non-friends in an existing conversation once DMs are turned off', async () => {
    await User.updateOne({ _id: w.ids.member }, { allowDMs: false });
    expect((await as(w, 'target').post(`/api/dm/${convId}/messages`, { content: 'still?' })).status).toBe(403);
    await User.updateOne({ _id: w.ids.member }, { allowDMs: true });
  });

  it('honours "friends of friends" for friend requests', async () => {
    await User.updateOne({ _id: w.ids.member }, { allowFriendRequests: 'friends_of_friends' });
    expect((await as(w, 'target2').post(`/api/friends/request/${w.ids.member}`)).status).toBe(403);
    // with a friend in common it goes through
    await User.updateOne({ _id: w.ids.member }, { $addToSet: { friends: w.ids.admin } });
    await User.updateOne({ _id: w.ids.target2 }, { $addToSet: { friends: w.ids.admin } });
    expect((await as(w, 'target2').post(`/api/friends/request/${w.ids.member}`)).status).toBe(200);
  });

  it('keeps conversations around (the test above did not delete it)', async () => {
    expect(await Conversation.exists({ _id: convId })).toBeTruthy();
  });
});

describe('reports', () => {
  let messageId: string;
  beforeAll(async () => {
    messageId = String(
      (await Message.create({ channelId: w.general, serverId: w.serverId, authorId: w.ids.member, content: 'buy now' }))
        ._id
    );
  });

  it('takes one open report per person per message, never for your own', async () => {
    expect((await as(w, 'target').post('/api/reports', { messageId, reason: 'spam' })).status).toBe(201);
    expect((await as(w, 'target').post('/api/reports', { messageId, reason: 'spam' })).status).toBe(409);
    expect((await as(w, 'member').post('/api/reports', { messageId, reason: 'spam' })).status).toBe(400);
    expect((await as(w, 'outsider').post('/api/reports', { messageId, reason: 'spam' })).status).toBe(404);
    expect((await as(w, 'target').post('/api/reports', { messageId, reason: 'nope' })).status).toBe(400);
  });

  it('shows the queue to moderators only, and closes reports', async () => {
    expect((await as(w, 'member').get(`/api/servers/${w.serverId}/reports`)).status).toBe(403);
    const list = await as(w, 'mod').get(`/api/servers/${w.serverId}/reports`);
    expect(list.status).toBe(200);
    expect(list.body.openCount).toBe(1);
    expect(list.body.reports[0].snapshot).toBe('buy now');
    expect((await as(w, 'mod').patch(`/api/reports/${list.body.reports[0]._id}`, { status: 'resolved' })).status).toBe(
      200
    );
    expect((await as(w, 'mod').get(`/api/servers/${w.serverId}/reports`)).body.openCount).toBe(0);
  });
});

describe('deleting a channel', () => {
  it('removes its messages and inbox entries', async () => {
    const ch = await as(w, 'admin').post(`/api/servers/${w.serverId}/channels`, { name: 'temp', type: 'text' });
    const channelId = ch.body.channel._id;
    await Message.create({ channelId, serverId: w.serverId, authorId: w.ids.admin, content: 'x' });
    await Notification.create({
      userId: w.ids.member,
      type: 'mention',
      channelId,
      serverId: w.serverId,
      authorId: w.ids.admin,
      messageId: channelId,
    });
    expect((await as(w, 'admin').delete(`/api/servers/channels/${channelId}`)).status).toBe(200);
    expect(
      await until(async () => !(await Message.exists({ channelId })) && !(await Notification.exists({ channelId })))
    ).toBe(true);
  });
});

describe('search', () => {
  it('treats the query as text, not a pattern', async () => {
    const res = await as(w, 'member').get(`/api/search/${w.serverId}?q=${encodeURIComponent('(')}`);
    expect(res.status).toBe(200);
  });
});

describe('devices (sessions)', () => {
  it('lists signed-in devices and signs one out from another', async () => {
    await User.create({
      username: 't_devices',
      email: 'devices@test.local',
      displayName: 'Devices',
      passwordHash: await bcrypt.hash('pass-1234', 4),
      emailVerified: true,
    });
    const phone = request.agent(app);
    const laptop = request.agent(app);
    const a = await phone
      .post('/api/auth/login')
      .set('User-Agent', 'Phone')
      .send({ email: 'devices@test.local', password: 'pass-1234' });
    const b = await laptop
      .post('/api/auth/login')
      .set('User-Agent', 'Laptop')
      .send({ email: 'devices@test.local', password: 'pass-1234' });
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);

    const list = await phone.get('/api/auth/sessions').set('Authorization', `Bearer ${a.body.accessToken}`);
    expect(list.body.sessions).toHaveLength(2);
    const laptopSession = list.body.sessions.find((s: { current: boolean }) => !s.current);
    expect(laptopSession.userAgent).toBe('Laptop');

    expect((await laptop.post('/api/auth/refresh-token')).status).toBe(200);
    expect(
      (
        await phone
          .delete(`/api/auth/sessions/${laptopSession._id}`)
          .set('Authorization', `Bearer ${a.body.accessToken}`)
      ).status
    ).toBe(200);
    expect((await laptop.post('/api/auth/refresh-token')).status).toBe(401);
    expect((await phone.post('/api/auth/refresh-token')).status).toBe(200);
  });
});

describe('report counts', () => {
  it('shows the open-report count to moderators only', async () => {
    const m = await Message.create({
      channelId: w.general,
      serverId: w.serverId,
      authorId: w.ids.member,
      content: 'spam spam',
    });
    await as(w, 'target').post('/api/reports', { messageId: String(m._id), reason: 'spam' });
    expect((await as(w, 'mod').get(`/api/servers/${w.serverId}/reports/open-count`)).body.count).toBeGreaterThanOrEqual(
      1
    );
    expect((await as(w, 'member').get(`/api/servers/${w.serverId}/reports/open-count`)).body.count).toBe(0);
  });
});

describe('mutes are enforced', () => {
  it('stops a muted member from posting until the mute is lifted', async () => {
    expect(
      (await as(w, 'mod').post(`/api/moderation/${w.serverId}/mute/${w.ids.member}`, { duration: 5 })).status
    ).toBe(200);
    expect((await send('member', 'can I talk?')).status).toBe(403);
    expect((await as(w, 'member').get(`/api/channels/${w.general}/messages`)).status).toBe(200);
    expect((await as(w, 'mod').delete(`/api/moderation/${w.serverId}/mute/${w.ids.member}`)).status).toBe(200);
    expect((await send('member', 'thanks')).status).toBe(201);
  });
});

describe('deleting a message', () => {
  it('takes its mentions out of inboxes and drops its files', async () => {
    const target = await User.findById(w.ids.member);
    const res = await send('mod', `hey @${target!.username} look`);
    const id = res.body.message._id;
    expect(await until(async () => !!(await Notification.exists({ messageId: id })))).toBe(true);
    expect((await as(w, 'mod').delete(`/api/channels/messages/${id}`)).status).toBe(200);
    expect(await Notification.exists({ messageId: id })).toBeNull();
    const gone = await Message.findById(id);
    expect(gone!.deleted).toBe(true);
    expect(gone!.attachments).toHaveLength(0);
  });
});

describe('malformed ids', () => {
  it('answer 400, not a server error', async () => {
    expect((await as(w, 'member').get('/api/channels/not-an-id/messages')).status).toBe(400);
    expect((await as(w, 'member').get('/api/servers/xyz')).status).toBe(400);
  });
});
