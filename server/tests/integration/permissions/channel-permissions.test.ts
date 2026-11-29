/**
 * @file channel-permissions.test.ts
 * @description Integration test cho quyền theo kênh (kênh riêng tư, override theo role).
 *
 * Kiểm tra: ai được sửa quyền kênh, override được làm sạch, và kênh không xem được bị ẩn
 * ở mọi nơi (danh sách kênh, thông tin server, tin nhắn, tìm kiếm, số chưa đọc, mention),
 * cùng quyền gửi tin / đính kèm theo kênh và việc đổi role có hiệu lực ngay.
 * Cần MongoDB chạy ở MONGODB_URI (mặc định database `campp-test`).
 */

import { Channel } from '../../../src/models/Channel';
import { Message } from '../../../src/models/Message';
import { Notification } from '../../../src/models/Notification';
import {
  ATTACH,
  SEND,
  VIEW,
  as,
  buildWorld,
  connectTestDb,
  disconnectTestDb,
  type Who,
  type World,
} from '../../helpers/world';

let w: World;
const perms = () => `/api/servers/channels/${w.secret}/permissions`;
const setOverrides = (who: Who, permissionOverrides: object[], channelId = w.secret) =>
  as(w, who).patch(`/api/servers/channels/${channelId}/permissions`, { permissionOverrides });
const channelNames = async (who: Who) => {
  const res = await as(w, who).get(`/api/servers/${w.serverId}/channels`);
  return [...res.body.uncategorized, ...res.body.categories.flatMap((c: { channels: unknown[] }) => c.channels)].map(
    (c: { name: string }) => c.name
  );
};

beforeAll(async () => {
  await connectTestDb();
  w = await buildWorld();
});

afterAll(disconnectTestDb);

describe('who can change channel permissions', () => {
  it('refuses members and moderators (no Manage Roles)', async () => {
    expect((await setOverrides('member', [])).status).toBe(403);
    expect((await setOverrides('mod', [])).status).toBe(403);
  });

  it('rejects a role from outside the server', async () => {
    const res = await setOverrides('owner', [{ roleId: '000000000000000000000000', allow: 0, deny: VIEW }]);
    expect(res.status).toBe(400);
  });

  it('rejects something that is not a list', async () => {
    expect((await as(w, 'owner').patch(perms(), { permissionOverrides: 'nope' })).status).toBe(400);
  });

  it('cleans overrides: deny wins over allow on the same bit, empty entries and duplicates are dropped', async () => {
    const res = await setOverrides('admin', [
      { roleId: w.roles.moderator, allow: SEND, deny: SEND },
      { roleId: w.roles.moderator, allow: VIEW, deny: 0 }, // duplicate role: ignored
      { roleId: w.roles.admin, allow: 0, deny: 0 }, // nothing set: dropped
      { roleId: w.roles.everyone, allow: 1 << 30, deny: 0 }, // unknown bit: masked off, then empty
    ]);
    expect(res.status).toBe(200);
    const ch = await Channel.findById(w.secret).lean();
    expect(ch!.permissionOverrides.map((o) => ({ roleId: String(o.roleId), allow: o.allow, deny: o.deny }))).toEqual([
      { roleId: w.roles.moderator, allow: 0, deny: SEND },
    ]);
    await setOverrides('owner', []);
  });
});

