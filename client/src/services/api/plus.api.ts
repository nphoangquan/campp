import apiClient from './client';

export type PlusPlanId = 'month' | 'year';
export type PayProviderId = 'payos' | 'vnpay' | 'paypal';
export type PayCurrency = 'VND' | 'USD';
export type PlusOrderStatus = 'pending' | 'processing' | 'paid' | 'cancelled' | 'expired' | 'refunded' | 'review';

export interface PlusInfo {
  /** Prices in the smallest unit: đồng, or US cents */
  plans: { id: PlusPlanId; days: number; price: Record<PayCurrency, number> }[];
  /** Ways to pay that are set up on the server; empty while buying isn't open */
  providers: { id: PayProviderId; currency: PayCurrency }[];
  sandbox: boolean;
}

export interface PlusOrder {
  _id: string;
  code: number;
  plan: PlusPlanId;
  days: number;
  provider: PayProviderId;
  amount: number;
  currency: PayCurrency;
  status: PlusOrderStatus;
  /** Set while the payment page can still be opened */
  checkoutUrl?: string;
  createdAt: string;
}

export const plusApi = {
  info: async (): Promise<PlusInfo> => (await apiClient.get<PlusInfo>('/plus')).data,
  orders: async (): Promise<PlusOrder[]> => (await apiClient.get<{ orders: PlusOrder[] }>('/plus/orders')).data.orders,
  buy: async (plan: PlusPlanId, provider: PayProviderId): Promise<{ order: PlusOrder; url: string }> =>
    (await apiClient.post<{ order: PlusOrder; url: string }>('/plus/orders', { plan, provider })).data,
  check: async (id: string): Promise<{ order: PlusOrder; plusUntil: string | null }> =>
    (await apiClient.post<{ order: PlusOrder; plusUntil: string | null }>(`/plus/orders/${id}/check`)).data,
};

/** 49.000đ or $2.49 */
export const formatPrice = (amount: number, currency: PayCurrency): string =>
  currency === 'VND' ? `${amount.toLocaleString('vi-VN')}đ` : `$${(amount / 100).toFixed(2)}`;
