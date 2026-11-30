/**
 * @file local-storage.test.ts
 * @description Integration test cho upload khi không có Cloudinary: file lưu trên server,
 * phục vụ lại ở /api/uploads với header an toàn. Không cần MongoDB.
 */

import request from 'supertest';
import app from '../../../src/app';
import { signAccessToken } from '../../../src/utils/jwt';

const token = signAccessToken({ userId: '0123456789abcdef01234567', email: 'upload@test.local' });
const auth = { Authorization: `Bearer ${token}` };
// 1x1 transparent PNG
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64'
);

describe('uploads without Cloudinary', () => {
  it('stores an image and serves it back inline, with a random name', async () => {
    const up = await request(app).post('/api/upload').set(auth).attach('files', PNG, {
      filename: 'my photo.png',
      contentType: 'image/png',
    });
    expect(up.status).toBe(200);
    const [att] = up.body.attachments;
    expect(att).toMatchObject({ type: 'image', name: 'my photo.png', size: PNG.length });
    expect(att.url).toMatch(/^\/api\/uploads\/files\/[0-9a-f]{32}\.png$/);

    const got = await request(app).get(att.url);
    expect(got.status).toBe(200);
    expect(got.headers['content-type']).toBe('image/png');
    expect(got.headers['content-security-policy']).toContain('sandbox');
    expect(got.headers['content-disposition']).toBeUndefined();
    expect(Buffer.compare(got.body, PNG)).toBe(0);
  });

  it('serves other files as downloads', async () => {
    const up = await request(app)
      .post('/api/upload')
      .set(auth)
      .attach('files', Buffer.from('<script>alert(1)</script>'), { filename: 'x.txt', contentType: 'text/plain' });
    const got = await request(app).get(up.body.attachments[0].url);
    expect(got.status).toBe(200);
    expect(got.headers['content-disposition']).toBe('attachment');
    expect(got.headers['x-content-type-options']).toBe('nosniff');
  });

  it('answers 404 for missing files and refuses to leave the folder', async () => {
    expect((await request(app).get('/api/uploads/files/nope.png')).status).toBe(404);
    const out = await request(app).get('/api/uploads/..%2f..%2fpackage.json');
    expect([400, 403, 404]).toContain(out.status);
  });
});
