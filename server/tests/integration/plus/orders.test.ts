/** Buying Camp Plus: signatures, crediting once, wrong amounts, late money, refunds, broken providers. */
import request from 'supertest';
import app from '../../../src/app';
import { env } from '../../../src/config/env';
import { PlusOrder, type IPlusOrder, type PayProvider } from '../../../src/models/PlusOrder';
import { User } from '../../../src/models/User';
import { signPayos } from '../../../src/services/payments/payos';
import { signVnpay, vnTime } from '../../../src/services/payments/vnpay';
import { applyState, refreshOrder, sweepOrders } from '../../../src/services/plusOrders';
import { deleteAccountData } from '../../../src/utils/accountDeletion';
import { as, buildWorld, connectTestDb, disconnectTestDb, type World } from '../../helpers/world';

const DAY = 86_400_000;
const MIN = 60_000;
let w: World;
/** What the providers answer: first matching "METHOD url-part" wins. */
let answers: [string, unknown, number?][] = [];
let calls: { method: string; url: string; body: string }[] = [];
const realFetch = global.fetch;

beforeAll(async () => {
  await connectTestDb();
  Object.assign(env, {
    PAYOS_CLIENT_ID: 'c',
    PAYOS_API_KEY: 'k',
    PAYOS_CHECKSUM_KEY: 'payos-key',
    VNPAY_TMN_CODE: 'CAMPTEST',
    VNPAY_HASH_SECRET: 'vnpay-key',
    PAYPAL_CLIENT_ID: 'p',
    PAYPAL_CLIENT_SECRET: 's',
    PAYMENT_SANDBOX: true,
  });
  global.fetch = (async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET';
    calls.push({ method, url, body: String(init.body ?? '') });
    if (url.endsWith('/oauth2/token')) return Response.json({ access_token: 't', expires_in: 3600 });
    const hit = answers.find(([k]) => {
      const [m, part] = k.split(' ');
      return m === method && url.includes(part);
    });
    if (!hit) throw new Error(`provider unreachable: ${method} ${url}`);
    return Response.json(hit[1], { status: hit[2] ?? 200 });
  }) as typeof fetch;
});
afterAll(async () => {
  global.fetch = realFetch;
  await disconnectTestDb();
});
beforeEach(async () => {
  await Promise.all([User.deleteMany({}), PlusOrder.deleteMany({})]);
  w = await buildWorld();
  answers = [];
  calls = [];
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

let n = 0;
const make = (provider: PayProvider, over: Partial<IPlusOrder> = {}) =>
  PlusOrder.create({
    userId: w.ids.member,
    code: 1_800_000_000_000_000 + ++n,
    plan: 'month',
    days: 30,
    provider,
    amount: provider === 'paypal' ? 249 : 49_000,
    currency: provider === 'paypal' ? 'USD' : 'VND',
    checkoutUrl: 'https://pay.test/x',
    providerRef: `REF${n}`,
    expiresAt: new Date(Date.now() + 30 * MIN),
    nextCheckAt: new Date(Date.now() + MIN),
    ...over,
  });
const fresh = async (o: IPlusOrder) => (await PlusOrder.findById(o._id))!;
const daysLeft = async () => {
  const u = await User.findById(w.ids.member).select('plusUntil').lean();
  return u?.plusUntil ? Math.round((u.plusUntil.getTime() - Date.now()) / DAY) : 0;
};

const payosHook = (o: { code: number }, over: Record<string, unknown> = {}, key = 'payos-key') => {
  const data = { orderCode: o.code, amount: 49_000, code: '00', reference: 'FT1', counterAccountName: null, ...over };
  return request(app)
    .post('/api/pay/payos')
    .send({ code: '00', success: true, data, signature: signPayos(data, key) });
};
const ipn = (o: { code: number }, over: Record<string, string> = {}) => {
  const p = {
    vnp_Amount: '4900000',
    vnp_OrderInfo: `Camp Plus ${o.code}`,
    vnp_ResponseCode: '00',
    vnp_TmnCode: 'CAMPTEST',
    vnp_TransactionNo: '14',
    vnp_TransactionStatus: '00',
    vnp_TxnRef: String(o.code),
    ...over,
  };
  return request(app)
    .get('/api/pay/vnpay')
    .query({ ...p, vnp_SecureHash: signVnpay(p) });
};
const ppOrder = (capture?: string, value = '2.49', status = capture ? 'COMPLETED' : 'CREATED') => ({
  id: 'PP',
  status,
  purchase_units: capture
    ? [{ payments: { captures: [{ id: 'CAP1', status: capture, amount: { currency_code: 'USD', value } }] } }]
    : [{}],
});
const check = (o: IPlusOrder) => as(w, 'member').post(`/api/plus/orders/${String(o._id)}/check`);

describe('signatures', () => {
  it("matches payOS's published example", () => {
    const data = {
      orderCode: 123,
      amount: 3000,
      description: 'VQRIO123',
      accountNumber: '12345678',
      reference: 'TF230204212323',
      transactionDateTime: '2023-02-04 18:25:00',
      currency: 'VND',
      paymentLinkId: '124c33293c43417ab7879e14c8d9eb18',
      code: '00',
      desc: 'Thành công',
      counterAccountBankId: '',
      counterAccountBankName: '',
      counterAccountName: '',
      counterAccountNumber: '',
      virtualAccountName: '',
      virtualAccountNumber: '',
    };
    expect(signPayos(data, '1a54716c8f0efb2744fb28b6e38b25da7f67a925d98bc1c18bd8faaecadd7675')).toBe(
      '412e915d2871504ed31be63c8f62a149a4410d34c4c42affc9006ef9917eaa03'
    );
  });

  it('writes VNPAY times in Vietnam time', () => {
    expect(vnTime(new Date('2026-12-31T18:05:09Z'))).toBe('20270101010509');
  });

  it('refuses forged payOS and VNPAY calls', async () => {
    const a = await make('payos');
    expect((await payosHook(a, {}, 'wrong-key')).status).toBe(400);
    const b = await make('vnpay');
    const res = await request(app)
      .get('/api/pay/vnpay')
      .query({ vnp_TxnRef: String(b.code), vnp_Amount: '4900000', vnp_SecureHash: 'ab' });
    expect(res.body.RspCode).toBe('97');
    expect(await daysLeft()).toBe(0);
  });

  it('answers 200 to the sample payOS sends when the webhook address is saved', async () => {
    expect((await payosHook({ code: 123 })).status).toBe(200);
  });
});

describe('crediting', () => {
  it('adds the days once, however often payOS reports it', async () => {
    const o = await make('payos');
    await Promise.all([payosHook(o), payosHook(o), payosHook(o)]);
    await payosHook(o);
    expect(await daysLeft()).toBe(30);
    const done = await fresh(o);
    expect(done.status).toBe('paid');
    expect(done.creditedAt).toBeTruthy();
    expect(done.nextCheckAt).toBeUndefined();
  });

  it('adds a second purchase after the first one', async () => {
    await payosHook(await make('payos'));
    await ipn(await make('vnpay'));
    expect(await daysLeft()).toBe(60);
  });

  it('starts from today when Plus ran out long ago', async () => {
    await User.updateOne({ _id: w.ids.member }, { plusUntil: new Date(Date.now() - 90 * DAY) });
    await payosHook(await make('payos'));
    expect(await daysLeft()).toBe(30);
  });

  it('credits money that arrives after the order expired or was cancelled', async () => {
    const a = await make('payos', { status: 'expired', nextCheckAt: undefined });
    const b = await make('vnpay', { status: 'cancelled', nextCheckAt: undefined });
    await payosHook(a);
    expect((await ipn(b)).body.RspCode).toBe('00');
    expect(await daysLeft()).toBe(60);
  });

  it('finishes a credit the server died in the middle of', async () => {
    const before = await make('payos', { status: 'paid', nextCheckAt: new Date(0) });
    const after = await make('payos', { status: 'paid', nextCheckAt: new Date(0) });
    // the second one had already added its days when the server stopped
    await User.updateOne(
      { _id: w.ids.member },
      { plusUntil: new Date(Date.now() + 30 * DAY), plusOrders: [after._id] }
    );
    await sweepOrders();
    expect(await daysLeft()).toBe(60);
    expect((await fresh(before)).creditedAt).toBeTruthy();
    expect((await fresh(after)).creditedAt).toBeTruthy();
  });

  it('never credits a smaller amount', async () => {
    const a = await make('vnpay');
    expect((await ipn(a, { vnp_Amount: '100000' })).body.RspCode).toBe('04');
    const b = await make('paypal');
    answers = [['GET /checkout/orders/', ppOrder('COMPLETED', '0.01')]];
    expect((await check(b)).body.order.status).toBe('review');
    expect(await daysLeft()).toBe(0);
  });

  it('waits for the rest of a part-paid transfer, then credits it', async () => {
    const o = await make('payos');
    answers = [
      ['GET /v2/payment-requests/', { code: '00', desc: '', data: { status: 'PENDING', amountPaid: 20_000 } }],
    ];
    await payosHook(o, { amount: 20_000 });
    expect((await fresh(o)).status).toBe('processing');
    answers = [['GET /v2/payment-requests/', { code: '00', desc: '', data: { status: 'PAID', amountPaid: 49_000 } }]];
    await payosHook(o, { amount: 29_000 });
    expect(await daysLeft()).toBe(30);
  });

  it('sends a paid order of a deleted account to review', async () => {
    const o = await make('payos');
    await deleteAccountData(w.ids.member);
    await payosHook(o);
    expect(await fresh(o)).toMatchObject({ status: 'review', note: expect.stringMatching(/deleted/) });
    expect((await User.findById(w.ids.member))!.plusUntil).toBeUndefined();
  });
});

describe('VNPAY replies', () => {
  it('uses the codes VNPAY expects', async () => {
    const o = await make('vnpay');
    expect((await ipn({ code: 5 })).body.RspCode).toBe('01');
    expect((await ipn(o)).body.RspCode).toBe('00');
    expect((await ipn(o)).body.RspCode).toBe('02');
  });

  it('marks a failed payment cancelled and a suspicious one for review', async () => {
    const a = await make('vnpay');
    await ipn(a, { vnp_ResponseCode: '24', vnp_TransactionStatus: '02' });
    expect((await fresh(a)).status).toBe('cancelled');
    const b = await make('vnpay');
    await ipn(b, { vnp_ResponseCode: '07', vnp_TransactionStatus: '07' });
    expect((await fresh(b)).status).toBe('review');
    const c = await make('vnpay');
    await ipn(c, { vnp_ResponseCode: '24', vnp_TransactionStatus: '00' });
    expect((await fresh(c)).status).toBe('review');
    expect(await daysLeft()).toBe(0);
  });
});

describe('PayPal', () => {
  it('takes the money once approved, and again only reads it', async () => {
    const o = await make('paypal');
    answers = [
      ['POST /capture', ppOrder('COMPLETED')],
      ['GET /checkout/orders/', ppOrder(undefined, undefined, 'APPROVED')],
    ];
    const res = await check(o);
    expect(res.body.order.status).toBe('paid');
    expect(res.body.plusUntil).toBeTruthy();
    expect(await daysLeft()).toBe(30);
  });

  it('never takes money for a deleted account', async () => {
    const o = await make('paypal');
    await deleteAccountData(w.ids.member);
    answers = [['GET /checkout/orders/', ppOrder(undefined, undefined, 'APPROVED')]];
    await request(app)
      .post('/api/pay/paypal')
      .send({ resource: { purchase_units: [{ custom_id: String(o._id) }] } });
    expect((await fresh(o)).status).toBe('cancelled');
    expect(calls).toHaveLength(0);
  });

  it('a refused card closes the order, and it is never charged again', async () => {
    const o = await make('paypal');
    answers = [
      ['POST /capture', { details: [{ issue: 'INSTRUMENT_DECLINED' }] }, 422],
      ['GET /checkout/orders/', ppOrder(undefined, undefined, 'APPROVED')],
    ];
    expect((await check(o)).body.order.status).toBe('cancelled');
    await refreshOrder(await fresh(o));
    expect(calls.filter((c) => c.url.endsWith('/capture'))).toHaveLength(1);
    expect((await fresh(o)).status).toBe('cancelled');
  });

  it('a forged webhook changes nothing PayPal does not confirm', async () => {
    const o = await make('paypal');
    answers = [['GET /checkout/orders/', ppOrder()]];
    await request(app)
      .post('/api/pay/paypal')
      .send({ event_type: 'PAYMENT.CAPTURE.COMPLETED', resource: { custom_id: String(o._id) } });
    expect((await fresh(o)).status).toBe('pending');
    expect(
      (
        await request(app)
          .post('/api/pay/paypal')
          .send({ resource: { custom_id: { $ne: 1 } } })
      ).status
    ).toBe(200);
  });

  it('a refund takes exactly its own days back, once', async () => {
    await payosHook(await make('payos'));
    const o = await make('paypal');
    answers = [['GET /checkout/orders/', ppOrder('COMPLETED')]];
    await check(o);
    expect(await daysLeft()).toBe(60);
    answers = [['GET /checkout/orders/', ppOrder('REFUNDED')]];
    // refund events may only carry a link to the capture
    const hook = () =>
      request(app)
        .post('/api/pay/paypal')
        .send({ resource: { links: [{ href: 'https://api-m.paypal.com/v2/payments/captures/CAP1' }] } });
    await hook();
    await hook();
    expect(await daysLeft()).toBe(30);
    expect((await fresh(o)).status).toBe('refunded');
  });
});

describe('when a webhook never comes', () => {
  it('the sweep asks the provider, credits, and expires what nobody paid', async () => {
    const paid = await make('vnpay', { nextCheckAt: new Date(0) });
    answers = [
      [
        'POST /merchant_webapi/',
        { vnp_ResponseCode: '00', vnp_TransactionType: '01', vnp_TransactionStatus: '00', vnp_Amount: '4900000' },
      ],
    ];
    await sweepOrders();
    expect((await fresh(paid)).creditedAt).toBeTruthy();

    const dead = await make('vnpay', { nextCheckAt: new Date(0), expiresAt: new Date(Date.now() - 60 * MIN) });
    answers = [['POST /merchant_webapi/', { vnp_ResponseCode: '91' }]];
    await sweepOrders();
    expect(await fresh(dead)).toMatchObject({ status: 'expired' });
    expect((await fresh(dead)).nextCheckAt).toBeUndefined();
    expect(await daysLeft()).toBe(30);
  });

  it('keeps an order open while the provider is unreachable, even past its end', async () => {
    const o = await make('payos', { nextCheckAt: new Date(0), expiresAt: new Date(Date.now() - 60 * MIN) });
    await sweepOrders();
    const now = await fresh(o);
    expect(now.status).toBe('pending');
    expect(now.nextCheckAt!.getTime()).toBeGreaterThan(Date.now());
  });

  it('looks again when a webhook could not be acted on', async () => {
    const o = await make('payos', { status: 'expired', nextCheckAt: undefined });
    await payosHook(o, { amount: 10_000 }); // provider unreachable
    expect((await fresh(o)).nextCheckAt!.getTime()).toBeLessThanOrEqual(Date.now());
  });
});

describe('ordering', () => {
  const buy = (body: object) => as(w, 'member').post('/api/plus/orders').send(body);

  it('signs a VNPAY page for the right amount and reuses open payOS pages', async () => {
    const v = await buy({ plan: 'year', provider: 'vnpay' });
    expect(v.status).toBe(201);
    const url = new URL(v.body.url);
    const { vnp_SecureHash, ...p } = Object.fromEntries(url.searchParams) as Record<string, string>;
    expect(p.vnp_Amount).toBe('49000000');
    expect(signVnpay(p)).toBe(vnp_SecureHash);
    expect(p.vnp_IpAddr.length).toBeGreaterThanOrEqual(7);

    answers = [
      [
        'POST /v2/payment-requests',
        { code: '00', desc: '', data: { checkoutUrl: 'https://pay.payos.vn/1', paymentLinkId: 'L1' } },
      ],
    ];
    const a = await buy({ plan: 'month', provider: 'payos' });
    const b = await buy({ plan: 'month', provider: 'payos' });
    expect(b.body.order._id).toBe(a.body.order._id);
    const sent = JSON.parse(calls.find((c) => c.method === 'POST')!.body);
    expect(sent.description.length).toBeLessThanOrEqual(9);
    expect(Number.isSafeInteger(sent.orderCode)).toBe(true);
  });

  it('leaves no order behind when the provider fails', async () => {
    const res = await buy({ plan: 'month', provider: 'payos' });
    expect(res.status).toBe(502);
    expect(await PlusOrder.countDocuments()).toBe(0);
  });

  it('offers only providers with keys, and refuses the others', async () => {
    const key = env.PAYPAL_CLIENT_SECRET;
    env.PAYPAL_CLIENT_SECRET = undefined;
    const res = await as(w, 'member').get('/api/plus');
    expect(res.body.providers.map((p: { id: string }) => p.id)).toEqual(['payos', 'vnpay']);
    expect((await buy({ plan: 'month', provider: 'paypal' })).status).toBe(400);
    env.PAYPAL_CLIENT_SECRET = key;
  });

  it("does not show or check someone else's order", async () => {
    const o = await make('payos');
    const res = await as(w, 'outsider').post(`/api/plus/orders/${String(o._id)}/check`);
    expect(res.status).toBe(404);
    expect((await as(w, 'outsider').get('/api/plus/orders')).body.orders).toEqual([]);
    expect((await as(w, 'member').get('/api/plus/orders')).body.orders).toHaveLength(1);
    expect(calls).toHaveLength(0);
  });

  it('ignores a late "cancelled" for an order already paid', async () => {
    const o = await make('payos');
    await payosHook(o);
    await applyState(await fresh(o), { state: 'cancelled' });
    expect((await fresh(o)).status).toBe('paid');
  });
});
