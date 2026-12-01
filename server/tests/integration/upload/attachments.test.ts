/**
 * @file attachments.test.ts
 * @description Integration test cho file đính kèm (bước 3): tin nhắn mang ảnh xem trước + kích thước,
 * dọn file: chưa gửi sau 1 ngày, tin nhắn đã xoá sau 7 ngày, không bao giờ đụng file đang dùng. Cần MongoDB ở MONGODB_URI.
 */

import mongoose from 'mongoose';
import request from 'supertest';
import sharp from 'sharp';
import app from '../../../src/app';
import { Upload } from '../../../src/models/Upload';
import { storage } from '../../../src/services/storage';
import { cleanupUnusedUploads } from '../../../src/services/media';
import { as, buildWorld, connectTestDb, disconnectTestDb, type World } from '../../helpers/world';

let w: World;

async function attach(token: string, width = 1600, height = 1200) {
  const body = await sharp({ create: { width, height, channels: 3, background: { r: 90, g: 160, b: 80 } } })
    .png()
    .toBuffer();
  const auth = { Authorization: `Bearer ${token}` };
  const intent = await request(app)
    .post('/api/media/intent')
    .set(auth)
    .send({ kind: 'attachment', name: 'pic.png', size: body.length, type: 'image/png' });
  await request(app).put(intent.body.upload.url).set(intent.body.upload.headers).send(body);
  const done = await request(app).post(`/api/media/${intent.body.id}/complete`).set(auth);
  expect(done.status).toBe(200);
  return done.body.upload as {
    id: string;
    url: string;
    size: number;
    width: number;
    height: number;
    variants: Record<string, string>;
  };
}
const backdate = (id: string) =>
  Upload.collection.updateOne(
    { _id: new mongoose.Types.ObjectId(id) },
    { $set: { createdAt: new Date(Date.now() - 2 * 86400_000) } }
  );

beforeAll(async () => {
  await connectTestDb();
  w = await buildWorld();
});
afterAll(disconnectTestDb);

describe('attachments', () => {
  it('a picture message keeps its preview and size', async () => {
    const up = await attach(w.tokens.member);
    expect(up.variants.thumb).toBeDefined();
    const thumbMeta = await sharp((await request(app).get(up.variants.thumb).buffer(true)).body).metadata();
    expect(thumbMeta.width).toBe(960);

    const res = await as(w, 'member').post(`/api/channels/${w.general}/messages`, {
      content: 'look',
      attachments: [
        {
          url: up.url,
          type: 'image',
          name: 'pic.png',
          size: up.size,
          thumb: up.variants.thumb,
          width: up.width,
          height: up.height,
        },
      ],
    });
    expect(res.status).toBe(201);
    expect(res.body.message.attachments[0]).toMatchObject({ thumb: up.variants.thumb, width: 1600, height: 1200 });

    const bad = await as(w, 'member').post(`/api/channels/${w.general}/messages`, {
      content: 'x',
      attachments: [{ url: up.url, type: 'image', name: 'p', size: 1, thumb: 'https://evil.example/t.png' }],
    });
    expect(bad.status).toBe(400);
  });

  it('only removes files nobody can need: never sent, or their message deleted a week ago', async () => {
    const sent = await attach(w.tokens.member, 300, 200);
    const unsent = await attach(w.tokens.member, 300, 200);
    const msg = await as(w, 'member').post(`/api/channels/${w.general}/messages`, {
      content: 'kept',
      attachments: [{ url: sent.url, type: 'image', name: 'a.png', size: sent.size }],
    });
    await backdate(sent.id);
    await backdate(unsent.id);
    const unsentKey = (await Upload.findById(unsent.id).lean())!.key!;

    await cleanupUnusedUploads();
    expect(await Upload.findById(unsent.id)).toBeNull();
    expect(await storage.size(unsentKey)).toBeNull();
    // in use: kept, and marked so it is never looked at again
    expect((await Upload.findById(sent.id).lean())!.usedAt).toBeDefined();
    expect((await request(app).get(sent.url)).status).toBe(200);

    // the message is deleted: the file stays for 7 days…
    expect((await as(w, 'member').delete(`/api/channels/messages/${msg.body.message._id}`)).status).toBe(200);
    await cleanupUnusedUploads();
    expect(await Upload.findById(sent.id)).not.toBeNull();
    // …then goes
    await Upload.collection.updateOne(
      { _id: new mongoose.Types.ObjectId(sent.id) },
      { $set: { releasedAt: new Date(Date.now() - 8 * 86400_000) } }
    );
    await cleanupUnusedUploads();
    expect(await Upload.findById(sent.id)).toBeNull();
  });

  it('keeps a deleted message’s file that someone posted again', async () => {
    const up = await attach(w.tokens.member, 300, 200);
    const att = [{ url: up.url, type: 'image', name: 'a.png', size: up.size }];
    const first = await as(w, 'member').post(`/api/channels/${w.general}/messages`, { content: '1', attachments: att });
    await as(w, 'admin').post(`/api/channels/${w.general}/messages`, { content: '2', attachments: att });
    await as(w, 'member').delete(`/api/channels/messages/${first.body.message._id}`);
    await Upload.collection.updateOne(
      { _id: new mongoose.Types.ObjectId(up.id) },
      { $set: { releasedAt: new Date(Date.now() - 8 * 86400_000) } }
    );
    await cleanupUnusedUploads();
    const rec = await Upload.findById(up.id).lean();
    expect(rec).not.toBeNull();
    expect(rec!.releasedAt).toBeUndefined();
  });

  it('keeps pictures used on profiles', async () => {
    const auth = { Authorization: `Bearer ${w.tokens.admin}` };
    const body = await sharp({ create: { width: 300, height: 300, channels: 3, background: '#888' } })
      .png()
      .toBuffer();
    const intent = await request(app)
      .post('/api/media/intent')
      .set(auth)
      .send({ kind: 'avatar', name: 'a.png', size: body.length, type: 'image/png' });
    await request(app).put(intent.body.upload.url).set(intent.body.upload.headers).send(body);
    const up = (await request(app).post(`/api/media/${intent.body.id}/complete`).set(auth)).body.upload;
    expect((await as(w, 'admin').put('/api/users/me', { avatar: up.variants['256'] })).status).toBe(200);
    await backdate(up.id);
    await cleanupUnusedUploads();
    expect(await Upload.findById(up.id)).not.toBeNull();
  });

  it('deleting a server lets its files go (7 days later)', async () => {
    const own = await as(w, 'member').post('/api/servers', { name: 'Gone soon' });
    const sid = own.body.server._id;
    const general = own.body.server.channels?.[0]?._id ?? own.body.server.channels?.[0];
    const up = await attach(w.tokens.member, 300, 200);
    const sent = await as(w, 'member').post(`/api/channels/${general}/messages`, {
      content: 'pic',
      attachments: [{ url: up.url, type: 'image', name: 'a.png', size: up.size }],
    });
    expect(sent.status).toBe(201);
    expect((await as(w, 'member').delete(`/api/servers/${sid}`)).status).toBe(200);
    const rec = await Upload.findById(up.id).lean();
    expect(rec!.releasedAt).toBeDefined();
  });
});
