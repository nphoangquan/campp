/**
 * @file same-moment.test.ts
 * @description Nhiều người (hoặc nhiều lần bấm) làm một việc cùng lúc: cảm xúc, vào server, đuổi,
 * kết bạn, mở tin nhắn riêng. Không ai bị mất thao tác, không có bản ghi trùng, không lỗi 500.
 */
import { Conversation } from '../../../src/models/Conversation';
import { Invite } from '../../../src/models/Invite';
import { Message } from '../../../src/models/Message';
import { Server } from '../../../src/models/Server';
import { User } from '../../../src/models/User';
import { as, buildWorld, connectTestDb, disconnectTestDb, type Who, type World } from '../../helpers/world';

let w: World;
const PEOPLE: Who[] = ['owner', 'admin', 'mod', 'member', 'target', 'target2'];
const statuses = (rs: { status: number }[]) => rs.map((r) => r.status);

beforeAll(connectTestDb);
afterAll(disconnectTestDb);
beforeEach(async () => {
  await Promise.all([User.deleteMany({}), Server.deleteMany({}), Conversation.deleteMany({})]);
  w = await buildWorld();
});

const memberIds = async () => (await Server.findById(w.serverId))!.members.map((m) => String(m.userId));
const react = (who: Who, id: string, emoji: string) =>
  as(w, who).post(`/api/channels/messages/${id}/reactions`, { emoji });

it('keeps everyone’s reaction, in one pile per emoji, and takes them all back', async () => {
  const message = await Message.create({
    content: 'hi',
    authorId: w.ids.owner,
    channelId: w.general,
    serverId: w.serverId,
  });
  const id = String(message._id);
  const all = (emoji: string) => Promise.all(PEOPLE.map((p) => react(p, id, emoji)));

  expect(statuses(await all('a'))).toEqual(PEOPLE.map(() => 200));
  let now = (await Message.findById(id))!.reactions;
  expect(now).toHaveLength(1);
  expect(now[0].users.map(String).sort()).toEqual(PEOPLE.map((p) => w.ids[p]).sort());

  expect(statuses(await all('a'))).toEqual(PEOPLE.map(() => 200));
  now = (await Message.findById(id))!.reactions;
  expect(now).toHaveLength(0);
});

it('never goes over the number of different emoji, and says so', async () => {
  const message = await Message.create({
    content: 'full',
    authorId: w.ids.owner,
    channelId: w.general,
    serverId: w.serverId,
    reactions: Array.from({ length: 18 }, (_, i) => ({ emoji: `e${i}`, users: [w.ids.owner] })),
  });
  const id = String(message._id);
  const rs = await Promise.all(PEOPLE.map((p, i) => react(p, id, `new${i}`)));
  expect(statuses(rs).sort()).toEqual([200, 200, 400, 400, 400, 400]);
  expect((await Message.findById(id))!.reactions).toHaveLength(20);
  expect((await react('mod', id, 'e0')).body.reactions[0].users).toEqual([w.ids.owner, w.ids.mod]); // joining still fits
});

it('adds someone once when they press Join twice, and spends one use of the invite', async () => {
  const invite = await Invite.create({ serverId: w.serverId, code: 'twice123', createdBy: w.ids.owner, maxUses: 5 });
  const rs = await Promise.all([1, 2, 3].map(() => as(w, 'outsider').post('/api/servers/join/twice123')));
  expect(statuses(rs)).toEqual([200, 200, 200]);
  expect((await memberIds()).filter((id) => id === w.ids.outsider)).toHaveLength(1);
  expect((await User.findById(w.ids.outsider))!.servers).toHaveLength(1);
  expect((await Invite.findById(invite._id))!.uses).toBe(1);
});

it('kicks, bans and leaves at the same moment all count', async () => {
  const rs = await Promise.all([
    as(w, 'owner').post(`/api/moderation/${w.serverId}/kick/${w.ids.target}`),
    as(w, 'owner').post(`/api/moderation/${w.serverId}/ban/${w.ids.target2}`),
    as(w, 'member').post(`/api/servers/${w.serverId}/leave`),
  ]);
  expect(statuses(rs).filter((s) => s >= 300)).toEqual([]);
  expect((await memberIds()).sort()).toEqual([w.ids.owner, w.ids.admin, w.ids.mod].sort());
});

it('a change meant for one member never lands on another who took their place in the list', async () => {
  const stale = (await Server.findById(w.serverId))!; // a moderator's request, halfway
  stale.members.find((m) => String(m.userId) === w.ids.target)!.mutedUntil = new Date(Date.now() + 60_000);
  expect((await as(w, 'member').post(`/api/servers/${w.serverId}/leave`)).status).toBe(200);
  await expect(stale.save()).rejects.toThrow();
  expect((await Server.findById(w.serverId))!.members.some((m) => m.mutedUntil)).toBe(false);
});

it('a friend request sent or accepted twice at once leaves one of each', async () => {
  const send = (from: Who, to: Who) => as(w, from).post(`/api/friends/request/${w.ids[to]}`);
  const sent = await Promise.all([send('member', 'mod'), send('member', 'mod'), send('admin', 'mod')]);
  expect(statuses(sent).filter((s) => s >= 500)).toEqual([]);
  const mod = (await User.findById(w.ids.mod))!;
  expect(mod.friendRequests.incoming.map(String).sort()).toEqual([w.ids.member, w.ids.admin].sort());

  const accept = (from: Who) => as(w, 'mod').post(`/api/friends/accept/${w.ids[from]}`);
  const accepted = await Promise.all([accept('member'), accept('member'), accept('admin')]);
  expect(statuses(accepted).filter((s) => s >= 500)).toEqual([]);
  const after = (await User.findById(w.ids.mod))!;
  expect(after.friends.map(String).sort()).toEqual([w.ids.member, w.ids.admin].sort());
  expect(after.friendRequests.incoming).toHaveLength(0);
  expect((await User.findById(w.ids.member))!.friends).toHaveLength(1);
  expect(await Conversation.countDocuments({ participants: w.ids.member })).toBe(1);
});

it('two people asking each other at once can still become friends', async () => {
  const send = (from: Who, to: Who) => as(w, from).post(`/api/friends/request/${w.ids[to]}`);
  const rs = await Promise.all([send('member', 'mod'), send('mod', 'member')]);
  expect(statuses(rs).filter((s) => s >= 500)).toEqual([]);
  await as(w, 'mod').post(`/api/friends/accept/${w.ids.member}`);
  const [a, b] = [(await User.findById(w.ids.mod))!, (await User.findById(w.ids.member))!];
  expect([a.friends.length, b.friends.length]).toEqual([1, 1]);
  for (const u of [a, b]) expect([...u.friendRequests.incoming, ...u.friendRequests.outgoing]).toHaveLength(0);
});

it('opens one conversation when both sides open it at once', async () => {
  const open = (from: Who, to: Who) => as(w, from).post(`/api/dm/conversations/${w.ids[to]}`);
  const rs = await Promise.all([open('owner', 'admin'), open('admin', 'owner'), open('owner', 'admin')]);
  expect(statuses(rs).every((s) => s < 300)).toBe(true);
  expect(await Conversation.countDocuments({})).toBe(1);
});
