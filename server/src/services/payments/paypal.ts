import { env } from '../../config/env';
import { callJson, GatewayError, returnUrl, type Gateway, type PaymentState } from './gateway';

/** PayPal Orders v2: PayPal balance and cards, in US dollars. https://developer.paypal.com/docs/api/orders/v2/ */
const base = () => (env.PAYMENT_SANDBOX ? 'https://api-m.sandbox.paypal.com' : 'https://api-m.paypal.com');

let token: { value: string; until: number; for: string } | null = null;
async function accessToken(): Promise<string> {
  const key = `${base()} ${env.PAYPAL_CLIENT_ID}`;
  if (token && token.for === key && token.until > Date.now()) return token.value;
  const res = await callJson<{ access_token: string; expires_in: number }>(`${base()}/v1/oauth2/token`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${env.PAYPAL_CLIENT_ID}:${env.PAYPAL_CLIENT_SECRET}`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
  });
  token = { value: res.access_token, until: Date.now() + (res.expires_in - 60) * 1000, for: key };
  return token.value;
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  try {
    return await callJson<T>(`${base()}${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await accessToken()}`, ...init.headers },
    });
  } catch (err) {
    if (err instanceof GatewayError && err.status === 401) token = null;
    throw err;
  }
}

interface PaypalOrder {
  id: string;
  status: string;
  links?: { rel: string; href: string }[];
  purchase_units?: {
    payments?: {
      captures?: { id: string; status: string; amount: { currency_code: string; value: string } }[];
    };
  }[];
}

const issueOf = (err: unknown): string | undefined =>
  err instanceof GatewayError
    ? (err.body as { details?: { issue?: string }[] } | null)?.details?.[0]?.issue
    : undefined;

export const paypal: Gateway = {
  currency: 'USD',
  // PayPal closes an unpaid order after 3 hours
  minutes: 180,
  enabled: () => !!(env.PAYPAL_CLIENT_ID && env.PAYPAL_CLIENT_SECRET),

  async create(order) {
    const res = await call<PaypalOrder>('/v2/checkout/orders', {
      method: 'POST',
      headers: { 'PayPal-Request-Id': String(order._id) },
      body: JSON.stringify({
        intent: 'CAPTURE',
        purchase_units: [
          {
            custom_id: String(order._id),
            invoice_id: `CAMP-${order.code}`,
            description: `Camp Plus, ${order.days} days`,
            amount: { currency_code: 'USD', value: (order.amount / 100).toFixed(2) },
          },
        ],
        payment_source: {
          paypal: {
            experience_context: {
              brand_name: 'Camp',
              user_action: 'PAY_NOW',
              shipping_preference: 'NO_SHIPPING',
              return_url: returnUrl(order),
              cancel_url: returnUrl(order),
            },
          },
        },
      }),
    });
    const url = res.links?.find((l) => l.rel === 'payer-action' || l.rel === 'approve')?.href;
    if (!url) throw new GatewayError('PayPal gave no payment page', 200, res);
    return { url, ref: res.id };
  },

  /** An approved order is captured here: that is the moment PayPal takes the money. */
  async check(order): Promise<PaymentState> {
    const path = `/v2/checkout/orders/${order.providerRef}`;
    let found: PaypalOrder;
    try {
      found = await call<PaypalOrder>(path);
    } catch (err) {
      // PayPal forgets orders nobody paid
      if (err instanceof GatewayError && err.status === 404) return { state: 'unpaid' };
      throw err;
    }
    if (found.status === 'APPROVED') {
      // given up on (the card was refused): taking the money later could charge them twice
      if (order.status === 'cancelled') return { state: 'cancelled' };
      try {
        found = await call<PaypalOrder>(`${path}/capture`, {
          method: 'POST',
          headers: { Prefer: 'return=representation' },
          body: '{}',
        });
      } catch (err) {
        const issue = issueOf(err);
        // another check got there first: PayPal takes the money only once per order
        if (issue === 'ORDER_ALREADY_CAPTURED') found = await call<PaypalOrder>(path);
        // the card was refused: close the order, so they are told at once and can start again
        else if (issue === 'INSTRUMENT_DECLINED') return { state: 'cancelled' };
        else throw err;
      }
    }
    if (found.status === 'VOIDED') return { state: 'cancelled' };
    const capture = found.purchase_units?.[0]?.payments?.captures?.[0];
    if (!capture) return { state: 'unpaid' };
    switch (capture.status) {
      case 'COMPLETED':
      case 'PARTIALLY_REFUNDED':
        return {
          state: 'paid',
          amount: Math.round(Number(capture.amount.value) * 100),
          currency: capture.amount.currency_code,
          ref: capture.id,
        };
      case 'PENDING':
        return { state: 'processing' };
      case 'REFUNDED':
        return { state: 'refunded' };
      default: // DECLINED, FAILED
        return { state: 'cancelled' };
    }
  },
};
