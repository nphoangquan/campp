import type { IPlusOrder } from '../../models/PlusOrder';
import type { PayCurrency } from '../../config/plus';
import { env } from '../../config/env';

/** What a provider says about an order. `amount` is what was really paid, in the order's unit. */
export type PaymentState =
  | { state: 'paid'; amount: number; currency: string; ref?: string }
  | { state: 'unpaid' | 'processing' | 'cancelled' | 'refunded' }
  | { state: 'review'; note: string };

export interface Gateway {
  currency: PayCurrency;
  /** How long the person has to pay */
  minutes: number;
  /** Whether its keys are set; a provider without keys is not offered */
  enabled(): boolean;
  /** Opens a payment for the order and returns where the person pays */
  create(order: IPlusOrder, ip: string): Promise<{ url: string; ref?: string }>;
  /** Asks the provider how the order stands. Throws when it can't tell. */
  check(order: IPlusOrder): Promise<PaymentState>;
}

/** Where the provider sends the person back to (client/src/pages/PlusReturnPage.tsx). */
export const returnUrl = (order: IPlusOrder): string =>
  `${env.CLIENT_URL.replace(/\/+$/, '')}/plus/return/${String(order._id)}`;

export class GatewayError extends Error {
  constructor(
    message: string,
    public status: number,
    public body: unknown
  ) {
    super(message);
  }
}

/** JSON request to a provider. Never waits more than 10 s; a non-2xx answer is a GatewayError. */
export async function callJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(10_000) });
  const body = (await res.json().catch(() => null)) as T | null;
  if (!res.ok || body === null) throw new GatewayError(`${new URL(url).host} answered ${res.status}`, res.status, body);
  return body;
}
