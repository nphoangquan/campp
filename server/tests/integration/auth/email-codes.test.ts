/**
 * @file email-codes.test.ts
 * @description Integration test: mã gửi qua email nằm trong MongoDB (không lưu mã thật), dùng một lần,
 * hết hạn đúng lúc dù MongoDB chưa kịp xóa, và đăng ký đang chờ giữ nguyên khi xin mã mới.
 * Cần MongoDB chạy ở MONGODB_URI.
 */

const sent: Record<string, string> = {};
jest.mock('../../../src/utils/email', () => ({
  sendOtpEmail: jest.fn(async (to: string, code: string) => void (sent[to] = code)),
}));

import request from 'supertest';
import bcrypt from 'bcrypt';
import app from '../../../src/app';
import { EmailCode } from '../../../src/models/EmailCode';
import { User } from '../../../src/models/User';
import { connectTestDb, disconnectTestDb } from '../../helpers/world';

let n = 0;
const post = (path: string, body: object, token?: string) => {
  const r = request(app).post(`/api/auth${path}`).set('X-Forwarded-For', `203.0.113.${++n}`);
  return (token ? r.set('Authorization', `Bearer ${token}`) : r).send(body);
};
const signUp = (name: string) => ({
  username: name,
  email: `${name}@test.local`,
  password: 'pass-1234',
  displayName: name,
  acceptTerms: true,
});
const addUser = async (name: string) => {
  const email = `${name}@test.local`;
  await User.create({ username: name, email, displayName: name, passwordHash: await bcrypt.hash('pass-1234', 4) });
  return email;
};
const expire = (_id: string) => EmailCode.updateOne({ _id }, { expiresAt: new Date(Date.now() - 1000) });

beforeAll(async () => {
  app.set('trust proxy', 1);
  await connectTestDb();
});
afterEach(() => jest.restoreAllMocks());
afterAll(disconnectTestDb);

it('signs up with the newest code only, then forgets it', async () => {
  const body = signUp('c_new');
  const { email } = body;
  expect((await post('/register', body)).status).toBe(200);
  const first = sent[email];
  const saved = await EmailCode.findById(`reg:${email}`).lean();
  expect(JSON.stringify(saved)).not.toContain(first);
  expect(JSON.stringify(saved)).not.toContain(body.password);

  const later = Date.now() + 61_000;
  jest.spyOn(Date, 'now').mockReturnValue(later);
  expect((await post('/register/resend-otp', { email })).status).toBe(200);
  jest.restoreAllMocks();
  if (sent[email] !== first) expect((await post('/register/verify', { email, code: first })).status).toBe(400);

  const done = await post('/register/verify', { email, code: sent[email] });
  expect(done.status).toBe(201);
  expect(done.body.user.username).toBe('c_new');
  expect((await User.findOne({ email }))?.termsAcceptedAt).toBeInstanceOf(Date);
  expect(await EmailCode.exists({ _id: `reg:${email}` })).toBeNull();
  expect((await post('/login', { email, password: body.password })).status).toBe(200);
});

it('refuses a code past its time, even before MongoDB has removed it', async () => {
  const body = signUp('c_late');
  await post('/register', body);
  await expire(`reg:${body.email}`);
  expect((await post('/register/verify', { email: body.email, code: sent[body.email] })).status).toBe(400);

  const email = await addUser('c_late2');
  await post('/forgot-password', { email });
  await expire(email);
  expect((await post('/verify-otp', { email, code: sent[email] })).status).toBe(400);
});

it('needs the code entered before a new password, and allows one guess after that', async () => {
  const email = await addUser('c_reset');
  await post('/forgot-password', { email });
  const code = sent[email];
  const reset = (c: string) => post('/reset-password', { email, code: c, newPassword: 'new-pass-1' });
  expect((await reset(code)).status).toBe(400); // not entered at the code step yet

  jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 61_000);
  await post('/forgot-password', { email });
  jest.restoreAllMocks();
  expect((await post('/verify-otp', { email, code: sent[email] })).status).toBe(200);
  const both = await Promise.all([reset(sent[email]), reset(sent[email])]);
  expect(both.map((r) => r.status).sort()).toEqual([200, 400]);
});

it('deletes the account with its code', async () => {
  const email = await addUser('c_gone');
  const token = (await post('/login', { email, password: 'pass-1234' })).body.accessToken;
  expect((await post('/delete-account/request', {}, token)).status).toBe(200);
  const code = sent[email];
  const wrong = code === '111111' ? '222222' : '111111';
  expect((await post('/delete-account/confirm', { code: wrong }, token)).status).toBe(400);
  expect((await post('/delete-account/confirm', { code }, token)).status).toBe(200);
  expect(await User.exists({ email })).toBeNull();
});
