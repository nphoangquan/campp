import crypto from 'crypto';
import { env } from '../../config/env';
import { callJson, GatewayError, returnUrl, type Gateway, type PaymentState } from './gateway';

/** payOS: bank transfer by QR (VietQR). https://payos.vn/docs/api/ It has no sandbox. */
const API = 'https://api-merchant.payos.vn/v2/payment-requests';

const asText = (v: unknown): string => {
  if (v === null || v === undefined || v === 'null' || v === 'undefined') return '';
  return typeof v === 'object' ? JSON.stringify(v) : String(v);
};

/** payOS signature: HMAC-SHA256 of key=value pairs, keys sorted, not URL-encoded. */
export function signPayos(data: Record<string, unknown>, key: string): string {
  const text = Object.keys(data)
    .sort()
    .map((k) => `${k}=${asText(data[k])}`)
    .join('&');
  return crypto.createHmac('sha256', key).update(text).digest('hex');
}

/** Whether two hex signatures match, without leaking where they differ. */
export function sameSignature(a: string, b: unknown): boolean {
  if (typeof b !== 'string') return false;
  const x = Buffer.from(a.toLowerCase());
  const y = Buffer.from(b.toLowerCase());
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

const headers = () => ({
  'Content-Type': 'application/json',
  'x-client-id': env.PAYOS_CLIENT_ID!,
  'x-api-key': env.PAYOS_API_KEY!,
});

interface Answer<T> {
  code: string;
  desc: string;
  data: T | null;
}

async function call<T>(url: string, init: RequestInit = {}): Promise<T> {
  const res = await callJson<Answer<T>>(url, { ...init, headers: headers() });
  // payOS also reports problems with HTTP 200 and a code other than "00"
  if (res.code !== '00' || !res.data) throw new GatewayError(`payOS: ${res.code} ${res.desc}`, 200, res);
  return res.data;
}

export const payos: Gateway = {
  currency: 'VND',
  minutes: 30,
  enabled: () => !!(env.PAYOS_CLIENT_ID && env.PAYOS_API_KEY && env.PAYOS_CHECKSUM_KEY),

  async create(order) {
    const signed = {
      amount: order.amount,
      cancelUrl: returnUrl(order),
      // shown on the transfer; banks not linked through payOS allow 9 characters
      description: `CP${String(order.code).slice(-7)}`,
      orderCode: order.code,
      returnUrl: returnUrl(order),
    };
    const link = await call<{ checkoutUrl: string; paymentLinkId: string }>(API, {
      method: 'POST',
      body: JSON.stringify({
        ...signed,
        expiredAt: Math.floor(order.expiresAt.getTime() / 1000),
        signature: signPayos(signed, env.PAYOS_CHECKSUM_KEY!),
      }),
    });
    return { url: link.checkoutUrl, ref: link.paymentLinkId };
  },

  async check(order): Promise<PaymentState> {
    const link = await call<{
      status: string;
      amountPaid?: number;
      transactions?: { reference?: string }[];
    }>(`${API}/${order.code}`);
    const got = link.amountPaid ?? 0;
    if (link.status === 'PAID') {
      return { state: 'paid', amount: got, currency: 'VND', ref: link.transactions?.[0]?.reference };
    }
    const closed = ['CANCELLED', 'EXPIRED', 'FAILED'].includes(link.status);
    if (got > 0) {
      return closed
        ? { state: 'review', note: `Paid ${got} of ${order.amount} VND, then the payment closed` }
        : { state: 'processing' };
    }
    return { state: closed ? 'cancelled' : 'unpaid' };
  },
};
