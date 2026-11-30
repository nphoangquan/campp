/**
 * @file push.test.ts
 * @description Integration test cho web push: lấy key, đăng ký / huỷ thiết bị, xoá thiết bị đã hết hạn
 * và nội dung xem trước. Cần MongoDB chạy ở MONGODB_URI.
 */

import webpush from 'web-push';
import type { World } from '../../helpers/world';

const keys = webpush.generateVAPIDKeys();
process.env.VAPID_PUBLIC_KEY = keys.publicKey;
process.env.VAPID_PRIVATE_KEY = keys.privateKey;

// Loaded after the keys are in the environment (imports are hoisted above the lines above)
/* eslint-disable @typescript-eslint/no-require-imports */
const { PushSubscription } =
  require('../../../src/models/PushSubscription') as typeof import('../../../src/models/PushSubscription');
const push = require('../../../src/services/push') as typeof import('../../../src/services/push');
const world = require('../../helpers/world') as typeof import('../../helpers/world');
/* eslint-enable @typescript-eslint/no-require-imports */

let w: World;
const sub = (n: number) => ({
  endpoint: `https://push.example.test/send/${n}`,
  keys: {
    p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
    auth: 'tBHItJI5svbpez7KI4CCXg',
  },
});

beforeAll(async () => {
  await world.connectTestDb();
  w = await world.buildWorld();
});

afterAll(world.disconnectTestDb);

describe('push subscriptions', () => {
  it('hands out the public key', async () => {
    const res = await world.as(w, 'member').get('/api/push/key');
    expect(res.status).toBe(200);
    expect(res.body.publicKey).toBe(keys.publicKey);
  });

  it('saves a device once, moving it to whoever subscribed last', async () => {
    expect((await world.as(w, 'member').post('/api/push/subscriptions', sub(1))).status).toBe(201);
    expect((await world.as(w, 'member').post('/api/push/subscriptions', sub(1))).status).toBe(201);
    expect(await PushSubscription.countDocuments({ endpoint: sub(1).endpoint })).toBe(1);
    await world.as(w, 'mod').post('/api/push/subscriptions', sub(1));
    expect(String((await PushSubscription.findOne({ endpoint: sub(1).endpoint }))!.userId)).toBe(w.ids.mod);
  });

  it('refuses endpoints that are not https URLs', async () => {
    const bad = { ...sub(2), endpoint: 'http://localhost/steal' };
    expect((await world.as(w, 'member').post('/api/push/subscriptions', bad)).status).toBe(400);
  });

  it('lets only the owner remove a device', async () => {
    await world.as(w, 'member').post('/api/push/subscriptions', sub(3));
    await world
      .as(w, 'admin')
      .delete('/api/push/subscriptions')
      .send({ endpoint: sub(3).endpoint });
    expect(await PushSubscription.countDocuments({ endpoint: sub(3).endpoint })).toBe(1);
    await world
      .as(w, 'member')
      .delete('/api/push/subscriptions')
      .send({ endpoint: sub(3).endpoint });
    expect(await PushSubscription.countDocuments({ endpoint: sub(3).endpoint })).toBe(0);
  });
});

describe('sending', () => {
  it('forgets devices the push service says are gone', async () => {
    await world.as(w, 'target').post('/api/push/subscriptions', sub(4));
    const spy = jest.spyOn(webpush, 'sendNotification').mockRejectedValue({ statusCode: 410 });
    await push.sendPush([w.ids.target], { title: 't', body: 'b', url: '/', tag: 'x' });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(await PushSubscription.countDocuments({ endpoint: sub(4).endpoint })).toBe(0);
    spy.mockRestore();
  });

  it('makes mention and emoji tokens readable in the preview', () => {
    expect(push.previewText('hi <@0123456789abcdef01234567> <:wave:0123456789abcdef01234567>')).toBe(
      'hi @someone :wave:'
    );
    expect(push.previewText('')).toBe('Sent an attachment');
  });
});
