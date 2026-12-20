import crypto from 'crypto';
import { env } from '../../config/env';
import { callJson, GatewayError, returnUrl, type Gateway, type PaymentState } from './gateway';

/** VNPAY: ATM and international cards, QR. https://sandbox.vnpayment.vn/apis/docs/thanh-toan-pay/pay.html */
const SANDBOX_PAY = 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html';
const SANDBOX_API = 'https://sandbox.vnpayment.vn/merchant_webapi/api/transaction';
const payUrl = () => (env.PAYMENT_SANDBOX ? SANDBOX_PAY : env.VNPAY_PAY_URL);
const apiUrl = () => (env.PAYMENT_SANDBOX ? SANDBOX_API : env.VNPAY_API_URL);

const hmac = (text: string) => crypto.createHmac('sha512', env.VNPAY_HASH_SECRET!).update(text, 'utf8').digest('hex');

/** The signed query: keys sorted, values form-encoded (space becomes +), empty ones left out. */
export function vnpayQuery(params: Record<string, string>): string {
  const sorted = Object.entries(params)
    .filter(([, v]) => v !== '')
    .sort(([a], [b]) => (a < b ? -1 : 1));
  return new URLSearchParams(sorted).toString();
}
export const signVnpay = (params: Record<string, string>): string => hmac(vnpayQuery(params));

/** yyyyMMddHHmmss in Vietnam time (GMT+7, no daylight saving) */
export const vnTime = (d: Date): string =>
  new Date(d.getTime() + 7 * 3600_000).toISOString().replace(/\D/g, '').slice(0, 14);

export const vnpay: Gateway = {
  currency: 'VND',
  minutes: 30,
  enabled: () => !!(env.VNPAY_TMN_CODE && env.VNPAY_HASH_SECRET && payUrl() && apiUrl()),

  async create(order, ip) {
    const params = {
      vnp_Version: '2.1.0',
      vnp_Command: 'pay',
      vnp_TmnCode: env.VNPAY_TMN_CODE!,
      vnp_Amount: String(order.amount * 100),
      vnp_CreateDate: vnTime(order.createdAt),
      vnp_CurrCode: 'VND',
      // 7 to 45 characters, so "::1" (a local request) is not accepted
      vnp_IpAddr: ip.length >= 7 ? ip : '127.0.0.1',
      vnp_Locale: 'vn',
      vnp_OrderInfo: `Camp Plus ${order.code}`,
      vnp_OrderType: 'other',
      vnp_ReturnUrl: returnUrl(order),
      vnp_ExpireDate: vnTime(order.expiresAt),
      vnp_TxnRef: String(order.code),
    };
    const query = vnpayQuery(params);
    return { url: `${payUrl()}?${query}&vnp_SecureHash=${hmac(query)}` };
  },

  /** "querydr": VNPAY's own record of the transaction. */
  async check(order): Promise<PaymentState> {
    const q = {
      vnp_RequestId: crypto.randomBytes(16).toString('hex'),
      vnp_Version: '2.1.0',
      vnp_Command: 'querydr',
      vnp_TmnCode: env.VNPAY_TMN_CODE!,
      vnp_TxnRef: String(order.code),
      vnp_TransactionDate: vnTime(order.createdAt),
      vnp_CreateDate: vnTime(new Date()),
      vnp_IpAddr: '127.0.0.1',
      vnp_OrderInfo: `Query ${order.code}`,
    };
    // the fields above are in the order VNPAY signs them
    const res = await callJson<Record<string, string | undefined>>(apiUrl()!, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...q, vnp_SecureHash: hmac(Object.values(q).join('|')) }),
    });
    if (res.vnp_ResponseCode === '91') return { state: 'unpaid' }; // the payment page was never opened
    if (res.vnp_ResponseCode !== '00') {
      throw new GatewayError(`VNPAY query: ${res.vnp_ResponseCode} ${res.vnp_Message}`, 200, res);
    }
    // a refund shows as its own transaction type; the owner marks refunds by hand (docs/payments.md)
    if (res.vnp_TransactionType && res.vnp_TransactionType !== '01') return { state: 'processing' };
    return vnpayState(res.vnp_TransactionStatus, Number(res.vnp_Amount) / 100, res.vnp_TransactionNo);
  },
};

/** Meaning of vnp_TransactionStatus, the same in the IPN and in querydr. */
export function vnpayState(status: string | undefined, amount: number, ref?: string): PaymentState {
  if (status === '00') return { state: 'paid', amount, currency: 'VND', ref };
  if (status === '01') return { state: 'unpaid' };
  if (status === '02') return { state: 'cancelled' };
  return { state: 'review', note: `VNPAY transaction status ${status ?? '(none)'}` };
}
