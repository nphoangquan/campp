/**
 * @file phase2.test.ts
 * @description Integration test cho đợt 2: mức xác minh (email / tuổi tài khoản / thời gian
 * trong server), chống raid và tạm dừng nhận người, quản lý thành viên (tìm, lọc, nguồn vào,
 * thao tác hàng loạt, dọn người không hoạt động) và Insights.
 */
import { Server } from '../../../src/models/Server';
import { User } from '../../../src/models/User';
import { Message } from '../../../src/models/Message';
import { Role } from '../../../src/models/Role';
import { AuditLog } from '../../../src/models/AuditLog';
import { verificationBlock } from '../../../src/utils/memberPermissions';
import { as, buildWorld, connectTestDb, disconnectTestDb, type World } from '../../helpers/world';

let w: World;
const send = (who: Parameters<typeof as>[1], content: string) =>
  as(w, who).post(`/api/channels/${w.general}/messages`, { content });
const safety = (over: object = {}) => ({
  requireVerifiedEmail: false,
  minAccountAgeMinutes: 0,
  minMemberAgeMinutes: 0,
  raidProtection: false,
  raidJoinsPerMinute: 10,
  raidPauseMinutes: 30,
  ...over,
});

beforeAll(async () => {
  await connectTestDb();
  w = await buildWorld();
});
afterAll(disconnectTestDb);

describe('verificationBlock (pure)', () => {
  const s = (o: object) => ({ safety: { ...safety(), joinsPausedUntil: null, ...o } });
  const now = Date.parse('2026-01-01T12:00:00Z');
  it('asks for a verified email first', () =>
    expect(
      verificationBlock(s({ requireVerifiedEmail: true }), { joinedAt: new Date(0) }, { emailVerified: false }, now)
        ?.reason
    ).toBe('email'));
  it('waits out account age, then member age', () => {
    const young = { emailVerified: true, createdAt: new Date(now - 60_000) };
    expect(verificationBlock(s({ minAccountAgeMinutes: 5 }), { joinedAt: new Date(0) }, young, now)?.reason).toBe(
      'account'
    );
    expect(
      verificationBlock(
        s({ minMemberAgeMinutes: 10 }),
        { joinedAt: new Date(now - 5 * 60_000) },
        young,
        now
      )?.until?.getTime()
    ).toBe(now + 5 * 60_000);
    expect(
      verificationBlock(s({ minMemberAgeMinutes: 10 }), { joinedAt: new Date(now - 11 * 60_000) }, young, now)
    ).toBeNull();
  });
});

describe('verification gate', () => {
  it('only managers change it', async () => {
    expect((await as(w, 'mod').put(`/api/servers/${w.serverId}/safety`, safety())).status).toBe(403);
    expect(
      (await as(w, 'admin').put(`/api/servers/${w.serverId}/safety`, safety({ raidJoinsPerMinute: 1 }))).status
    ).toBe(400);
  });

  it('holds back plain members without a verified email, but not staff', async () => {
    await User.updateMany({}, { emailVerified: false });
    await as(w, 'admin').put(`/api/servers/${w.serverId}/safety`, safety({ requireVerifiedEmail: true }));
    expect((await send('member', 'hi')).status).toBe(403);
    expect((await as(w, 'member').get(`/api/channels/${w.general}/messages`)).status).toBe(200);
    expect((await send('mod', 'staff can talk')).status).toBe(201);
    await User.updateOne({ _id: w.ids.member }, { emailVerified: true });
    expect((await send('member', 'verified now')).status).toBe(201);
  });

  it('trusts anyone with a custom role', async () => {
    const role = await Role.create({
      serverId: w.serverId,
      name: 'Regular',
      type: 'member',
      isSystemRole: false,
      permissions: 0,
      position: 1,
    });
    await Server.updateOne(
      { _id: w.serverId, 'members.userId': w.ids.target },
      { $push: { 'members.$.customRoleIds': role._id } }
    );
    expect((await send('target', 'role holder')).status).toBe(201);
  });

  it('makes newcomers wait for the member age', async () => {
    await as(w, 'admin').put(`/api/servers/${w.serverId}/safety`, safety({ minMemberAgeMinutes: 10 }));
    await User.updateOne({ _id: w.ids.target2 }, { emailVerified: true });
    await Server.updateOne(
      { _id: w.serverId, 'members.userId': w.ids.target2 },
      { $set: { 'members.$.joinedAt': new Date() } }
    );
    expect((await send('target2', 'too soon')).status).toBe(403);
    await Server.updateOne(
      { _id: w.serverId, 'members.userId': w.ids.target2 },
      { $set: { 'members.$.joinedAt': new Date(Date.now() - 11 * 60_000) } }
    );
    expect((await send('target2', 'now ok')).status).toBe(201);
    await as(w, 'admin').put(`/api/servers/${w.serverId}/safety`, safety());
  });
});

