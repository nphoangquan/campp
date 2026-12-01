/**
 * @file request-errors.test.ts
 * @description Integration test cho lỗi phía người dùng: upload sai loại / quá nhiều file, JSON hỏng.
 *
 * Trước đây các lỗi này rơi vào errorHandler chung và trả 500 "Internal server error".
 * Giờ phải trả đúng mã (415 / 400) kèm thông báo đọc được. Cần MongoDB (upload được ghi lại).
 */

import { connectTestDb, disconnectTestDb } from '../../helpers/world';
import request from 'supertest';
import app from '../../../src/app';
import { signAccessToken } from '../../../src/utils/jwt';

const token = signAccessToken({ userId: '0123456789abcdef01234567', email: 'upload@test.local' });
const auth = { Authorization: `Bearer ${token}` };

beforeAll(connectTestDb);
afterAll(disconnectTestDb);

describe('upload errors', () => {
  it('refuses SVG files with 415', async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    const res = await request(app)
      .post('/api/upload')
      .set(auth)
      .attach('files', svg, { filename: 'x.svg', contentType: 'image/svg+xml' });
    expect(res.status).toBe(415);
    expect(res.body.error).toMatch(/isn't supported/);
  });

  it('refuses executables with 415', async () => {
    const res = await request(app)
      .post('/api/upload')
      .set(auth)
      .attach('files', Buffer.from('MZ'), { filename: 'x.exe', contentType: 'application/x-msdownload' });
    expect(res.status).toBe(415);
  });

  it('refuses more than 5 files with 400', async () => {
    let req = request(app).post('/api/upload').set(auth);
    for (let i = 0; i < 6; i++)
      req = req.attach('files', Buffer.from('hi'), { filename: `f${i}.txt`, contentType: 'text/plain' });
    const res = await req;
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/up to 5/);
  });
});

describe('malformed JSON', () => {
  it('answers 400 instead of 500', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"email": "a@b.c", ');
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/not valid JSON/);
  });
});
