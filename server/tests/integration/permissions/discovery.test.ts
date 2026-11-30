/**
 * @file discovery.test.ts
 * @description Server discovery: bật hiển thị (cần mô tả), duyệt / tìm / lọc, tham gia không cần invite,
 * và thuật toán đề xuất (bạn bè, sở thích, hoạt động, đa dạng danh mục, lý do hiển thị).
 * Cần MongoDB chạy ở MONGODB_URI.
 */

import mongoose from 'mongoose';
import { Server } from '../../../src/models/Server';
import { User } from '../../../src/models/User';
import { Ban } from '../../../src/models/Ban';
import { forgetRecommendations, rankServers } from '../../../src/services/discovery';
import { as, buildWorld, connectTestDb, disconnectTestDb, type World } from '../../helpers/world';

let w: World;
const oid = () => new mongoose.Types.ObjectId();

/** A discoverable server with the given members (user ids) */
async function listed(name: string, category: string, tags: string[], memberIds: string[]) {
  return Server.create({
    name,
    description: `${name}: a friendly place to hang out and talk`,
    ownerId: memberIds[0] ?? oid(),
    members: memberIds.map((userId) => ({ userId, role: 'member' })),
    discoverable: true,
    category,
    tags,
  });
}

beforeAll(async () => {
  await connectTestDb();
  w = await buildWorld();
});

afterAll(disconnectTestDb);

describe('listing a server', () => {
  it('needs Manage Server and a real description', async () => {
    expect((await as(w, 'member').patch(`/api/servers/${w.serverId}`, { discoverable: true })).status).toBe(403);
    expect((await as(w, 'admin').patch(`/api/servers/${w.serverId}`, { discoverable: true })).status).toBe(400);
    const ok = await as(w, 'admin').patch(`/api/servers/${w.serverId}`, {
      description: 'Our test community for everything',
      discoverable: true,
      category: 'gaming',
      tags: ['Valorant', 'fps'],
    });
    expect(ok.status).toBe(200);
    expect(ok.body.server.tags).toEqual(['valorant', 'fps']);
    expect((await as(w, 'admin').patch(`/api/servers/${w.serverId}`, { category: 'nope' })).status).toBe(400);
    expect(
      (await as(w, 'admin').patch(`/api/servers/${w.serverId}`, { tags: ['a1', 'b2', 'c3', 'd4', 'e5', 'f6'] })).status
    ).toBe(400);
  });
});

describe('browsing and joining', () => {
  let openId: string;
  beforeAll(async () => {
    openId = String((await listed('Lo-fi Lounge', 'music', ['lofi', 'chill'], [w.ids.admin]))._id);
    await Server.create({ name: 'Hidden', ownerId: w.ids.admin, members: [{ userId: w.ids.admin }] });
  });

  it('lists only discoverable servers, by search and category', async () => {
    const all = await as(w, 'outsider').get('/api/discover');
    const names = all.body.servers.map((s: { name: string }) => s.name);
    expect(names).toEqual(expect.arrayContaining(['Lo-fi Lounge', 'Test server']));
    expect(names).not.toContain('Hidden');
    expect(
      (await as(w, 'outsider').get('/api/discover?category=music')).body.servers.map((s: { name: string }) => s.name)
    ).toEqual(['Lo-fi Lounge']);
    expect((await as(w, 'outsider').get('/api/discover?q=lofi')).body.servers).toHaveLength(1);
    expect((await as(w, 'outsider').get(`/api/discover?q=${encodeURIComponent('(')}`)).status).toBe(200);
    const mine = (await as(w, 'member').get('/api/discover')).body.servers.find(
      (s: { name: string }) => s.name === 'Test server'
    );
    expect(mine.joined).toBe(true);
  });

  it('joins without an invite, once, and respects bans', async () => {
    const res = await as(w, 'outsider').post(`/api/discover/${openId}/join`);
    expect(res.status).toBe(200);
    expect(res.body.alreadyMember).toBe(false);
    expect((await as(w, 'outsider').post(`/api/discover/${openId}/join`)).body.alreadyMember).toBe(true);
    const s = await Server.findById(openId);
    expect(s!.members.filter((m) => String(m.userId) === w.ids.outsider)).toHaveLength(1);

    await Ban.create({ serverId: openId, userId: w.ids.target, bannedBy: w.ids.admin, reason: 'x' });
    expect((await as(w, 'target').post(`/api/discover/${openId}/join`)).status).toBe(403);
    const hidden = await Server.findOne({ name: 'Hidden' });
    expect((await as(w, 'outsider').post(`/api/discover/${hidden!._id}/join`)).status).toBe(404);
  });
});

describe('recommendations', () => {
  it('puts servers with your friends first and says why', async () => {
    const friend = await User.create({
      username: 't_friend',
      email: 'f@test.local',
      passwordHash: 'x',
      displayName: 'Friend',
    });
    await User.updateOne({ _id: w.ids.target2 }, { $addToSet: { friends: friend._id } });
    await listed(
      'Big Server',
      'community',
      [],
      Array.from({ length: 30 }, () => String(oid()))
    );
    await listed("Friend's Club", 'community', [], [String(friend._id)]);
    forgetRecommendations(w.ids.target2);
    const res = await as(w, 'target2').get('/api/discover/recommended');
    expect(res.status).toBe(200);
    expect(res.body.servers[0].name).toBe("Friend's Club");
    expect(res.body.servers[0].reasons).toContain('1 friend is here');
    // never recommends servers you're already in
    expect(res.body.servers.some((s: { name: string }) => s.name === 'Test server')).toBe(false);
  });
});

describe('ranking (pure)', () => {
  const server = (id: string, category: string, tags: string[], members: number) => ({
    _id: id as unknown as mongoose.Types.ObjectId,
    name: id,
    description: '',
    icon: '',
    banner: '',
    createdAt: new Date(Date.now() - 365 * 86400_000),
    category,
    tags,
    members: Array.from({ length: members }, () => ({ userId: oid(), joinedAt: new Date(0) })),
  });
  const empty = {
    friends: new Set<string>(),
    coMembers: new Set<string>(),
    categoryWeight: new Map<string, number>(),
    tagWeight: new Map<string, number>(),
    messagesThisWeek: new Map<string, number>(),
  };

  it('ranks by interest when the person has some', () => {
    const r = rankServers([server('a', 'music', [], 50), server('b', 'gaming', ['fps'], 50)], {
      ...empty,
      categoryWeight: new Map([['gaming', 1]]),
      tagWeight: new Map([['fps', 1]]),
    });
    expect(r[0].server.name).toBe('b');
    expect(r[0].reasons[0]).toMatch(/Matches your interests: fps/);
  });

  it('falls back to activity and size for a newcomer (cold start)', () => {
    const r = rankServers([server('quiet', 'other', [], 10), server('busy', 'other', [], 10)], {
      ...empty,
      messagesThisWeek: new Map([['busy', 500]]),
    });
    expect(r.map((x) => x.server.name)).toEqual(['busy', 'quiet']);
    expect(r[0].reasons).toContain('Active this week');
  });

  it('mixes categories instead of filling the list with one', () => {
    const many = [...['g1', 'g2', 'g3'].map((id) => server(id, 'gaming', [], 100)), server('m1', 'music', [], 80)];
    const r = rankServers(many, empty, 3);
    expect(r.map((x) => x.server.category)).toContain('music');
  });
});