describe('joins: pause and raid protection', () => {
  let code: string;
  beforeAll(async () => {
    code = (await as(w, 'owner').post(`/api/servers/${w.serverId}/invites`, { maxAgeSeconds: 3600, maxUses: 0 })).body
      .invite.code;
  });

  it('a paused server turns joins away, and opens again', async () => {
    expect((await as(w, 'member').post(`/api/servers/${w.serverId}/safety/pause`, { minutes: 30 })).status).toBe(403);
    expect((await as(w, 'admin').post(`/api/servers/${w.serverId}/safety/pause`, { minutes: 30 })).status).toBe(200);
    const res = await as(w, 'outsider').post(`/api/servers/join/${code}`);
    expect(res.status).toBe(403);
    expect(res.body.paused).toBe(true);
    await as(w, 'admin').post(`/api/servers/${w.serverId}/safety/pause`, { minutes: 0 });
    const ok = await as(w, 'outsider').post(`/api/servers/join/${code}`);
    expect(ok.status).toBe(200);
  });

  it('records how someone joined', async () => {
    const s = await Server.findById(w.serverId);
    const m = s!.members.find((x) => String(x.userId) === w.ids.outsider)!;
    expect(m.joinedVia?.kind).toBe('invite');
    expect(m.joinedVia?.code).toBe(code);
    expect(String(m.joinedVia?.inviterId)).toBe(w.ids.owner);
  });

  it('pauses joins by itself when too many arrive in a minute', async () => {
    await as(w, 'admin').put(
      `/api/servers/${w.serverId}/safety`,
      safety({ raidProtection: true, raidJoinsPerMinute: 3 })
    );
    const extra = await User.insertMany(
      [1, 2, 3, 4].map((i) => ({
        username: `raid_${i}`,
        email: `raid${i}@t.local`,
        passwordHash: 'x',
        displayName: `Raid ${i}`,
      }))
    );
    const { signAccessToken } = await import('../../../src/utils/jwt');
    const statuses: number[] = [];
    for (const u of extra) {
      const r = await (
        await import('supertest')
      )
        .default((await import('../../../src/app')).default)
        .post(`/api/servers/join/${code}`)
        .set('Authorization', `Bearer ${signAccessToken({ userId: String(u._id), email: u.email })}`);
      statuses.push(r.status);
      await new Promise((r2) => setTimeout(r2, 150));
    }
    expect(statuses.filter((s) => s === 403).length).toBeGreaterThan(0);
    const s = await Server.findById(w.serverId);
    expect(s!.safety.joinsPausedUntil!.getTime()).toBeGreaterThan(Date.now());
    expect(await AuditLog.exists({ serverId: w.serverId, action: 'RAID_PAUSE' })).toBeTruthy();
    await as(w, 'admin').post(`/api/servers/${w.serverId}/safety/pause`, { minutes: 0 });
    await as(w, 'admin').put(`/api/servers/${w.serverId}/safety`, safety());
  });
});

