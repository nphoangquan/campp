/**
 * @file plus.test.ts
 * @description Giai đoạn 5: Camp Plus chỉ thêm quyền lợi. Không Plus: tin nhắn tối đa 2000 ký tự,
 * file theo giới hạn cũ, emoji chỉ dùng trong server của nó. Có Plus: 4000 ký tự, file 200 MB,
 * emoji của server mình ở bất kỳ đâu (cả DM, cả reaction). Hết hạn thì mất quyền gửi thêm,
 * nhưng vẫn gỡ được reaction của mình. Cần MongoDB ở MONGODB_URI.
 */
import { User } from '../../../src/models/User';
import { Server } from '../../../src/models/Server';
import { Emoji } from '../../../src/models/Emoji';
import { Message } from '../../../src/models/Message';
import { Upload } from '../../../src/models/Upload';
import { contentRefusal } from '../../../src/utils/plus';
import { registerMessageHandlers } from '../../../src/socket/handlers/message.handler';
import { as, buildWorld, connectTestDb, disconnectTestDb, type World } from '../../helpers/world';

let w: World;
let homeEmoji: string;
let otherEmoji: string;
const MB = 1024 * 1024;

const setPlus = (userId: string, days: number | null) =>
  User.updateOne(
    { _id: userId },
    days === null ? { $unset: { plusUntil: 1 } } : { $set: { plusUntil: new Date(Date.now() + days * 86_400_000) } }
  );

beforeAll(async () => {
  await connectTestDb();
  w = await buildWorld();
  // a second server that `member` is in, with its own emoji
  const other = await Server.create({ name: 'Other', ownerId: w.ids.target, members: [{ userId: w.ids.target }] });
  await Server.updateOne({ _id: other._id }, { $push: { members: { userId: w.ids.member, role: 'member' } } });
  const [home, away] = await Emoji.insertMany([
    { serverId: w.serverId, name: 'home', url: '/api/uploads/emoji/home.webp', createdBy: w.ids.owner },
    { serverId: other._id, name: 'away', url: '/api/uploads/emoji/away.webp', createdBy: w.ids.target },
  ]);
  homeEmoji = `<:home:${home._id}>`;
  otherEmoji = `<:away:${away._id}>`;
});
afterAll(disconnectTestDb);
afterEach(() => setPlus(w.ids.member, null));

const send = (content: string) => as(w, 'member').post(`/api/channels/${w.general}/messages`, { content });

describe('message length', () => {
  it('holds free accounts to 2000 characters and Plus to 4000', async () => {
    expect((await send('a'.repeat(2000))).status).toBe(201);
    const long = await send('a'.repeat(2001));
    expect(long.status).toBe(403);
    expect(long.body).toEqual({ error: expect.stringMatching(/Camp Plus/), plus: 'length' });

    await setPlus(w.ids.member, 30);
    expect((await send('a'.repeat(4000))).status).toBe(201);
    expect((await send('a'.repeat(4001))).status).toBe(400);
  });

  it('treats an expired Plus as no Plus, including when editing', async () => {
    await setPlus(w.ids.member, 30);
    const sent = await send('short');
    await setPlus(w.ids.member, -1);
    const edit = await as(w, 'member').patch(`/api/channels/messages/${sent.body.message._id}`, {
      content: 'b'.repeat(3000),
    });
    expect(edit.status).toBe(403);
  });
});

