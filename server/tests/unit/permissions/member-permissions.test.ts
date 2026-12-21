/**
 * @file member-permissions.test.ts
 * @description Unit test cho quyền theo role và theo kênh (utils/memberPermissions.ts).
 *
 * Bao gồm:
 * - getMemberAccess: gộp quyền từ role hệ thống, role Member (@everyone) và role tuỳ chỉnh
 * - channelPermsFor: thứ tự áp dụng override giống Discord
 *   (quyền role → override Everyone → override các role khác, allow thắng deny giữa các role)
 * - Owner và Administrator bỏ qua override; mất View Channel thì mất toàn bộ quyền trong kênh
 * - rankOf / outranks: chỉ tác động được lên người có bậc thấp hơn
 */

import mongoose from 'mongoose';
import { Role } from '../../../src/models/Role';
import {
  ROLE_RANK,
  canViewChannel,
  channelPermsFor,
  getMemberAccess,
  outranks,
  rankOf,
  type MemberAccess,
} from '../../../src/utils/memberPermissions';
import {
  ADMIN_PERMISSIONS,
  ALL_PERMISSIONS,
  MEMBER_PERMISSIONS,
  MODERATOR_PERMISSIONS,
  Permissions,
} from '../../../src/utils/permissions';
import type { IServer } from '../../../src/models/Server';

const id = () => new mongoose.Types.ObjectId().toString();

const OWNER = id();
const ADMIN = id();
const MOD = id();
const MEMBER = id();
const OUTSIDER = id();

const ROLE_ADMIN = id();
const ROLE_MOD = id();
const ROLE_EVERYONE = id();
const ROLE_TEAM = id(); // custom role
const ROLE_MUTED = id(); // custom role that takes things away in a channel

const VIEW = Permissions.READ_MESSAGES;
const SEND = Permissions.SEND_MESSAGES;

/** A plain server object shaped like the Mongoose document the helpers read. */
function makeServer(): IServer {
  const m = (userId: string, role: 'admin' | 'moderator' | 'member', custom: string[] = []) => ({
    userId: { toString: () => userId },
    role,
    customRoleIds: custom,
  });
  return {
    _id: 'server-1',
    ownerId: { toString: () => OWNER },
    members: [
      m(OWNER, 'admin'),
      m(ADMIN, 'admin'),
      m(MOD, 'moderator', [ROLE_TEAM]),
      m(MEMBER, 'member', [ROLE_MUTED]),
    ],
  } as unknown as IServer;
}

const ROLES = [
  { _id: ROLE_ADMIN, type: 'admin', isSystemRole: true, permissions: ADMIN_PERMISSIONS },
  { _id: ROLE_MOD, type: 'moderator', isSystemRole: true, permissions: MODERATOR_PERMISSIONS },
  { _id: ROLE_EVERYONE, type: 'member', isSystemRole: true, permissions: MEMBER_PERMISSIONS },
  { _id: ROLE_TEAM, type: 'member', isSystemRole: false, permissions: Permissions.MANAGE_MESSAGES },
  { _id: ROLE_MUTED, type: 'member', isSystemRole: false, permissions: 0 },
];

/** Role.find(...).select(...).lean() resolves to the given roles. */
function stubRoles(roles = ROLES) {
  return jest.spyOn(Role, 'find').mockReturnValue({
    select: () => ({ lean: () => Promise.resolve(roles) }),
  } as never);
}

/** A non-owner member holding exactly these roles. */
function access(perms: number, roleIds: string[], extra: Partial<MemberAccess> = {}): MemberAccess {
  return {
    userId: 'u-test',
    isOwner: false,
    isMember: true,
    perms,
    rank: 1,
    roleIds,
    everyoneRoleId: ROLE_EVERYONE,
    can: (p) => (perms & p) === p,
    ...extra,
  };
}

const channel = (overrides: { roleId: string; member?: boolean; allow: number; deny: number }[]) => ({
  permissionOverrides: overrides as never,
});

