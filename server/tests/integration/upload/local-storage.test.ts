/**
 * @file local-storage.test.ts
 * @description Integration test cho upload (driver "local"): luồng mới intent → PUT → complete
 * (kiểm tra loại file thật bằng magic bytes, giới hạn dung lượng, xử lý ảnh bằng sharp: xoá
 * EXIF/GPS, xoay đúng chiều, tạo các kích thước), endpoint cũ /api/upload, phục vụ file ở
 * /api/uploads với header an toàn, và dọn các upload bỏ dở. Cần MongoDB ở MONGODB_URI.
 */

import request from 'supertest';
import sharp from 'sharp';
import app from '../../../src/app';
import { signAccessToken } from '../../../src/utils/jwt';
import { Upload } from '../../../src/models/Upload';
import { storage } from '../../../src/services/storage';
import { cleanupPendingUploads } from '../../../src/services/media';
import { sniff } from '../../../src/utils/sniff';
import { connectTestDb, disconnectTestDb } from '../../helpers/world';

const ME = '0123456789abcdef01234567';
const OTHER = '0123456789abcdef01234568';
const auth = (id = ME) => ({ Authorization: `Bearer ${signAccessToken({ userId: id, email: `${id}@test.local` })}` });

// 1x1 transparent PNG
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64'
);

/** A 400x200 photo that says "turn me 90°" and carries camera + GPS data, like a phone photo */
const phonePhoto = () =>
  sharp({ create: { width: 400, height: 200, channels: 3, background: { r: 200, g: 40, b: 40 } } })
    .jpeg()
    .withMetadata({ orientation: 6 })
    .withExif({
      IFD0: { Make: 'PhoneCo', Model: 'Phone 9', Copyright: 'secret-owner' },
      IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '21/1 1/1 30/1', GPSLongitudeRef: 'E', GPSLongitude: '105/1 50/1 0/1' },
    })
    .toBuffer();

/** intent → PUT → complete, the way the browser does it */
async function uploadVia(kind: string, body: Buffer, type: string, name = 'file', who = ME) {
  const intent = await request(app)
    .post('/api/media/intent')
    .set(auth(who))
    .send({ kind, name, size: body.length, type });
  if (intent.status !== 201) return { step: 'intent', res: intent };
  const put = await request(app).put(intent.body.upload.url).set(intent.body.upload.headers).send(body);
  if (put.status !== 200) return { step: 'put', res: put, id: intent.body.id };
  const done = await request(app).post(`/api/media/${intent.body.id}/complete`).set(auth(who)).send({});
  return { step: 'complete', res: done, id: intent.body.id as string };
}

beforeAll(connectTestDb);
afterAll(disconnectTestDb);