describe('members manager', () => {
  it('is for staff only', async () => {
    expect((await as(w, 'member').get(`/api/servers/${w.serverId}/members/manage`)).status).toBe(403);
  });

  it('searches, filters and pages on the server', async () => {
    const all = await as(w, 'mod').get(`/api/servers/${w.serverId}/members/manage`);
    expect(all.status).toBe(200);
    expect(all.body.total).toBeGreaterThan(5);
    expect(all.body.members[0].isOwner).toBe(true); // highest role first
    const found = await as(w, 'mod').get(`/api/servers/${w.serverId}/members/manage?q=t_targ`);
    expect(found.body.members.map((m: { username: string }) => m.username).sort()).toEqual(['t_target', 't_target2']);
    const mods = await as(w, 'mod').get(`/api/servers/${w.serverId}/members/manage?role=moderator`);
    expect(mods.body.members.map((m: { username: string }) => m.username)).toEqual(['t_mod']);
    const regex = await as(w, 'mod').get(`/api/servers/${w.serverId}/members/manage?q=${encodeURIComponent('.*(')}`);
    expect(regex.status).toBe(200);
    expect(regex.body.total).toBe(0);
  });

  it('shows when someone last wrote', async () => {
    await send('mod', 'activity');
    const res = await as(w, 'mod').get(`/api/servers/${w.serverId}/members/manage?q=t_mod`);
    expect(res.body.members[0].lastMessageAt).toBeTruthy();
  });

  it('bulk-adds a role and skips people you cannot touch', async () => {
    const role = await Role.create({
      serverId: w.serverId,
      name: 'Bulk',
      type: 'member',
      isSystemRole: false,
      permissions: 0,
      position: 2,
    });
    const res = await as(w, 'admin').post(`/api/servers/${w.serverId}/members/bulk`, {
      action: 'add_role',
      roleId: String(role._id),
      userIds: [w.ids.member, w.ids.target2, w.ids.owner],
    });
    expect(res.body).toEqual({ done: 2, skipped: 1 });
    const s = await Server.findById(w.serverId);
    expect(s!.members.find((m) => String(m.userId) === w.ids.member)!.customRoleIds.map(String)).toContain(
      String(role._id)
    );
    const del = await as(w, 'admin').post(`/api/servers/${w.serverId}/members/bulk`, {
      action: 'remove_role',
      roleId: String(role._id),
      userIds: [w.ids.member, w.ids.target2],
    });
    expect(del.body.done).toBe(2);
  });

  it('a moderator cannot bulk-kick an admin', async () => {
    const res = await as(w, 'mod').post(`/api/servers/${w.serverId}/members/bulk`, {
      action: 'kick',
      userIds: [w.ids.admin],
    });
    expect(res.body).toEqual({ done: 0, skipped: 1 });
  });

  it('prunes only quiet, role-less members, after a dry run', async () => {
    // make two members old: one wrote recently, one never did
    await Server.updateOne(
      { _id: w.serverId },
      { $set: { 'members.$[m].joinedAt': new Date(Date.now() - 40 * 86_400_000) } },
      { arrayFilters: [{ 'm.userId': { $in: [w.ids.member, w.ids.outsider] } }] }
    );
    await Message.create({ channelId: w.general, serverId: w.serverId, authorId: w.ids.member, content: 'still here' });
    const dry = await as(w, 'admin').post(`/api/servers/${w.serverId}/members/prune`, { days: 30, dryRun: true });
    expect(dry.body.count).toBe(1);
    expect(dry.body.sample).toEqual(['outsider']);
    const real = await as(w, 'admin').post(`/api/servers/${w.serverId}/members/prune`, { days: 30, dryRun: false });
    expect(real.body.removed).toBe(1);
    const s = await Server.findById(w.serverId);
    expect(s!.members.some((m) => String(m.userId) === w.ids.outsider)).toBe(false);
    expect(s!.members.some((m) => String(m.userId) === w.ids.member)).toBe(true);
    expect((await User.findById(w.ids.outsider))!.servers.map(String)).not.toContain(w.serverId);
  });
});

describe('insights', () => {
  it('is for server managers', async () => {
    expect((await as(w, 'mod').get(`/api/servers/${w.serverId}/insights`)).status).toBe(403);
  });

  it('counts messages, active people and busy hours in the viewer’s zone', async () => {
    const res = await as(w, 'admin').get(`/api/servers/${w.serverId}/insights?days=7&tz=Asia/Ho_Chi_Minh`);
    expect(res.status).toBe(200);
    expect(res.body.activity).toHaveLength(7);
    expect(res.body.members).toHaveLength(7);
    expect(res.body.summary.messages).toBeGreaterThan(0);
    expect(res.body.summary.activeMembers).toBeGreaterThan(0);
    expect(res.body.hours).toHaveLength(7);
    expect(res.body.hours[0]).toHaveLength(24);
    const sum = res.body.hours.flat().reduce((a: number, b: number) => a + b, 0);
    expect(sum).toBe(res.body.summary.messages);
    expect(res.body.topChannels[0].name).toBe('general');
    expect(res.body.activity.at(-1).day).toBe(res.body.today);
  });

  it('falls back to UTC for an unknown zone', async () => {
    const res = await as(w, 'admin').get(`/api/servers/${w.serverId}/insights?tz=Nope/Nowhere`);
    expect(res.body.timeZone).toBe('UTC');
  });
});