describe('a private channel (Everyone denied, Moderator allowed)', () => {
  beforeAll(async () => {
    const res = await setOverrides('admin', [
      { roleId: w.roles.everyone, allow: 0, deny: VIEW },
      { roleId: w.roles.moderator, allow: VIEW, deny: 0 },
    ]);
    expect(res.status).toBe(200);
    await Message.create({
      channelId: w.secret,
      serverId: w.serverId,
      authorId: w.ids.mod,
      content: 'needle in the secret room',
    });
  });

  it.each([
    ['owner', true],
    ['admin', true],
    ['mod', true],
    ['member', false],
  ] as const)('channel list: %s sees it → %s', async (who, sees) => {
    expect((await channelNames(who)).includes('secret')).toBe(sees);
    expect((await channelNames(who)).includes('general')).toBe(true);
  });

  it('server info leaves it out for the member', async () => {
    const res = await as(w, 'member').get(`/api/servers/${w.serverId}`);
    expect(res.status).toBe(200);
    expect(res.body.server.channels.map((c: { _id: string }) => c._id)).not.toContain(w.secret);
  });

  it('messages: member refused, moderator allowed', async () => {
    expect((await as(w, 'member').get(`/api/channels/${w.secret}/messages`)).status).toBe(403);
    expect((await as(w, 'mod').get(`/api/channels/${w.secret}/messages`)).status).toBe(200);
  });

  it('search never returns its messages to the member', async () => {
    const all = await as(w, 'member').get(`/api/search/${w.serverId}?q=needle`);
    expect(all.body.messages).toHaveLength(0);
    const scoped = await as(w, 'member').get(`/api/search/${w.serverId}?q=needle&channelId=${w.secret}`);
    expect(scoped.body.messages).toHaveLength(0);
    const mod = await as(w, 'mod').get(`/api/search/${w.serverId}?q=needle`);
    expect(mod.body.messages).toHaveLength(1);
  });

  it('unread counts leave it out for the member', async () => {
    const res = await as(w, 'member').get(`/api/servers/${w.serverId}/unread-counts`);
    expect(res.status).toBe(200);
    expect(Object.keys(res.body.unreadCounts ?? {})).not.toContain(w.secret);
  });

  it("doesn't notify someone mentioned in a channel they can't see", async () => {
    const res = await as(w, 'mod').post(`/api/channels/${w.secret}/messages`, {
      content: `hey @t_member and @t_admin`,
    });
    expect(res.status).toBe(201);
    // notifications are written in the background
    let found: string[] = [];
    for (let i = 0; i < 20 && found.length === 0; i++) {
      await new Promise((r) => setTimeout(r, 50));
      found = (await Notification.find({ channelId: w.secret })).map((n) => String(n.userId));
    }
    expect(found).toContain(w.ids.admin);
    expect(found).not.toContain(w.ids.member);
  });

  it('takes effect as soon as a role changes', async () => {
    expect(
      (await as(w, 'owner').patch(`/api/servers/${w.serverId}/members/${w.ids.member}/role`, { role: 'moderator' }))
        .status
    ).toBe(200);
    expect(await channelNames('member')).toContain('secret');
    expect(
      (await as(w, 'owner').patch(`/api/servers/${w.serverId}/members/${w.ids.member}/role`, { role: 'member' })).status
    ).toBe(200);
    expect(await channelNames('member')).not.toContain('secret');
  });
});

describe('sending in a channel', () => {
  afterEach(async () => {
    await setOverrides('owner', [], w.general);
  });

  it('refuses a message without Send Messages', async () => {
    await setOverrides('owner', [{ roleId: w.roles.everyone, allow: 0, deny: SEND }], w.general);
    const res = await as(w, 'member').post(`/api/channels/${w.general}/messages`, { content: 'hi' });
    expect(res.status).toBe(403);
  });

  it('refuses attachments without Attach Files, but still allows plain text', async () => {
    await setOverrides('owner', [{ roleId: w.roles.everyone, allow: 0, deny: ATTACH }], w.general);
    const withFile = await as(w, 'member').post(`/api/channels/${w.general}/messages`, {
      content: 'look',
      attachments: [{ url: 'https://example.com/a.png', type: 'image', name: 'a.png', size: 10 }],
    });
    expect(withFile.status).toBe(403);
    const plain = await as(w, 'member').post(`/api/channels/${w.general}/messages`, { content: 'just text' });
    expect(plain.status).toBe(201);
  });
});
