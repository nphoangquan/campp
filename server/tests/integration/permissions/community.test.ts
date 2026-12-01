/**
 * @file community.test.ts
 * @description Integration test cho đợt cài đặt mới: AutoMod (chặn thật, cảnh báo, tự mute,
 * miễn trừ, giữ bí mật danh sách từ), Onboarding (cổng nội quy, tin "đã tham gia") và thông báo
 * chi tiết (mức theo server/kênh, từ khoá, tắt @everyone).
 */
import { Server } from '../../../src/models/Server';
import { User } from '../../../src/models/User';
import { Notification } from '../../../src/models/Notification';
import { AuditLog } from '../../../src/models/AuditLog';
import { Message } from '../../../src/models/Message';
import { as, buildWorld, connectTestDb, disconnectTestDb, type World } from '../../helpers/world';

let w: World;
const send = (who: Parameters<typeof as>[1], content: string) =>
  as(w, who).post(`/api/channels/${w.general}/messages`, { content });
const until = async (fn: () => Promise<boolean>, ms = 3000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
};
const automod = (over: object = {}) => ({
  enabled: true,
  blockedWords: ['scam'],
  blockLinks: false,
  allowedDomains: [],
  blockInvites: false,
  mentionLimit: 0,
  action: 'block_alert',
  timeoutMinutes: 10,
  exemptRoleIds: [],
  ...over,
});

beforeAll(async () => {
  await connectTestDb();
  w = await buildWorld();
  // the users belong to the server (notification settings check this)
  await User.updateMany({}, { $addToSet: { servers: w.serverId } });
});
afterAll(disconnectTestDb);

describe('AutoMod', () => {
  it('only managers can read or change it', async () => {
    expect((await as(w, 'member').get(`/api/servers/${w.serverId}/automod`)).status).toBe(403);
    expect((await as(w, 'mod').put(`/api/servers/${w.serverId}/automod`, automod())).status).toBe(403);
    expect((await as(w, 'admin').put(`/api/servers/${w.serverId}/automod`, automod())).status).toBe(200);
  });

  it('keeps the word list out of what members get', async () => {
    const res = await as(w, 'member').get(`/api/servers/${w.serverId}`);
    expect(JSON.stringify(res.body)).not.toContain('scam');
  });

  it('survives other saves of the server (it is not loaded there)', async () => {
    const s = await Server.findById(w.serverId);
    s!.name = 'renamed';
    await s!.save();
    const back = await Server.findById(w.serverId).select('+automod').lean();
    expect(back!.automod.blockedWords).toEqual(['scam']);
  });

  it('blocks a member, logs it, and lets moderators through', async () => {
    const res = await send('member', 'great SCAM deal');
    expect(res.status).toBe(422);
    expect(res.body.error).toMatch(/AutoMod/);
    expect(await Message.exists({ content: 'great SCAM deal' })).toBeNull();
    expect(
      await AuditLog.exists({ serverId: w.serverId, action: 'AUTOMOD_BLOCK', targetId: w.ids.member })
    ).toBeTruthy();
    expect((await send('mod', 'warning: scam going around')).status).toBe(201);
    expect((await send('member', 'hello')).status).toBe(201);
  });

  it('checks edits too', async () => {
    const ok = await send('member', 'fine text');
    const edit = await as(w, 'member').patch(`/api/channels/messages/${ok.body.message._id}`, {
      content: 'now a scam',
    });
    expect(edit.status).toBe(422);
  });

  it('can mute the author', async () => {
    await as(w, 'admin').put(
      `/api/servers/${w.serverId}/automod`,
      automod({ action: 'block_timeout', timeoutMinutes: 5 })
    );
    expect((await send('target', 'scam')).status).toBe(422);
    expect((await send('target', 'sorry')).status).toBe(403); // muted now
    const s = await Server.findById(w.serverId);
    const m = s!.members.find((x) => String(x.userId) === w.ids.target)!;
    expect(m.mutedUntil!.getTime()).toBeGreaterThan(Date.now());
    m.mutedUntil = null;
    await s!.save();
  });

  it('leaves exempt roles alone', async () => {
    await as(w, 'admin').put(
      `/api/servers/${w.serverId}/automod`,
      automod({ action: 'block', exemptRoleIds: [w.roles.everyone] })
    );
    expect((await send('member', 'scam is fine for exempt roles')).status).toBe(201);
    await as(w, 'admin').put(`/api/servers/${w.serverId}/automod`, automod({ enabled: false }));
  });

  it('refuses bad settings', async () => {
    expect(
      (await as(w, 'admin').put(`/api/servers/${w.serverId}/automod`, automod({ allowedDomains: ['not a domain'] })))
        .status
    ).toBe(400);
    expect(
      (
        await as(w, 'admin').put(
          `/api/servers/${w.serverId}/automod`,
          automod({ exemptRoleIds: ['000000000000000000000000'] })
        )
      ).status
    ).toBe(400);
  });
});

