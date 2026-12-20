import { PLUS_PLANS, type PlusPlan } from '../config/plus';
import { PlusOrder, type IPlusOrder, type PayProvider, type PlusOrderStatus } from '../models/PlusOrder';
import { User } from '../models/User';
import { getIO } from '../socket';
import type { Gateway, PaymentState } from './payments/gateway';
import { payos } from './payments/payos';
import { paypal } from './payments/paypal';
import { vnpay } from './payments/vnpay';

/**
 * Buying Camp Plus (docs/payments.md). Every way to learn about a payment (the provider's webhook,
 * the person coming back, the sweep below) ends in applyState, so the rules live in one place:
 *  - money that arrived in full is always credited, even if the order had expired or been cancelled;
 *  - an order's days are added exactly once (User.plusOrders), however often we hear about it;
 *  - anything that doesn't add up becomes "review" and is logged, never guessed.
 */
export const GATEWAYS: Record<PayProvider, Gateway> = { payos, vnpay, paypal };

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Payments started in the last minutes of the window still need time to reach us. */
const GRACE = 15 * MINUTE;

/** Not paid (yet): money that shows up for any of these is credited. */
const UNPAID: PlusOrderStatus[] = ['pending', 'processing', 'cancelled', 'expired', 'review'];

/** A new order, with the provider's payment page. The order is removed again if the provider fails. */
export async function openOrder(
  userId: string,
  plan: PlusPlan,
  provider: PayProvider,
  ip: string
): Promise<IPlusOrder> {
  const gateway = GATEWAYS[provider];
  const now = Date.now();
  const order = await PlusOrder.create({
    userId,
    // time plus three random digits: unique in practice (the index makes sure) and a safe integer
    code: now * 1000 + Math.floor(Math.random() * 1000),
    plan,
    days: PLUS_PLANS[plan].days,
    provider,
    amount: PLUS_PLANS[plan].price[gateway.currency],
    currency: gateway.currency,
    expiresAt: new Date(now + gateway.minutes * MINUTE),
    nextCheckAt: new Date(now + MINUTE),
  });
  try {
    const { url, ref } = await gateway.create(order, ip);
    order.checkoutUrl = url;
    order.providerRef = ref;
    return await order.save();
  } catch (err) {
    await PlusOrder.deleteOne({ _id: order._id });
    throw err;
  }
}

async function tellUser(order: IPlusOrder): Promise<void> {
  const user = await User.findById(order.userId).select('plusUntil').lean();
  getIO()
    ?.to(`user:${String(order.userId)}`)
    .emit('plusUpdated', { plusUntil: user?.plusUntil ?? null, orderId: String(order._id), status: order.status });
}

async function needsReview(order: IPlusOrder, note: string): Promise<void> {
  const res = await PlusOrder.updateOne(
    { _id: order._id, status: { $ne: 'refunded' }, creditedAt: null },
    { $set: { status: 'review', note }, $unset: { nextCheckAt: 1 } }
  );
  if (res.modifiedCount) console.error(`Plus order ${order.code} (${order.provider}) needs a look: ${note}`);
}

/** Adds the days of a paid order. Safe to repeat: the user record remembers which orders it counted. */
async function credit(order: IPlusOrder): Promise<void> {
  const added = await User.updateOne(
    { _id: order.userId, deletedAt: null, plusOrders: { $ne: order._id } },
    [
      {
        $set: {
          plusUntil: { $dateAdd: { startDate: { $max: ['$plusUntil', '$$NOW'] }, unit: 'day', amount: order.days } },
          plusOrders: { $concatArrays: [{ $ifNull: ['$plusOrders', []] }, [order._id]] },
        },
      },
    ],
    { updatePipeline: true }
  );
  if (!added.matchedCount && !(await User.exists({ _id: order.userId, plusOrders: order._id }))) {
    await needsReview(order, 'Paid, but the account was deleted: refund it');
    return;
  }
  const done = await PlusOrder.findOneAndUpdate(
    { _id: order._id, status: 'paid' },
    { $set: { creditedAt: new Date() }, $unset: { nextCheckAt: 1, note: 1 } },
    { returnDocument: 'after' }
  );
  // refunded in the same instant: don't leave the days behind
  if (!done) await takeBack(order);
  else if (added.modifiedCount) await tellUser(done);
}

/** Takes the days of a refunded order back, once. */
async function takeBack(order: IPlusOrder): Promise<void> {
  const taken = await User.updateOne(
    { _id: order.userId, plusOrders: order._id },
    [
      {
        $set: {
          plusUntil: { $dateSubtract: { startDate: '$plusUntil', unit: 'day', amount: order.days } },
          plusOrders: { $setDifference: ['$plusOrders', [order._id]] },
        },
      },
    ],
    { updatePipeline: true }
  );
  const done = await PlusOrder.findOneAndUpdate(
    { _id: order._id, status: 'refunded' },
    { $unset: { nextCheckAt: 1 } },
    { returnDocument: 'after' }
  );
  if (done && taken.modifiedCount) await tellUser(done);
}