describe('direct uploads (intent → PUT → complete)', () => {
  it('turns an avatar into square sizes, with EXIF and GPS removed', async () => {
    const photo = await phonePhoto();
    expect((await sharp(photo).metadata()).exif).toBeDefined();

    const { step, res } = await uploadVia('avatar', photo, 'image/jpeg', 'me.jpg');
    expect(step).toBe('complete');
    expect(res.status).toBe(200);
    const u = res.body.upload;
    expect(u).toMatchObject({ kind: 'avatar', mime: 'image/webp', fileKind: 'image', width: 512, height: 512 });
    expect(Object.keys(u.variants).sort()).toEqual(['128', '256', '512']);
    expect(u.url).toBe(u.variants['512']);

    for (const [size, url] of Object.entries(u.variants as Record<string, string>)) {
      const got = await request(app).get(url).buffer(true);
      expect(got.status).toBe(200);
      expect(got.headers['content-type']).toBe('image/webp');
      const meta = await sharp(got.body).metadata();
      expect(meta.width).toBe(Number(size));
      expect(meta.exif).toBeUndefined();
    }
    // the raw upload (with the GPS position in it) is gone
    const rec = await Upload.findById(u.id).lean();
    expect(await storage.size(rec!.rawKey)).toBeNull();
  });

  it('keeps an attachment photo whole, turned the right way, without EXIF, plus a preview', async () => {
    const { res } = await uploadVia('attachment', await phonePhoto(), 'image/jpeg', 'trip.jpg');
    expect(res.status).toBe(200);
    const u = res.body.upload;
    // orientation 6 = shot sideways: 400x200 becomes 200x400
    expect(u).toMatchObject({ mime: 'image/jpeg', width: 200, height: 400, name: 'trip.jpg' });
    const full = await request(app).get(u.url).buffer(true);
    const meta = await sharp(full.body).metadata();
    expect([meta.width, meta.height]).toEqual([200, 400]);
    expect(meta.exif).toBeUndefined();
    expect(full.body.includes(Buffer.from('secret-owner'))).toBe(false);
    expect(u.variants.thumb).toMatch(/\.webp$/);
  });

  it('banners are cropped to their shape', async () => {
    const { res } = await uploadVia('server_banner', await phonePhoto(), 'image/jpeg');
    expect(res.status).toBe(200);
    expect(res.body.upload).toMatchObject({ width: 1920, height: 1080 });
    expect(Object.keys(res.body.upload.variants).sort()).toEqual(['1920', '960']);
  });

  it('refuses a file that only pretends to be a picture, and deletes it', async () => {
    const fake = Buffer.from('<svg onload="alert(1)"></svg>');
    const { step, res, id } = await uploadVia('avatar', fake, 'image/png');
    expect(step).toBe('complete');
    expect(res.status).toBe(415);
    expect(await Upload.findById(id)).toBeNull();
  });

  it('checks the kind, size and type before handing out a link', async () => {
    const intent = (body: object) => request(app).post('/api/media/intent').set(auth()).send(body);
    expect((await intent({ kind: 'nope', name: 'a', size: 10, type: 'image/png' })).status).toBe(400);
    expect((await intent({ kind: 'avatar', name: 'a.pdf', size: 10, type: 'application/pdf' })).status).toBe(415);
    const big = await intent({ kind: 'avatar', name: 'a.png', size: 9 * 1024 * 1024, type: 'image/png' });
    expect(big.status).toBe(413);
    expect(big.body.error).toContain('8 MB');
    expect(
      (await intent({ kind: 'attachment', name: 'v.mp4', size: 90 * 1024 * 1024, type: 'video/mp4' })).status
    ).toBe(201);
    expect((await request(app).post('/api/media/intent').send({ kind: 'avatar', name: 'a', size: 1 })).status).toBe(
      401
    );
  });

  it('only takes the bytes it signed for', async () => {
    const intent = await request(app)
      .post('/api/media/intent')
      .set(auth())
      .send({ kind: 'attachment', name: 'a.png', size: PNG.length, type: 'image/png' });
    const { url, headers } = intent.body.upload;
    // a forged token
    expect(
      (
        await request(app)
          .put(url.replace(/t=[^&]+/, 't=forged'))
          .set(headers)
          .send(PNG)
      ).status
    ).toBe(403);
    // more than announced
    expect(
      (
        await request(app)
          .put(url)
          .set(headers)
          .send(Buffer.concat([PNG, PNG]))
      ).status
    ).toBe(413);
    // someone else can't finish it
    expect((await request(app).post(`/api/media/${intent.body.id}/complete`).set(auth(OTHER))).status).toBe(404);
    // not sent yet
    expect((await request(app).post(`/api/media/${intent.body.id}/complete`).set(auth())).status).toBe(400);
  });

  it('serves video as sent, without copying it', async () => {
    const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(64, 1)]);
    const { res } = await uploadVia('attachment', mp4, 'video/mp4', 'clip.mp4');
    expect(res.status).toBe(200);
    expect(res.body.upload).toMatchObject({ fileKind: 'video', mime: 'video/mp4', size: mp4.length });
    const got = await request(app).get(res.body.upload.url).buffer(true);
    expect(got.headers['content-type']).toBe('video/mp4');
    expect(Buffer.compare(got.body, mp4)).toBe(0);
  });

  it('deletes uploads nobody finished', async () => {
    const intent = await request(app)
      .post('/api/media/intent')
      .set(auth())
      .send({ kind: 'attachment', name: 'a.png', size: PNG.length, type: 'image/png' });
    await request(app).put(intent.body.upload.url).set(intent.body.upload.headers).send(PNG);
    const rec = await Upload.findById(intent.body.id).lean();
    expect(await storage.size(rec!.rawKey)).toBe(PNG.length);

    // (straight to the collection: Mongoose won't let createdAt change)
    await Upload.collection.updateOne({ _id: rec!._id }, { $set: { createdAt: new Date(Date.now() - 2 * 3600_000) } });
    expect(await cleanupPendingUploads()).toBeGreaterThanOrEqual(1);
    expect(await Upload.findById(rec!._id)).toBeNull();
    expect(await storage.size(rec!.rawKey)).toBeNull();
  });
});

