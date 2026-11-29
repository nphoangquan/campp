/**
 * @file moderation.test.ts
 * @description Integration test cho route kiểm duyệt (/api/moderation).
 *
 * Kiểm tra: mỗi hành động cần đúng quyền của nó (Kick / Ban / Mute), chỉ tác động được
 * lên người có bậc thấp hơn, không ai đụng được owner hay chính mình, và ai được xem
 * danh sách ban / audit log.
 * Cần MongoDB chạy ở MONGODB_URI (mặc định database `campp-test`).
 */

import { Server } from '../../../src/models/Server';
import { Ban } from '../../../src/models/Ban';
import { AuditLog } from '../../../src/models/AuditLog';
import { as, buildWorld, connectTestDb, disconnectTestDb, type World } from '../../helpers/world';

let w: World;
const mod = (path: string) => `/api/moderation/${w.serverId}${path}`;

beforeAll(async () => {
  await connectTestDb();
  w = await buildWorld();
});

afterAll(disconnectTestDb);

describe('viewing bans and the audit log', () => {
  it.each([
    ['owner', 200],
    ['admin', 200],
    ['mod', 200],
    ['member', 403],
    ['outsider', 403],
  ] as const)('bans list for %s → %i', async (who, status) => {
    expect((await as(w, who).get(mod('/bans'))).status).toBe(status);
  });

  it.each([
    ['mod', 200],
    ['member', 403],
  ] as const)('audit log for %s → %i', async (who, status) => {
    expect((await as(w, who).get(mod('/audit-log'))).status).toBe(status);
  });
});

describe('who can act on whom', () => {
  it('refuses a member without Kick Members', async () => {
    const res = await as(w, 'member').post(mod(`/kick/${w.ids.target}`));
    expect(res.status).toBe(403);
  });

  it.each(['kick', 'ban', 'mute'])('refuses a moderator trying to %s an admin (rank)', async (action) => {
    const res = await as(w, 'mod').post(mod(`/${action}/${w.ids.admin}`));
    expect(res.status).toBe(403);
    expect(res.body.error).toMatch(/ranked below you/);
  });

  it('never touches the owner', async () => {
    expect((await as(w, 'admin').post(mod(`/kick/${w.ids.owner}`))).status).toBe(400);
    expect((await as(w, 'admin').post(mod(`/ban/${w.ids.owner}`))).status).toBe(400);
  });

  it('never acts on yourself', async () => {
    expect((await as(w, 'admin').post(mod(`/kick/${w.ids.admin}`))).status).toBe(400);
    expect((await as(w, 'mod').post(mod(`/mute/${w.ids.mod}`))).status).toBe(400);
  });

  it("doesn't let a moderator lift their own mute", async () => {
    expect((await as(w, 'mod').delete(mod(`/mute/${w.ids.mod}`))).status).toBe(403);
  });
});

describe('actions that go through', () => {
  it('a moderator mutes and unmutes a member', async () => {
    const res = await as(w, 'mod').post(mod(`/mute/${w.ids.member}`), { duration: 10, reason: 'spam' });
    expect(res.status).toBe(200);
    let server = await Server.findById(w.serverId);
    expect(server!.members.find((m) => String(m.userId) === w.ids.member)!.mutedUntil).not.toBeNull();

    expect((await as(w, 'mod').delete(mod(`/mute/${w.ids.member}`))).status).toBe(200);
    server = await Server.findById(w.serverId);
    expect(server!.members.find((m) => String(m.userId) === w.ids.member)!.mutedUntil).toBeNull();
  });

  it('a moderator kicks a member, who leaves the server', async () => {
    expect((await as(w, 'mod').post(mod(`/kick/${w.ids.target}`))).status).toBe(200);
    const server = await Server.findById(w.serverId);
    expect(server!.members.some((m) => String(m.userId) === w.ids.target)).toBe(false);
  });

  it('a moderator bans and unbans a member', async () => {
    expect((await as(w, 'mod').post(mod(`/ban/${w.ids.target2}`), { reason: 'raid' })).status).toBe(200);
    expect(await Ban.exists({ serverId: w.serverId, userId: w.ids.target2 })).toBeTruthy();
    const list = await as(w, 'admin').get(mod('/bans'));
    expect(list.body.bans).toHaveLength(1);

    expect((await as(w, 'mod').delete(mod(`/ban/${w.ids.target2}`))).status).toBe(200);
    expect(await Ban.exists({ serverId: w.serverId, userId: w.ids.target2 })).toBeFalsy();
  });

  it('records each action in the audit log', async () => {
    const actions = (await AuditLog.find({ serverId: w.serverId })).map((l) => l.action).sort();
    expect(actions).toEqual(['MEMBER_BAN', 'MEMBER_KICK', 'MEMBER_MUTE', 'MEMBER_UNBAN', 'MEMBER_UNMUTE'].sort());
  });
});

describe('permissions come from the role settings', () => {
  it('stops a moderator from kicking once their role loses Kick Members', async () => {
    const { Role } = await import('../../../src/models/Role');
    const modRole = await Role.findById(w.roles.moderator);
    const before = modRole!.permissions;
    modRole!.permissions = before & ~(1 << 4); // KICK_MEMBERS
    await modRole!.save();
    try {
      const res = await as(w, 'mod').post(mod(`/kick/${w.ids.member}`));
      expect(res.status).toBe(403);
    } finally {
      modRole!.permissions = before;
      await modRole!.save();
    }
  });
});