/** Moves an order to what the provider reports. Repeated or late reports change nothing twice. */
export async function applyState(order: IPlusOrder, s: PaymentState): Promise<void> {
  const _id = order._id;
  // due now: if the server stops before the days are added or taken back, the sweep finishes it
  const nextCheckAt = new Date();

  if (s.state === 'paid') {
    if (s.currency !== order.currency || !(s.amount >= order.amount)) {
      await needsReview(order, `Paid ${s.amount} ${s.currency}, expected ${order.amount} ${order.currency}`);
      return;
    }
    await PlusOrder.updateOne(
      { _id, status: { $in: UNPAID } },
      { $set: { status: 'paid', paidAt: new Date(), nextCheckAt, ...(s.ref && { paymentRef: s.ref }) } }
    );
    const now = await PlusOrder.findById(_id);
    if (now?.status === 'paid' && !now.creditedAt) await credit(now);
    return;
  }
  if (s.state === 'refunded') {
    const now = await PlusOrder.findOneAndUpdate(
      { _id, status: { $ne: 'refunded' } },
      { $set: { status: 'refunded', nextCheckAt } },
      { returnDocument: 'after' }
    );
    if (now) await takeBack(now);
    return;
  }
  if (s.state === 'review') return needsReview(order, s.note);
  if (s.state === 'processing') {
    if (Date.now() - order.createdAt.getTime() > 7 * DAY) {
      await needsReview(order, 'The provider has been working on it for over a week');
      return;
    }
    await PlusOrder.updateOne(
      { _id, status: { $in: ['pending', 'cancelled', 'expired'] } },
      { $set: { status: 'processing', nextCheckAt: new Date(Date.now() + MINUTE) } }
    );
    return;
  }
  if (s.state === 'cancelled') {
    await PlusOrder.updateOne(
      { _id, status: { $in: ['pending', 'processing'] } },
      { $set: { status: 'cancelled' }, $unset: { nextCheckAt: 1 } }
    );
    return;
  }
  // unpaid
  if (Date.now() > order.expiresAt.getTime() + GRACE) {
    await PlusOrder.updateOne(
      { _id, status: { $in: ['pending', 'processing'] } },
      { $set: { status: 'expired' }, $unset: { nextCheckAt: 1 } }
    );
  }
}

/**
 * Brings an order up to date: finishes a half-done credit or refund, else asks the provider.
 * Throws when the provider can't be reached; the order then stays as it is.
 */
export async function refreshOrder(order: IPlusOrder): Promise<void> {
  if (order.status === 'refunded') return takeBack(order);
  if (order.status === 'paid' && !order.creditedAt) return credit(order);
  // the server stopped before the payment page existed: nothing can have been paid
  if (!order.checkoutUrl) return applyState(order, { state: 'unpaid' });
  // checking an approved PayPal order takes the money: never do that for a deleted account
  if (
    order.provider === 'paypal' &&
    order.status !== 'paid' &&
    !(await User.exists({ _id: order.userId, deletedAt: null }))
  ) {
    return applyState(order, { state: 'cancelled' });
  }
  await applyState(order, await GATEWAYS[order.provider].check(order));
}

/** Has the sweep look at an order soon, after a webhook we could not act on. */
export async function checkSoon(order: IPlusOrder): Promise<void> {
  await PlusOrder.updateOne({ _id: order._id }, { $set: { nextCheckAt: new Date() } });
}

/**
 * Looks at orders whose webhook never came (or failed) and at unfinished credits. Each order waits
 * longer as it gets older, from one minute up to six hours.
 */
export async function sweepOrders(): Promise<void> {
  for (let i = 0; i < 50; i++) {
    // claimed by moving the next check, so two servers never take the same order
    const order = await PlusOrder.findOneAndUpdate(
      { nextCheckAt: { $lte: new Date() } },
      { $set: { nextCheckAt: new Date(Date.now() + 5 * MINUTE) } },
      { sort: { nextCheckAt: 1 }, returnDocument: 'after' }
    );
    if (!order) return;
    const age = Date.now() - order.createdAt.getTime();
    let failed = false;
    try {
      await refreshOrder(order);
    } catch (err) {
      failed = true;
      console.error(`Plus order ${order.code}: check failed:`, (err as Error).message);
    }
    const wait = Math.min(Math.max(age / 4, MINUTE), 6 * HOUR);
    // finished orders drop out by themselves; after a failure anything is tried again for 30 days
    await PlusOrder.updateOne(
      {
        _id: order._id,
        nextCheckAt: order.nextCheckAt,
        ...(!failed && { status: { $in: ['pending', 'processing'] } }),
      },
      age > 30 * DAY ? { $unset: { nextCheckAt: 1 } } : { $set: { nextCheckAt: new Date(Date.now() + wait) } }
    );
    if (!failed) {
      await PlusOrder.updateOne(
        { _id: order._id, nextCheckAt: order.nextCheckAt, status: { $in: ['cancelled', 'expired', 'review'] } },
        { $unset: { nextCheckAt: 1 } }
      );
    }
  }
}

export function startPlusSweep(): NodeJS.Timeout {
  const run = () => void sweepOrders().catch((err) => console.error('Plus order sweep error:', err));
  return setInterval(run, MINUTE);
}