afterEach(() => jest.restoreAllMocks());

describe('getMemberAccess', () => {
  it('gives the owner every permission and the highest rank', async () => {
    stubRoles();
    const a = await getMemberAccess(makeServer(), OWNER);
    expect(a.isOwner).toBe(true);
    expect(a.perms).toBe(ALL_PERMISSIONS);
    expect(a.rank).toBe(Infinity);
    expect(a.can(Permissions.BAN_MEMBERS)).toBe(true);
  });

  it('gives a non-member nothing', async () => {
    stubRoles();
    const a = await getMemberAccess(makeServer(), OUTSIDER);
    expect(a.isMember).toBe(false);
    expect(a.perms).toBe(0);
    expect(a.can(VIEW)).toBe(false);
  });

  it('ORs the system role, the Member role and custom roles together', async () => {
    stubRoles();
    const a = await getMemberAccess(makeServer(), MOD);
    expect(a.perms).toBe(MODERATOR_PERMISSIONS | MEMBER_PERMISSIONS | Permissions.MANAGE_MESSAGES);
    expect(a.roleIds.sort()).toEqual([ROLE_MOD, ROLE_EVERYONE, ROLE_TEAM].sort());
    expect(a.rank).toBe(ROLE_RANK.moderator);
    expect(a.everyoneRoleId).toBe(ROLE_EVERYONE);
  });

  it('uses the role documents, so editing a role changes what members can do', async () => {
    const weakened = ROLES.map((r) => (r._id === ROLE_MOD ? { ...r, permissions: VIEW } : r));
    stubRoles(weakened);
    const a = await getMemberAccess(makeServer(), MOD);
    expect(a.can(Permissions.KICK_MEMBERS)).toBe(false);
  });

  it('treats Administrator as every permission', async () => {
    stubRoles();
    const a = await getMemberAccess(makeServer(), ADMIN);
    expect(a.can(Permissions.MANAGE_ROLES)).toBe(true);
    expect(a.can(Permissions.BAN_MEMBERS)).toBe(true);
  });
});

