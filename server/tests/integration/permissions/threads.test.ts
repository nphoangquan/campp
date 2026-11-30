/**
 * @file threads.test.ts
 * @description Integration test cho thread: tạo từ một tin nhắn (một thread mỗi tin), trả lời trong thread,
 * tóm tắt trên tin gốc, thread không hiện trong danh sách kênh, kế thừa quyền của kênh cha,
 * xoá kênh cha thì xoá luôn thread. Cần MongoDB chạy ở MONGODB_URI.
 */

import { Message } from '../../../src/models/Message';
import { Channel } from '../../../src/models/Channel';
import { as, buildWorld, connectTestDb, disconnectTestDb, VIEW, type World } from '../../helpers/world';

let w: World;
let starterId: string;
let threadId: string;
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
  starterId = String(
    (
      await Message.create({
        channelId: w.general,
        serverId: w.serverId,
        authorId: w.ids.admin,
        content: 'Plans for Friday?',
      })
    )._id
  );
});

afterAll(disconnectTestDb);

describe('starting a thread', () => {
  it('names it after the message and links it from the message', async () => {
    const res = await as(w, 'member').post(`/api/channels/${w.general}/threads`, { messageId: starterId });
    expect(res.status).toBe(201);
    threadId = res.body.thread._id;
    expect(res.body.thread.name).toBe('Plans for Friday?');
    const starter = await Message.findById(starterId).lean();
    expect(String(starter!.thread!._id)).toBe(threadId);
  });

  it('allows one thread per message', async () => {
    const res = await as(w, 'mod').post(`/api/channels/${w.general}/threads`, { messageId: starterId });
    expect(res.status).toBe(409);
    expect(String(res.body.thread._id)).toBe(threadId);
  });

  it('refuses outsiders, threads inside threads, and messages from other channels', async () => {
    expect((await as(w, 'outsider').post(`/api/channels/${w.general}/threads`, { messageId: starterId })).status).toBe(
      404
    );
    const inner = await Message.create({
      channelId: threadId,
      serverId: w.serverId,
      authorId: w.ids.admin,
      content: 'x',
    });
    expect(
      (await as(w, 'admin').post(`/api/channels/${threadId}/threads`, { messageId: String(inner._id) })).status
    ).toBe(404);
    expect((await as(w, 'admin').post(`/api/channels/${w.secret}/threads`, { messageId: starterId })).status).toBe(404);
  });

  it('stays out of the channel list', async () => {
    const res = await as(w, 'member').get(`/api/servers/${w.serverId}/channels`);
    const all = [...res.body.uncategorized, ...res.body.categories.flatMap((c: { channels: unknown[] }) => c.channels)];
    expect(all.some((c: { _id: string }) => c._id === threadId)).toBe(false);
  });
});

describe('replying in a thread', () => {
  it('keeps the count and last reply time on the starter message', async () => {
    expect((await as(w, 'member').post(`/api/channels/${threadId}/messages`, { content: 'Movie night?' })).status).toBe(
      201
    );
    expect((await as(w, 'mod').post(`/api/channels/${threadId}/messages`, { content: 'In!' })).status).toBe(201);
    expect(await until(async () => (await Message.findById(starterId).lean())!.thread!.messageCount === 2)).toBe(true);
    const list = await as(w, 'member').get(`/api/channels/${w.general}/threads`);
    expect(list.body.threads[0]).toMatchObject({ _id: threadId, messageCount: 2 });
    const thread = await as(w, 'member').get(`/api/channels/threads/${threadId}`);
    expect(thread.body.starter.content).toBe('Plans for Friday?');
  });

  it('follows the parent channel’s permissions', async () => {
    const res = await as(w, 'admin').patch(`/api/servers/channels/${w.general}/permissions`, {
      permissionOverrides: [{ roleId: w.roles.everyone, allow: 0, deny: VIEW }],
    });
    expect(res.status).toBe(200);
    expect((await as(w, 'member').get(`/api/channels/${threadId}/messages`)).status).toBe(403);
    expect((await as(w, 'member').get(`/api/channels/threads/${threadId}`)).status).toBe(404);
    await as(w, 'admin').patch(`/api/servers/channels/${w.general}/permissions`, { permissionOverrides: [] });
    expect((await as(w, 'member').get(`/api/channels/${threadId}/messages`)).status).toBe(200);
  });
});

describe('deleting the parent channel', () => {
  it('removes its threads and their messages', async () => {
    const ch = await as(w, 'admin').post(`/api/servers/${w.serverId}/channels`, { name: 'temp', type: 'text' });
    const channelId = ch.body.channel._id;
    const m = await Message.create({ channelId, serverId: w.serverId, authorId: w.ids.admin, content: 'start' });
    const t = await as(w, 'admin').post(`/api/channels/${channelId}/threads`, { messageId: String(m._id) });
    const tid = t.body.thread._id;
    await as(w, 'admin').post(`/api/channels/${tid}/messages`, { content: 'reply' });
    expect((await as(w, 'admin').delete(`/api/servers/channels/${channelId}`)).status).toBe(200);
    expect(await Channel.exists({ _id: tid })).toBeNull();
    expect(await until(async () => !(await Message.exists({ channelId: tid })))).toBe(true);
  });
});
