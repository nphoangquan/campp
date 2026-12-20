/**
 * @file session.test.ts
 * @description Integration test: đăng nhập không lộ hash mật khẩu, lỗi DB không đăng xuất người
 * dùng, tên người dùng không phân biệt hoa thường, và trạng thái ẩn không bị lộ qua bạn bè.
 */

import bcrypt from 'bcrypt';
import request from 'supertest';
import app from '../../../src/app';
import { User, usernameTaken } from '../../../src/models/User';
import { Session } from '../../../src/models/Session';
import { as, buildWorld, connectTestDb, disconnectTestDb, type World } from '../../helpers/world';

let w: World;
beforeAll(async () => {
  await connectTestDb();
  w = await buildWorld();
  await User.updateOne({ _id: w.ids.member }, { passwordHash: await bcrypt.hash('a-test-password', 4) });
});
afterAll(disconnectTestDb);
afterEach(() => jest.restoreAllMocks());

const signIn = () =>
  request(app).post('/api/auth/login').send({ email: 'member@test.local', password: 'a-test-password' });

describe('signing in', () => {
  it('never sends the password hash', async () => {
    const res = await signIn();
    expect(res.status).toBe(200);
    expect(res.body.user.username).toBe('t_member');
    expect(JSON.stringify(res.body)).not.toContain('passwordHash');
    expect(JSON.stringify((await as(w, 'member').get('/api/auth/me')).body)).not.toContain('passwordHash');
  });

  it('keeps the session when the database fails during a refresh', async () => {
    const cookie = (await signIn()).headers['set-cookie'];
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const broken = jest.spyOn(User, 'findById').mockRejectedValueOnce(new Error('db down') as never);
    const res = await request(app).post('/api/auth/refresh-token').set('Cookie', cookie);
    expect(res.status).toBe(503);
    expect(res.headers['set-cookie']).toBeUndefined();
    broken.mockRestore();
    expect((await request(app).post('/api/auth/refresh-token').set('Cookie', cookie)).status).toBe(200);
    expect((await request(app).post('/api/auth/refresh-token').set('Cookie', 'refreshToken=nope')).status).toBe(401);
  });

  it('logging out ends that session', async () => {
    const res = await signIn();
    const before = await Session.countDocuments({ userId: w.ids.member });
    await request(app).post('/api/auth/logout').set('Authorization', `Bearer ${res.body.accessToken}`);
    expect(await Session.countDocuments({ userId: w.ids.member })).toBe(before - 1);
  });
});

it('treats a username as taken in any casing', async () => {
  expect(await usernameTaken('T_Member')).toBeTruthy();
  expect(await usernameTaken('T_Member', w.ids.member)).toBeNull();
  expect(await usernameTaken('someone_else')).toBeNull();
});

describe('friends', () => {
  it('shows an invisible friend whole, as offline', async () => {
    await User.updateOne({ _id: w.ids.member }, { friends: [w.ids.mod] });
    await User.updateOne({ _id: w.ids.mod }, { status: 'invisible' });
    const { body } = await as(w, 'member').get('/api/friends');
    expect(body.friends).toEqual([
      expect.objectContaining({ username: 't_mod', displayName: 'mod', status: 'offline' }),
    ]);
  });

  it('hides invisible in search too', async () => {
    const { body } = await as(w, 'member').get('/api/friends/search?q=t_mod');
    expect(body.users[0]).toMatchObject({ username: 't_mod', status: 'offline' });
  });

  it('sends a request to the username, not to someone who took it as a display name', async () => {
    await User.updateOne({ _id: w.ids.admin }, { displayName: 't_target2' });
    const res = await as(w, 'member').post('/api/friends/request-by-username', { username: 't_target2' });
    expect(res.body.user.username).toBe('t_target2');
  });
});