describe('channelPermsFor', () => {
  const base = MEMBER_PERMISSIONS; // view, send, attach, react, voice

  it('returns the role bits when the channel has no overrides', () => {
    expect(channelPermsFor(access(base, [ROLE_EVERYONE]), channel([]))).toBe(base);
  });

  it('a member override beats the role overrides, both ways (Discord)', () => {
    const CONNECT = Permissions.CONNECT_VOICE;
    // a private voice room: everyone denied, one person let in by name
    const room = channel([
      { roleId: ROLE_EVERYONE, allow: 0, deny: CONNECT },
      { roleId: 'u-test', member: true, allow: CONNECT, deny: 0 },
    ]);
    expect(channelPermsFor(access(base, [ROLE_EVERYONE]), room) & CONNECT).toBe(CONNECT);
    expect(channelPermsFor(access(base, [ROLE_EVERYONE], { userId: 'someone-else' }), room) & CONNECT).toBe(0);
    // a role lets the team in, but this one person is kept out
    const ch = channel([
      { roleId: ROLE_TEAM, allow: CONNECT, deny: 0 },
      { roleId: 'u-test', member: true, allow: 0, deny: CONNECT },
    ]);
    expect(channelPermsFor(access(base, [ROLE_EVERYONE, ROLE_TEAM]), ch) & CONNECT).toBe(0);
    // a member entry never counts as a role, even if ids looked alike
    expect(channelPermsFor(access(base, [ROLE_EVERYONE, 'u-test'], { userId: 'x' }), ch) & CONNECT).toBe(CONNECT);
  });

  it('applies the Everyone override', () => {
    const ch = channel([{ roleId: ROLE_EVERYONE, allow: 0, deny: SEND }]);
    const p = channelPermsFor(access(base, [ROLE_EVERYONE]), ch);
    expect(p & SEND).toBe(0);
    expect(p & VIEW).toBe(VIEW);
  });

  it('lets a role override win over the Everyone override (private channel)', () => {
    const ch = channel([
      { roleId: ROLE_EVERYONE, allow: 0, deny: VIEW },
      { roleId: ROLE_TEAM, allow: VIEW, deny: 0 },
    ]);
    expect(canViewChannel(access(base, [ROLE_EVERYONE]), ch)).toBe(false);
    expect(canViewChannel(access(base, [ROLE_EVERYONE, ROLE_TEAM]), ch)).toBe(true);
  });

  it('lets allow beat deny between two roles the person holds', () => {
    const ch = channel([
      { roleId: ROLE_MUTED, allow: 0, deny: SEND },
      { roleId: ROLE_TEAM, allow: SEND, deny: 0 },
    ]);
    expect(channelPermsFor(access(base, [ROLE_EVERYONE, ROLE_MUTED, ROLE_TEAM]), ch) & SEND).toBe(SEND);
    expect(channelPermsFor(access(base, [ROLE_EVERYONE, ROLE_MUTED]), ch) & SEND).toBe(0);
  });

  it('ignores overrides for roles the person does not hold', () => {
    const ch = channel([{ roleId: ROLE_TEAM, allow: 0, deny: VIEW }]);
    expect(canViewChannel(access(base, [ROLE_EVERYONE]), ch)).toBe(true);
  });

  it('can grant something the roles lack', () => {
    const ch = channel([{ roleId: ROLE_EVERYONE, allow: Permissions.MANAGE_MESSAGES, deny: 0 }]);
    expect(channelPermsFor(access(base, [ROLE_EVERYONE]), ch) & Permissions.MANAGE_MESSAGES).toBe(
      Permissions.MANAGE_MESSAGES
    );
  });

  it('removes everything once View Channel is gone', () => {
    const ch = channel([{ roleId: ROLE_EVERYONE, allow: Permissions.MANAGE_MESSAGES, deny: VIEW }]);
    expect(channelPermsFor(access(base, [ROLE_EVERYONE]), ch)).toBe(0);
  });

  it('lets the owner and Administrator skip overrides', () => {
    const ch = channel([{ roleId: ROLE_EVERYONE, allow: 0, deny: VIEW | SEND }]);
    expect(channelPermsFor(access(0, [], { isOwner: true }), ch)).toBe(ALL_PERMISSIONS);
    expect(channelPermsFor(access(ADMIN_PERMISSIONS, [ROLE_ADMIN, ROLE_EVERYONE]), ch)).toBe(ALL_PERMISSIONS);
  });

  it('gives a non-member nothing', () => {
    expect(channelPermsFor(access(base, [], { isMember: false }), channel([]))).toBe(0);
  });
});

describe('rankOf / outranks', () => {
  const server = makeServer();
  const as = (userId: string, rank: number) => access(0, [], { rank, isOwner: userId === OWNER });

  it('orders owner > admin > moderator > member, and non-members at 0', () => {
    expect(rankOf(server, OWNER)).toBe(Infinity);
    expect(rankOf(server, ADMIN)).toBe(3);
    expect(rankOf(server, MOD)).toBe(2);
    expect(rankOf(server, MEMBER)).toBe(1);
    expect(rankOf(server, OUTSIDER)).toBe(0);
  });

  it('only reaches people ranked strictly below you', () => {
    expect(outranks(as(MOD, 2), server, MEMBER)).toBe(true);
    expect(outranks(as(MOD, 2), server, ADMIN)).toBe(false);
    expect(outranks(as(ADMIN, 3), server, ADMIN)).toBe(false); // same rank, incl. yourself
    expect(outranks(as(OWNER, Infinity), server, ADMIN)).toBe(true);
    expect(outranks(as(ADMIN, 3), server, OWNER)).toBe(false);
  });
});