describe('server emoji outside their server', () => {
  it('lets anyone use the emoji of the server they are typing in', async () => {
    expect((await send(`hi ${homeEmoji}`)).status).toBe(201);
  });

  it('needs Plus to use another server’s emoji, and membership of that server', async () => {
    expect((await send(`hi ${otherEmoji}`)).status).toBe(403);
    await setPlus(w.ids.member, 30);
    expect((await send(`hi ${otherEmoji}`)).status).toBe(201);
    // Plus doesn't open emoji of servers you're not in
    await setPlus(w.ids.mod, 30);
    const mod = await as(w, 'mod').post(`/api/channels/${w.general}/messages`, { content: otherEmoji });
    expect(mod.status).toBe(403);
    expect(mod.body.error).toMatch(/servers you're in/);
    await setPlus(w.ids.mod, null);
  });

  it('checks reactions the same way, but always lets you take yours back', async () => {
    const msg = await Message.create({
      content: 'react',
      authorId: w.ids.owner,
      channelId: w.general,
      serverId: w.serverId,
    });
    const react = () => as(w, 'member').post(`/api/channels/messages/${msg._id}/reactions`, { emoji: otherEmoji });
    expect((await react()).status).toBe(403);
    await setPlus(w.ids.member, 30);
    expect((await react()).status).toBe(200);
    await setPlus(w.ids.member, -1);
    expect((await react()).status).toBe(200); // removed
    expect((await Message.findById(msg._id).lean())?.reactions).toHaveLength(0);
  });

  it('allows them in DMs only with Plus; unknown ids pass as plain text', async () => {
    expect(await contentRefusal(w.ids.member, homeEmoji, null)).toEqual({
      error: expect.stringMatching(/Camp Plus/),
      plus: 'emoji',
    });
    await setPlus(w.ids.member, 30);
    expect(await contentRefusal(w.ids.member, homeEmoji, null)).toBeNull();
    expect(await contentRefusal(w.ids.target2, '<:gone:0123456789abcdef01234567>', w.serverId)).toBeNull();
  });

  it('resolves emoji by id for anyone signed in, so foreign emoji render', async () => {
    const id = otherEmoji.slice(-25, -1);
    const res = await as(w, 'outsider').get(`/api/emojis?ids=${id},nope`);
    expect(res.body.emojis).toEqual([expect.objectContaining({ _id: id, name: 'away' })]);
    expect(res.body.emojis[0].createdBy).toBeUndefined();
  });
});

describe('uploads', () => {
  const intent = (size: number, type = 'application/zip') =>
    as(w, 'member').post('/api/media/intent', { kind: 'attachment', name: 'big.zip', size, type });

  it('raises attachment limits with Plus, but not picture limits', async () => {
    const free = await intent(150 * MB);
    expect(free.status).toBe(413);
    expect(free.body).toEqual({ error: expect.stringMatching(/larger with Camp Plus/), plus: 'upload' });
    await setPlus(w.ids.member, 30);
    expect((await intent(150 * MB)).status).toBe(201);
    expect((await intent(201 * MB)).status).toBe(413);
    expect((await intent(30 * MB, 'image/png')).status).toBe(413);
  });

  it('stops at the daily allowance', async () => {
    await Upload.deleteMany({ ownerId: w.ids.member });
    for (let i = 0; i < 20; i++) expect((await intent(100 * MB, 'video/mp4')).status).toBe(201);
    const over = await intent(100 * MB, 'video/mp4');
    expect(over.status).toBe(429);
    expect(over.body.error).toMatch(/today/);
  });
});

describe('badges and account', () => {
  it('shows Plus on the profile card while it lasts, and /me carries the end date', async () => {
    expect((await as(w, 'outsider').get(`/api/users/${w.ids.member}/badges`)).body).toEqual({ plus: false });
    await setPlus(w.ids.member, 30);
    expect((await as(w, 'outsider').get(`/api/users/${w.ids.member}/badges`)).body).toEqual({ plus: true });
    expect((await as(w, 'member').get('/api/auth/me')).body.user.plusUntil).toBeTruthy();
  });
});

/** The channel UI reacts and edits over the socket: drive the real handlers with a stand-in socket. */
function socketAs(userId: string) {
  const on: Record<string, (...a: unknown[]) => Promise<void>> = {};
  const room = { emit: () => true, to: () => room };
  const socket = { on: (event: string, fn: (...a: unknown[]) => Promise<void>) => (on[event] = fn), to: () => room };
  registerMessageHandlers(room as never, socket as never, userId);
  return (event: string, data: unknown) =>
    new Promise<{ success: boolean; error?: string }>((done) => void on[event](data, done));
}

describe('socket paths', () => {
  it('checks another server’s emoji on socket reactions too', async () => {
    const msg = await Message.create({
      content: 'x',
      authorId: w.ids.owner,
      channelId: w.general,
      serverId: w.serverId,
    });
    const emit = socketAs(w.ids.member);
    const refused = await emit('toggleReaction', { messageId: String(msg._id), emoji: otherEmoji });
    expect(refused).toEqual({ success: false, error: expect.stringMatching(/Camp Plus/), plus: 'emoji' });
    await setPlus(w.ids.member, 30);
    expect((await emit('toggleReaction', { messageId: String(msg._id), emoji: otherEmoji })).success).toBe(true);
    await setPlus(w.ids.member, null);
    // taking it back after Plus ends
    expect((await emit('toggleReaction', { messageId: String(msg._id), emoji: otherEmoji })).success).toBe(true);
  });

  it('lets an edit keep what the message already had after Plus ends, but not add more', async () => {
    await setPlus(w.ids.member, 30);
    const long = 'c'.repeat(3000);
    const msg = await Message.create({
      content: `${long} ${otherEmoji}`,
      authorId: w.ids.member,
      channelId: w.general,
      serverId: w.serverId,
    });
    await setPlus(w.ids.member, null);
    const emit = socketAs(w.ids.member);
    const typoFix = await emit('editMessage', {
      messageId: String(msg._id),
      content: `${long.slice(1)}! ${otherEmoji}`,
    });
    expect(typoFix.success).toBe(true);
    const longer = await emit('editMessage', { messageId: String(msg._id), content: `${long}!! more ${otherEmoji}` });
    expect(longer).toEqual({ success: false, error: expect.stringMatching(/Camp Plus/), plus: 'length' });
    const other = await Emoji.create({ serverId: w.serverId, name: 'other2', url: '/x.webp', createdBy: w.ids.owner });
    expect(
      (await emit('editMessage', { messageId: String(msg._id), content: `short ${otherEmoji} <:other2:${other._id}>` }))
        .success
    ).toBe(true);
  });
});
