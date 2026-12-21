import { Router } from 'express';
import { authenticate } from '../middleware/auth.middleware';
import { validateIds } from '../middleware/validateIds';
import {
  checkOrder,
  createOrder,
  getPlus,
  listOrders,
  payosWebhook,
  paypalWebhook,
  vnpayIpn,
} from '../controllers/plus.controller';

export const plusRoutes = validateIds(Router());
plusRoutes.use(authenticate);
plusRoutes.get('/', getPlus);
plusRoutes.get('/orders', listOrders);
plusRoutes.post('/orders', createOrder);
plusRoutes.post('/orders/:id/check', checkOrder);

/** Called by the payment providers, not by people: no login, each checks its own proof. */
export const payRoutes = Router();
payRoutes.post('/payos', payosWebhook);
payRoutes.get('/vnpay', vnpayIpn);
payRoutes.post('/paypal', paypalWebhook);