describe('Onboarding', () => {
  const onboarding = (over: object = {}) => ({
    enabled: true,
    welcomeTitle: 'Welcome',
    welcomeMessage: 'Be kind',
    rules: ['No spam'],
    requireAgreement: true,
    systemChannelId: w.general,
    ...over,
  });

  it('needs a rule before asking people to agree', async () => {
    expect((await as(w, 'admin').put(`/api/servers/${w.serverId}/onboarding`, onboarding({ rules: [] }))).status).toBe(
      400
    );
  });

  it('does not lock out people already here when the gate turns on', async () => {
    expect((await as(w, 'admin').put(`/api/servers/${w.serverId}/onboarding`, onboarding())).status).toBe(200);
    expect((await send('member', 'still here')).status).toBe(201);
    // members get the welcome card and rules with the server
    const got = await as(w, 'member').get(`/api/servers/${w.serverId}`);
    expect(got.body.server.onboarding.rules).toEqual(['No spam']);
    expect(got.body.server.onboarding.requireAgreement).toBe(true);
  });

  it('makes a newcomer agree before talking, and announces them', async () => {
    const s = await Server.findById(w.serverId);
    const inv = await as(w, 'owner').post(`/api/servers/${w.serverId}/invites`, { maxAgeSeconds: 3600, maxUses: 0 });
    expect((await as(w, 'outsider').post(`/api/servers/join/${inv.body.invite.code}`)).status).toBe(200);
    expect(
      await until(
        async () => !!(await Message.exists({ type: 'system', authorId: w.ids.outsider, channelId: w.general }))
      )
    ).toBe(true);
    expect((await as(w, 'outsider').get(`/api/channels/${w.general}/messages`)).status).toBe(200);
    expect((await send('outsider', 'hi all')).status).toBe(403);
    expect((await as(w, 'outsider').post(`/api/servers/${w.serverId}/rules/accept`)).status).toBe(200);
    expect((await send('outsider', 'hi all')).status).toBe(201);
    expect(s).toBeTruthy();
  });
});

describe('Notification levels and keywords', () => {
  const prefs = (who: Parameters<typeof as>[1], body: object) =>
    as(w, who).patch('/api/users/me/notification-prefs', body);

  it('validates input', async () => {
    expect((await prefs('member', { keywords: ['x'] })).status).toBe(400);
    expect(
      (await prefs('member', { quietHours: { enabled: true, start: '25:00', end: '07:00', timeZone: 'UTC' } })).status
    ).toBe(400);
    expect(
      (await prefs('member', { quietHours: { enabled: true, start: '23:00', end: '07:00', timeZone: 'Nope/Zone' } }))
        .status
    ).toBe(400);
  });

  it('a keyword notifies like a mention', async () => {
    expect((await prefs('member', { keywords: ['đá bóng'] })).status).toBe(200);
    const res = await send('mod', 'Chiều nay DA BONG nhé');
    expect(
      await until(
        async () =>
          !!(await Notification.exists({ userId: w.ids.member, type: 'keyword', messageId: res.body.message._id }))
      )
    ).toBe(true);
  });

  it('"nothing" on the server stops mentions, and mirrors mutedServers', async () => {
    expect((await prefs('member', { server: { serverId: w.serverId, level: 'nothing' } })).status).toBe(200);
    expect((await User.findById(w.ids.member))!.mutedServers.map(String)).toContain(w.serverId);
    const res = await send('mod', '@t_member ping');
    await new Promise((r) => setTimeout(r, 400));
    expect(await Notification.exists({ messageId: res.body.message._id })).toBeNull();
  });

  it('a channel setting overrides the server', async () => {
    expect((await prefs('member', { channel: { channelId: w.general, level: 'mentions' } })).status).toBe(200);
    const res = await send('mod', '@t_member again');
    expect(
      await until(async () => !!(await Notification.exists({ userId: w.ids.member, messageId: res.body.message._id })))
    ).toBe(true);
    await prefs('member', {
      channel: { channelId: w.general, level: 'default' },
      server: { serverId: w.serverId, level: 'mentions' },
    });
  });

  it('suppress @everyone skips @everyone but not direct mentions', async () => {
    await prefs('member', { server: { serverId: w.serverId, suppressEveryone: true } });
    const all = await send('mod', '@everyone meeting');
    const direct = await send('mod', '@t_member you too');
    expect(
      await until(
        async () => !!(await Notification.exists({ userId: w.ids.member, messageId: direct.body.message._id }))
      )
    ).toBe(true);
    expect(await Notification.exists({ userId: w.ids.member, messageId: all.body.message._id })).toBeNull();
  });

  it('refuses servers you are not in', async () => {
    expect((await prefs('member', { server: { serverId: '000000000000000000000000', level: 'all' } })).status).toBe(
      403
    );
  });
});
