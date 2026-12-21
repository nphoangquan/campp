import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { env } from '../config/env';
import { PLUS_PLANS } from '../config/plus';
import { PlusOrder, type IPlusOrder, type PayProvider } from '../models/PlusOrder';
import { User } from '../models/User';
import { sameSignature, signPayos } from '../services/payments/payos';
import { signVnpay, vnpayState } from '../services/payments/vnpay';
import { applyState, checkSoon, GATEWAYS, openOrder, refreshOrder } from '../services/plusOrders';
import { isPlus } from '../utils/plus';

/** GET /users/:userId/badges — what a profile card shows about someone beyond their name. */
export async function getBadges(req: Request, res: Response): Promise<void> {
  const userId = String(req.params.userId);
  if (!mongoose.isValidObjectId(userId)) {
    res.status(400).json({ error: 'Invalid user' });
    return;
  }
  try {
    const user = await User.findById(userId).select('plusUntil deletedAt').lean();
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    res.json({ plus: !user.deletedAt && isPlus(user) });
  } catch (error) {
    console.error('Badges error:', error);
    res.status(500).json({ error: 'Failed to load profile' });
  }
}

const PROVIDERS = Object.keys(GATEWAYS) as PayProvider[];

/** An unpaid order whose payment page can still be opened. VNPAY's page only opens once. */
const canResume = (o: IPlusOrder) =>
  o.status === 'pending' && !!o.checkoutUrl && o.provider !== 'vnpay' && o.expiresAt.getTime() > Date.now();

const view = (o: IPlusOrder) => ({
  _id: String(o._id),
  code: o.code,
  plan: o.plan,
  days: o.days,
  provider: o.provider,
  amount: o.amount,
  currency: o.currency,
  // "paid" is only shown once the days are really there
  status: o.status === 'paid' && !o.creditedAt ? 'processing' : o.status,
  checkoutUrl: canResume(o) ? o.checkoutUrl : undefined,
  createdAt: o.createdAt,
});

/** GET /plus — what can be bought, and which ways to pay are set up. */
export function getPlus(_req: Request, res: Response): void {
  res.json({
    plans: Object.entries(PLUS_PLANS).map(([id, p]) => ({ id, days: p.days, price: p.price })),
    providers: PROVIDERS.filter((p) => GATEWAYS[p].enabled()).map((id) => ({ id, currency: GATEWAYS[id].currency })),
    sandbox: env.PAYMENT_SANDBOX,
  });
}

/** GET /plus/orders — the person's own orders, newest first. */
export async function listOrders(req: Request, res: Response): Promise<void> {
  const orders = await PlusOrder.find({ userId: req.user!.userId }).sort({ createdAt: -1 }).limit(50);
  res.json({ orders: orders.map(view) });
}

const orderSchema = z.object({ plan: z.enum(['month', 'year']), provider: z.enum(['payos', 'vnpay', 'paypal']) });
const ORDERS_PER_HOUR = 10;

/** POST /plus/orders — starts a purchase; the answer has the provider's payment page. */
export async function createOrder(req: Request, res: Response): Promise<void> {
  const parsed = orderSchema.safeParse(req.body);
  if (!parsed.success || !GATEWAYS[parsed.data.provider].enabled()) {
    res.status(400).json({ error: "That way to pay isn't available." });
    return;
  }
  const { plan, provider } = parsed.data;
  const userId = req.user!.userId;

  // pressed Buy again: the same payment page, not a second order to pay twice by mistake
  const open = await PlusOrder.findOne({
    userId,
    plan,
    provider,
    status: 'pending',
    amount: PLUS_PLANS[plan].price[GATEWAYS[provider].currency],
    expiresAt: { $gt: new Date(Date.now() + 5 * 60_000) },
  }).sort({ createdAt: -1 });
  if (open && canResume(open)) {
    res.json({ order: view(open), url: open.checkoutUrl });
    return;
  }

  const recent = await PlusOrder.countDocuments({ userId, createdAt: { $gt: new Date(Date.now() - 3600_000) } });
  if (recent >= ORDERS_PER_HOUR) {
    res.status(429).json({ error: "You've started a lot of payments. Try again in an hour." });
    return;
  }
  try {
    const order = await openOrder(userId, plan, provider, req.ip ?? '');
    res.status(201).json({ order: view(order), url: order.checkoutUrl });
  } catch (error) {
    console.error(`Plus order (${provider}) error:`, (error as Error).message);
    res.status(502).json({ error: "Couldn't open the payment page. Nothing was charged. Try again." });
  }
}

