/**
 * @file two-factor.test.ts
 * @description Integration test cho đăng nhập 2 bước (TOTP + mã dự phòng):
 * bật / tắt, đăng nhập cần mã, mã không dùng lại được, vé đăng nhập không thay được access token.
 * Cần MongoDB chạy ở MONGODB_URI.
 */

import request from 'supertest';
import bcrypt from 'bcrypt';
import { authenticator } from 'otplib';
import app from '../../../src/app';
import { User } from '../../../src/models/User';
import { connectTestDb, disconnectTestDb } from '../../helpers/world';

const EMAIL = 'tfa@test.local';
const PASSWORD = 'pass-1234';
let token = '';
let secret = '';
let backupCodes: string[] = [];
const authed = () => ({ Authorization: `Bearer ${token}` });
// The current code from the app
const nextCode = () => authenticator.generate(secret).toString();
// A code from a later 30 s step (the server accepts one step of drift), without touching the
// library's shared options, which the server uses too
const codeAt = (offsetSteps: number) =>
  authenticator.clone({ epoch: Date.now() + offsetSteps * 30_000 }).generate(secret);

beforeAll(async () => {
  await connectTestDb();
  await User.create({
    username: 't_tfa',
    email: EMAIL,
    displayName: 'TFA',
    passwordHash: await bcrypt.hash(PASSWORD, 4),
    emailVerified: true,
  });
  const res = await request(app).post('/api/auth/login').send({ email: EMAIL, password: PASSWORD });
  token = res.body.accessToken;
});

afterAll(disconnectTestDb);

describe('turning it on', () => {
  it('needs a correct code from the app before it is on', async () => {
    const setup = await request(app).post('/api/auth/2fa/setup').set(authed());
    expect(setup.status).toBe(200);
    expect(setup.body.qr).toMatch(/^data:image\/png;base64,/);
    secret = setup.body.secret;

    expect((await request(app).post('/api/auth/2fa/enable').set(authed()).send({ code: '000000' })).status).toBe(400);
    expect((await request(app).get('/api/auth/2fa').set(authed())).body.enabled).toBe(false);

    const on = await request(app).post('/api/auth/2fa/enable').set(authed()).send({ code: nextCode() });
    expect(on.status).toBe(200);
    expect(on.body.backupCodes).toHaveLength(10);
    backupCodes = on.body.backupCodes;
  });

  it('never sends the secret or backup codes back with the user', async () => {
    const me = await request(app).get('/api/auth/me').set(authed());
    expect(me.body.user.twoFactorEnabled).toBe(true);
    expect(me.body.user.twoFactorSecret).toBeUndefined();
    expect(me.body.user.twoFactorBackupCodes).toBeUndefined();
  });
});

describe('signing in', () => {
  it('asks for a code instead of handing out tokens', async () => {
    const res = await request(app).post('/api/auth/login').send({ email: EMAIL, password: PASSWORD });
    expect(res.body.twoFactorRequired).toBe(true);
    expect(res.body.accessToken).toBeUndefined();
    expect(res.headers['set-cookie']).toBeUndefined();
    // the ticket is not an access token
    expect((await request(app).get('/api/auth/me').set('Authorization', `Bearer ${res.body.ticket}`)).status).toBe(401);
  });

  it('signs in with the next app code, and that code cannot be used twice', async () => {
    const { ticket } = (await request(app).post('/api/auth/login').send({ email: EMAIL, password: PASSWORD })).body;
    const code = codeAt(1);
    const ok = await request(app).post('/api/auth/2fa/login').send({ ticket, code });
    expect(ok.status).toBe(200);
    expect(ok.body.accessToken).toBeTruthy();
    expect(ok.headers['set-cookie']?.[0]).toMatch(/refreshToken=/);
    const again = await request(app).post('/api/auth/2fa/login').send({ ticket, code });
    expect(again.status).toBe(400);
  });

  it('takes a backup code once', async () => {
    const { ticket } = (await request(app).post('/api/auth/login').send({ email: EMAIL, password: PASSWORD })).body;
    expect((await request(app).post('/api/auth/2fa/login').send({ ticket, code: backupCodes[0] })).status).toBe(200);
    expect((await request(app).post('/api/auth/2fa/login').send({ ticket, code: backupCodes[0] })).status).toBe(400);
    expect((await request(app).get('/api/auth/2fa').set(authed())).body.backupCodesLeft).toBe(9);
  });

  it('refuses a made-up ticket', async () => {
    expect((await request(app).post('/api/auth/2fa/login').send({ ticket: 'nope', code: '123456' })).status).toBe(401);
  });
});

describe('the same code sent twice at once', () => {
  const bothAtOnce = async (code: string) => {
    const { ticket } = (await request(app).post('/api/auth/login').send({ email: EMAIL, password: PASSWORD })).body;
    const send = () => request(app).post('/api/auth/2fa/login').send({ ticket, code });
    return (await Promise.all([send(), send()])).map((r) => r.status).sort();
  };

  it('signs in once, with an app code or a backup code', async () => {
    await User.updateOne({ email: EMAIL }, { $unset: { twoFactorLastStep: 1 } });
    expect(await bothAtOnce(nextCode())).toEqual([200, 400]);
    expect(await bothAtOnce(backupCodes[2])).toEqual([200, 400]);
  });
});

describe('turning it off', () => {
  it('needs a code, then sign-in goes back to password only', async () => {
    expect((await request(app).post('/api/auth/2fa/disable').set(authed()).send({ code: '111111' })).status).toBe(400);
    expect((await request(app).post('/api/auth/2fa/disable').set(authed()).send({ code: backupCodes[1] })).status).toBe(
      200
    );
    const res = await request(app).post('/api/auth/login').send({ email: EMAIL, password: PASSWORD });
    expect(res.body.accessToken).toBeTruthy();
  });
});
