/**
 * @file p1-extras.test.ts
 * @description Integration test: lịch sử sửa tin nhắn và thứ tự danh sách thành viên (online trước).
 * Cần MongoDB chạy ở MONGODB_URI (mặc định database `campp-test`).
 */

import { Message } from '../../../src/models/Message';
import { User } from '../../../src/models/User';
import { Channel } from '../../../src/models/Channel';
import { as, buildWorld, connectTestDb, disconnectTestDb, type World, type Who, VIEW } from '../../helpers/world';

let w: World;

beforeAll(async () => {
  await connectTestDb();
  w = await buildWorld();
});

afterAll(disconnectTestDb);

describe('edit history', () => {
  let id: string;
  const edits = (who: Who) => as(w, who).get(`/api/channels/messages/${id}/edits`);

  beforeAll(async () => {
    const m = await Message.create({
      channelId: w.general,
      serverId: w.serverId,
      authorId: w.ids.member,
      content: 'first',
    });
    id = String(m._id);
  });

  it('keeps each earlier version, oldest first, with the current text last', async () => {
    expect((await as(w, 'member').patch(`/api/channels/messages/${id}`, { content: 'second' })).status).toBe(200);
    expect((await as(w, 'member').patch(`/api/channels/messages/${id}`, { content: 'third' })).status).toBe(200);
    const res = await edits('mod');
    expect(res.status).toBe(200);
    expect(res.body.versions.map((v: { content: string }) => v.content)).toEqual(['first', 'second', 'third']);
    expect(res.body.versions[2].current).toBe(true);
  });

  it('does not record an edit that changes nothing', async () => {
    await as(w, 'member').patch(`/api/channels/messages/${id}`, { content: 'third' });
    expect((await edits('member')).body.versions).toHaveLength(3);
  });

  it('does not send the history with ordinary message lists', async () => {
    const res = await as(w, 'member').get(`/api/channels/${w.general}/messages`);
    const m = res.body.messages.find((x: { _id: string }) => x._id === id);
    expect(m.content).toBe('third');
    expect(m.editHistory).toBeUndefined();
  });

  it('hides it from people outside the server and from channels they cannot read', async () => {
    expect((await edits('outsider')).status).toBe(404);
    await Channel.updateOne(
      { _id: w.secret },
      { permissionOverrides: [{ roleId: w.roles.everyone, allow: 0, deny: VIEW }] }
    );
    const secret = await Message.create({
      channelId: w.secret,
      serverId: w.serverId,
      authorId: w.ids.admin,
      content: 's',
    });
    expect((await as(w, 'member').get(`/api/channels/messages/${secret._id}/edits`)).status).toBe(403);
  });
});

describe('member list order', () => {
  it('puts people who are online first, then by name, and pages through everyone', async () => {
    await User.updateMany({ _id: { $in: Object.values(w.ids) } }, { status: 'offline' });
    await User.updateOne({ _id: w.ids.target2 }, { status: 'online' });
    await User.updateOne({ _id: w.ids.owner }, { status: 'invisible' });

    const first = await as(w, 'admin').get(`/api/servers/${w.serverId}/members?limit=2`);
    expect(first.status).toBe(200);
    // the requester counts as around; invisible people do not
    expect(first.body.members.map((m: { _id: string }) => m._id).sort()).toEqual([w.ids.admin, w.ids.target2].sort());
    expect(first.body.hasMore).toBe(true);

    const rest = await as(w, 'admin').get(`/api/servers/${w.serverId}/members?limit=50&offset=2`);
    const all = [...first.body.members, ...rest.body.members].map((m: { _id: string }) => m._id);
    expect(new Set(all).size).toBe(first.body.total);
    expect(rest.body.members.find((m: { _id: string }) => m._id === w.ids.owner).status).toBe('offline');
  });
});
