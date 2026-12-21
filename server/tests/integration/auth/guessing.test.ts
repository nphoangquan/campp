/**
 * @file guessing.test.ts
 * @description Integration test: dò mật khẩu và mã bị chặn theo tài khoản dù đổi IP, xin mã mới không
 * xóa số lần sai, chủ tài khoản không bị khóa oan, và quên mật khẩu không lộ email nào có tài khoản.
 * Cần MongoDB chạy ở MONGODB_URI.
 */

const sent: Record<string, string> = {};
jest.mock('../../../src/utils/email', () => ({
  sendOtpEmail: jest.fn(async (to: string, code: string) => void (sent[to] = code)),
}));

import request from 'supertest';
import bcrypt from 'bcrypt';
import app from '../../../src/app';
import { User } from '../../../src/models/User';
import { connectTestDb, disconnectTestDb } from '../../helpers/world';

const PASSWORD = 'pass-1234';
let n = 0;
// each call from a new address, so only the per-account limit is at work
const post = (path: string, body: object, ip = `203.0.113.${++n}`) =>
  request(app).post(`/api/auth${path}`).set('X-Forwarded-For', ip).send(body);
const addUser = async (name: string) => {
  const email = `${name}@test.local`;
  await User.create({ username: name, email, displayName: name, passwordHash: await bcrypt.hash(PASSWORD, 4) });
  return email;
};
const wrong = (code: string) => (code === '111111' ? '222222' : '111111');

beforeAll(async () => {
  app.set('trust proxy', 1);
  await connectTestDb();
});
afterAll(disconnectTestDb);

it('stops password guessing from changing addresses, even all at once', async () => {
  const email = await addUser('g_login');
  const tries = await Promise.all(Array.from({ length: 14 }, () => post('/login', { email, password: 'nope' })));
  expect(tries.filter((r) => r.status === 401)).toHaveLength(10);
  expect(tries.filter((r) => r.status === 429)).toHaveLength(4);
  expect((await post('/login', { email: email.toUpperCase(), password: PASSWORD })).status).toBe(429);
});

it('answers the same for an email with no account', async () => {
  for (let i = 0; i < 10; i++)
    expect((await post('/login', { email: 'no@test.local', password: 'x' })).status).toBe(401);
  expect((await post('/login', { email: 'no@test.local', password: 'x' })).status).toBe(429);
});

it('lets the owner in from where they are already signed in, and after a reset', async () => {
  const email = await addUser('g_owner');
  const home = '198.51.100.7';
  expect((await post('/login', { email, password: PASSWORD }, home)).status).toBe(200);
  for (let i = 0; i < 10; i++) await post('/login', { email, password: 'nope' });
  expect((await post('/login', { email, password: PASSWORD })).status).toBe(429);
  expect((await post('/login', { email, password: PASSWORD }, home)).status).toBe(200);

  for (let i = 0; i < 10; i++) await post('/login', { email, password: 'nope' });
  await post('/forgot-password', { email });
  const code = sent[email];
  expect((await post('/verify-otp', { email, code })).status).toBe(200);
  expect((await post('/reset-password', { email, code, newPassword: 'new-pass-1' })).status).toBe(200);
  expect((await post('/login', { email, password: 'new-pass-1' })).status).toBe(200);
});

it('does not tell which emails have an account, and a new code does not bring tries back', async () => {
  const real = await addUser('g_reset');
  const answers = [];
  for (const email of [real, 'ghost@test.local']) {
    const a = [await post('/forgot-password', { email }), await post('/forgot-password', { email })];
    for (let i = 0; i < 6; i++) a.push(await post('/verify-otp', { email, code: wrong(sent[real]) }));
    a.push(await post('/forgot-password', { email }));
    answers.push(a.map((r) => [r.status, r.body]));
  }
  expect(answers[0]).toEqual(answers[1]);
  expect(answers[0].map(([status]) => status)).toEqual([200, 429, 400, 400, 400, 400, 400, 429, 429]);
  // out of tries: even the right code is refused
  expect((await post('/verify-otp', { email: real, code: sent[real] })).status).toBe(429);
});

it('limits sign-up codes the same way', async () => {
  const email = 'new@test.local';
  const body = { username: 'g_new', email, password: PASSWORD, displayName: 'New', acceptTerms: true };
  expect((await post('/register', body)).status).toBe(200);
  const code = sent[email];
  for (let i = 0; i < 5; i++) expect((await post('/register/verify', { email, code: wrong(code) })).status).toBe(400);
  expect((await post('/register/verify', { email, code })).status).toBe(429);
  expect((await post('/register/resend-otp', { email })).status).toBe(429);
});