describe('the older /api/upload', () => {
  it('stores an image and serves it back inline, with a random name', async () => {
    const up = await request(app).post('/api/upload').set(auth()).attach('files', PNG, {
      filename: 'my photo.png',
      contentType: 'image/png',
    });
    expect(up.status).toBe(200);
    const [att] = up.body.attachments;
    expect(att).toMatchObject({ type: 'image', name: 'my photo.png' });
    expect(att.url).toMatch(/^\/api\/uploads\/attachments\/[0-9a-f]{32}\.png$/);

    const got = await request(app).get(att.url).buffer(true);
    expect(got.status).toBe(200);
    expect(got.headers['content-type']).toBe('image/png');
    expect(got.headers['content-security-policy']).toContain('sandbox');
    expect(got.headers['content-disposition']).toBeUndefined();
    expect(sniff(got.body)?.mime).toBe('image/png');
    expect(await Upload.countDocuments({ url: att.url, status: 'ready' })).toBe(1);
  });

  it('decides the type from the bytes, not from what the browser claims', async () => {
    // HTML sent as a "PNG" is refused
    const fake = await request(app)
      .post('/api/upload')
      .set(auth())
      .attach('files', Buffer.from('<script>alert(1)</script>'), { filename: 'x.png', contentType: 'image/png' });
    expect(fake.status).toBe(415);
    // the same text sent as text is fine, and downloads rather than opens
    const up = await request(app)
      .post('/api/upload')
      .set(auth())
      .attach('files', Buffer.from('<script>alert(1)</script>'), { filename: 'x.txt', contentType: 'text/plain' });
    expect(up.status).toBe(200);
    expect(up.body.attachments[0]).toMatchObject({ type: 'file' });
    expect(up.body.attachments[0].url).toMatch(/\.txt$/);
    const got = await request(app).get(up.body.attachments[0].url);
    expect(got.headers['content-disposition']).toMatch(/^attachment/);
    expect(got.headers['x-content-type-options']).toBe('nosniff');

    const bin = await request(app)
      .post('/api/upload')
      .set(auth())
      .attach('files', Buffer.from([0x4d, 0x5a, 0x90, 0, 3, 0, 0, 0]), {
        filename: 'setup.exe',
        contentType: 'application/pdf',
      });
    expect(bin.status).toBe(415);
    const svg = await request(app)
      .post('/api/upload')
      .set(auth())
      .attach('files', Buffer.from('<svg/>'), { filename: 'a.svg', contentType: 'image/svg+xml' });
    expect(svg.status).toBe(415);
  });

  it('answers 404 for missing files and refuses to leave the folder', async () => {
    expect((await request(app).get('/api/uploads/files/nope.png')).status).toBe(404);
    const out = await request(app).get('/api/uploads/..%2f..%2fpackage.json');
    expect([400, 403, 404]).toContain(out.status);
  });
});
