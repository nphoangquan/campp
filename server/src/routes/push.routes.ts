import { validateIds } from '../middleware/validateIds';
import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { authenticate } from '../middleware/auth.middleware';
import { PushSubscription } from '../models/PushSubscription';
import { pushPublicKey } from '../services/push';

const router = validateIds(Router());
router.use(authenticate);

/** The VAPID public key browsers subscribe with; 404 when this server has push turned off. */
router.get('/key', (_req: Request, res: Response) => {
  const key = pushPublicKey();
  if (!key) {
    res.status(404).json({ error: 'Push notifications are not set up on this server' });
    return;
  }
  res.json({ publicKey: key });
});

const subscriptionSchema = z.object({
  endpoint: z.string().url().max(2048).startsWith('https://'),
  keys: z.object({ p256dh: z.string().min(1).max(256), auth: z.string().min(1).max(256) }),
});

/** This device wants push for the signed-in user (a device moves to whoever signed in last). */
router.post('/subscriptions', async (req: Request, res: Response) => {
  if (!pushPublicKey()) {
    res.status(404).json({ error: 'Push notifications are not set up on this server' });
    return;
  }
  const parsed = subscriptionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'That push subscription is not valid' });
    return;
  }
  try {
    const { endpoint, keys } = parsed.data;
    await PushSubscription.findOneAndUpdate(
      { endpoint },
      { userId: req.user!.userId, endpoint, keys },
      { upsert: true, setDefaultsOnInsert: true }
    );
    res.status(201).json({ ok: true });
  } catch (error) {
    console.error('Push subscribe error:', error);
    res.status(500).json({ error: 'Failed to turn on push notifications' });
  }
});

/** Stop push on this device. */
router.delete('/subscriptions', async (req: Request, res: Response) => {
  const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint : '';
  if (!endpoint) {
    res.status(400).json({ error: 'endpoint is required' });
    return;
  }
  try {
    await PushSubscription.deleteOne({ endpoint, userId: req.user!.userId });
    res.json({ ok: true });
  } catch (error) {
    console.error('Push unsubscribe error:', error);
    res.status(500).json({ error: 'Failed to turn off push notifications' });
  }
});

export default router;