/** POST /plus/orders/:id/check — where an order stands; asks the provider at most every 3 seconds. */
export async function checkOrder(req: Request, res: Response): Promise<void> {
  const mine = { _id: req.params.id, userId: req.user!.userId };
  const due = await PlusOrder.findOneAndUpdate(
    {
      ...mine,
      $or: [{ checkedAt: null }, { checkedAt: { $lt: new Date(Date.now() - 3000) } }],
      // settled orders have nothing to ask
      status: { $nin: ['refunded', 'review'] },
      creditedAt: null,
    },
    { $set: { checkedAt: new Date() } },
    { returnDocument: 'after' }
  );
  if (due) {
    // the provider being slow is not the person's problem: the sweep keeps trying
    await refreshOrder(due).catch((err) => console.error(`Plus order ${due.code}: check failed:`, err.message));
  }
  const [order, me] = await Promise.all([
    PlusOrder.findOne(mine),
    User.findById(req.user!.userId).select('plusUntil').lean(),
  ]);
  if (!order) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }
  res.json({ order: view(order), plusUntil: me?.plusUntil ?? null });
}

/**
 * POST /pay/payos — payOS reports a transfer. Signed with our checksum key. Anything signed is
 * answered 200, also orders we don't know: payOS sends a sample one when the address is saved.
 */
export async function payosWebhook(req: Request, res: Response): Promise<void> {
  const { data, signature } = (req.body ?? {}) as { data?: Record<string, unknown>; signature?: unknown };
  if (
    !GATEWAYS.payos.enabled() ||
    !data ||
    typeof data !== 'object' ||
    !sameSignature(signPayos(data, env.PAYOS_CHECKSUM_KEY!), signature)
  ) {
    res.status(400).json({ error: 'Invalid signature' });
    return;
  }
  const order = await PlusOrder.findOne({ code: Number(data.orderCode) || 0, provider: 'payos' });
  if (order) {
    const amount = Number(data.amount);
    if (data.code === '00' && amount >= order.amount) {
      await applyState(order, { state: 'paid', amount, currency: 'VND', ref: String(data.reference ?? '') });
    } else {
      // part of the money, or something else: payOS knows the total
      await refreshOrder(order).catch(() => checkSoon(order));
    }
  }
  res.json({ success: true });
}

/** GET /pay/vnpay — VNPAY's IPN. The RspCode tells VNPAY whether to call again (00 and 02: no). */
export async function vnpayIpn(req: Request, res: Response): Promise<void> {
  const reply = (RspCode: string, Message: string) => void res.json({ RspCode, Message });
  try {
    const params: Record<string, string> = {};
    for (const [k, v] of Object.entries(req.query)) {
      if (k.startsWith('vnp_') && typeof v === 'string') params[k] = v;
    }
    const { vnp_SecureHash: hash, vnp_SecureHashType: _type, ...signed } = params;
    if (!GATEWAYS.vnpay.enabled() || !sameSignature(signVnpay(signed), hash)) return reply('97', 'Invalid signature');

    const order = await PlusOrder.findOne({ code: Number(signed.vnp_TxnRef) || 0, provider: 'vnpay' });
    if (!order) return reply('01', 'Order not found');
    const amount = Number(signed.vnp_Amount) / 100;
    if (amount !== order.amount) return reply('04', 'Invalid amount');
    if (order.creditedAt || order.status === 'refunded') return reply('02', 'Order already confirmed');

    const { vnp_ResponseCode: code, vnp_TransactionStatus: tx } = signed;
    // "success" must be said by both codes; when they disagree a person looks at it
    const status = tx === '00' && code !== '00' ? `00 with response ${code}` : tx;
    await applyState(order, vnpayState(status, amount, signed.vnp_TransactionNo));
    reply('00', 'Confirm Success');
  } catch (error) {
    console.error('VNPAY IPN error:', error);
    reply('99', 'Unknown error');
  }
}

/**
 * POST /pay/paypal — only a hint: whatever it says, the order is read back from PayPal with our own
 * key, so a forged call can at most make us look. Covers approvals, captures and refunds.
 */
export async function paypalWebhook(req: Request, res: Response): Promise<void> {
  const event = (req.body ?? {}) as {
    event_type?: string;
    resource?: {
      custom_id?: string;
      purchase_units?: { custom_id?: string }[];
      links?: { href?: string }[];
    };
  };
  const id = event.resource?.custom_id ?? event.resource?.purchase_units?.[0]?.custom_id;
  const captureId = event.resource?.links?.map((l) => /\/captures\/([A-Z0-9]+)/.exec(l?.href ?? '')?.[1]).find(Boolean);
  const order =
    (typeof id === 'string' && mongoose.isValidObjectId(id)
      ? await PlusOrder.findOne({ _id: id, provider: 'paypal' })
      : null) ?? (captureId ? await PlusOrder.findOne({ paymentRef: captureId, provider: 'paypal' }) : null);
  if (order) {
    if (event.event_type === 'PAYMENT.CAPTURE.REVERSED') {
      console.error(`Plus order ${order.code}: PayPal reports the payment was reversed; check it on PayPal`);
    }
    await refreshOrder(order).catch(() => checkSoon(order));
  }
  res.json({ received: true });
}
