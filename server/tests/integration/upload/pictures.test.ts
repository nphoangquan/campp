/**
 * @file pictures.test.ts
 * @description Integration test cho ảnh hồ sơ / server: avatar, banner, icon server, banner server
 * chỉ nhận '' , ảnh đang dùng, hoặc ảnh do chính người đó upload đúng loại (không nhận URL ngoài).
 * Upload thật qua /api/media (sharp) rồi gắn vào hồ sơ. Cần MongoDB ở MONGODB_URI.
 */

import request from 'supertest';
import sharp from 'sharp';
import app from '../../../src/app';
import { as, buildWorld, connectTestDb, disconnectTestDb, type World } from '../../helpers/world';

let w: World;
const photo = () =>
  sharp({ create: { width: 600, height: 400, channels: 3, background: { r: 30, g: 120, b: 200 } } })
    .jpeg()
    .toBuffer();

async function upload(token: string, kind: string) {
  const body = await photo();
  const auth = { Authorization: `Bearer ${token}` };
  const intent = await request(app)
    .post('/api/media/intent')
    .set(auth)
    .send({ kind, name: 'p.jpg', size: body.length, type: 'image/jpeg' });
  await request(app).put(intent.body.upload.url).set(intent.body.upload.headers).send(body);
  const done = await request(app).post(`/api/media/${intent.body.id}/complete`).set(auth);
  expect(done.status).toBe(200);
  return done.body.upload as { url: string; variants: Record<string, string> };
}

beforeAll(async () => {
  await connectTestDb();
  w = await buildWorld();
});
afterAll(disconnectTestDb);

describe('profile pictures', () => {
  it('takes your own avatar upload, in any of its sizes', async () => {
    const up = await upload(w.tokens.member, 'avatar');
    const res = await as(w, 'member').put('/api/users/me', { avatar: up.variants['256'] });
    expect(res.status).toBe(200);
    expect(res.body.user.avatar).toBe(up.variants['256']);
    // saving the profile again with the same picture is fine
    expect((await as(w, 'member').put('/api/users/me', { avatar: up.variants['256'] })).status).toBe(200);
    expect((await as(w, 'member').put('/api/users/me', { avatar: '' })).status).toBe(200);
  });

  it('refuses outside links, other people’s uploads and the wrong kind', async () => {
    const theirs = await upload(w.tokens.admin, 'avatar');
    const banner = await upload(w.tokens.member, 'banner');
    for (const avatar of ['https://tracker.example/pixel.png', theirs.url, banner.url, 'javascript:alert(1)']) {
      const res = await as(w, 'member').put('/api/users/me', { avatar });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('Upload the picture first');
    }
  });

  it('banner: a colour or your banner upload', async () => {
    expect((await as(w, 'member').put('/api/users/me', { banner: '#3987e5' })).status).toBe(200);
    expect((await as(w, 'member').put('/api/users/me', { banner: 'red; background:url(x)' })).status).toBe(400);
    const up = await upload(w.tokens.member, 'banner');
    const res = await as(w, 'member').put('/api/users/me', { banner: up.url });
    expect(res.status).toBe(200);
    expect(res.body.user.banner).toBe(up.url);
  });
});

describe('pictures take turns', () => {
  it('a broken picture does not hold up the ones after it', async () => {
    const auth = { Authorization: `Bearer ${w.tokens.member}` };
    // the first bytes of a JPEG, then nothing readable
    const broken = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2000, 7)]);
    const intent = await request(app)
      .post('/api/media/intent')
      .set(auth)
      .send({ kind: 'avatar', name: 'b.jpg', size: broken.length, type: 'image/jpeg' });
    await request(app).put(intent.body.upload.url).set(intent.body.upload.headers).send(broken);
    const [bad] = await Promise.all([
      request(app).post(`/api/media/${intent.body.id}/complete`).set(auth),
      upload(w.tokens.member, 'avatar'),
      upload(w.tokens.member, 'avatar'),
    ]);
    expect(bad.status).toBe(422);
  });
});

describe('server pictures', () => {
  it('icon and banner need uploads of the right kind', async () => {
    const icon = await upload(w.tokens.owner, 'server_icon');
    const banner = await upload(w.tokens.owner, 'server_banner');
    const patch = (body: object) => as(w, 'owner').patch(`/api/servers/${w.serverId}`, body);
    expect((await patch({ icon: 'https://evil.example/i.png' })).status).toBe(400);
    expect((await patch({ icon: banner.url })).status).toBe(400);
    expect((await patch({ banner: 'url(https://evil.example)' })).status).toBe(400);
    const ok = await patch({ icon: icon.variants['256'], banner: banner.url });
    expect(ok.status).toBe(200);
    expect(ok.body.server).toMatchObject({ icon: icon.variants['256'], banner: banner.url });
    expect((await patch({ banner: '#1f2937' })).status).toBe(200);
  });

  it('a new server takes your own icon upload only', async () => {
    const icon = await upload(w.tokens.member, 'server_icon');
    const bad = await as(w, 'member').post('/api/servers', { name: 'X', icon: 'https://evil.example/i.png' });
    expect(bad.status).toBe(400);
    const good = await as(w, 'member').post('/api/servers', { name: 'Mine', icon: icon.variants['256'] });
    expect(good.status).toBe(201);
    expect(good.body.server.icon).toBe(icon.variants['256']);
  });
});
