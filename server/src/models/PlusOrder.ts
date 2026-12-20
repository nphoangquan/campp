import mongoose, { Document, Schema } from 'mongoose';
import type { PayCurrency, PlusPlan } from '../config/plus';

export type PayProvider = 'payos' | 'vnpay' | 'paypal';
/**
 * pending    → waiting for the person to pay
 * processing → the provider has (part of) the money but hasn't finished
 * paid       → paid in full; `creditedAt` says the days were added
 * cancelled / expired → not paid. Money that still arrives later is credited all the same.
 * refunded   → money returned, the days were taken back
 * review     → money arrived but something doesn't add up: a person has to look (docs/payments.md)
 */
export type PlusOrderStatus = 'pending' | 'processing' | 'paid' | 'cancelled' | 'expired' | 'refunded' | 'review';

export interface IPlusOrder extends Document {
  userId: mongoose.Types.ObjectId;
  /** Order number, shown to people and sent to the providers (payOS needs an integer) */
  code: number;
  plan: PlusPlan;
  days: number;
  provider: PayProvider;
  /** Smallest unit: đồng, or US cents */
  amount: number;
  currency: PayCurrency;
  status: PlusOrderStatus;
  /** Where the person pays */
  checkoutUrl?: string;
  /** The provider's own id for the order (payOS link id, PayPal order id) */
  providerRef?: string;
  /** The payment itself (bank reference, VNPAY transaction number, PayPal capture id) */
  paymentRef?: string;
  expiresAt: Date;
  paidAt?: Date;
  creditedAt?: Date;
  /** Why it needs a person (status review) */
  note?: string;
  /** Last time a page asked the provider about it */
  checkedAt?: Date;
  /** When the server looks at it again by itself; unset once nothing is left to do */
  nextCheckAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const plusOrderSchema = new Schema<IPlusOrder>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    code: { type: Number, required: true, unique: true },
    plan: { type: String, enum: ['month', 'year'], required: true },
    days: { type: Number, required: true },
    provider: { type: String, enum: ['payos', 'vnpay', 'paypal'], required: true },
    amount: { type: Number, required: true },
    currency: { type: String, enum: ['VND', 'USD'], required: true },
    status: {
      type: String,
      enum: ['pending', 'processing', 'paid', 'cancelled', 'expired', 'refunded', 'review'],
      default: 'pending',
    },
    checkoutUrl: String,
    providerRef: String,
    paymentRef: { type: String, index: { sparse: true } },
    expiresAt: { type: Date, required: true },
    paidAt: Date,
    creditedAt: Date,
    note: String,
    checkedAt: Date,
    nextCheckAt: { type: Date, index: { sparse: true } },
  },
  { timestamps: true }
);
plusOrderSchema.index({ userId: 1, createdAt: -1 });

export const PlusOrder = mongoose.model<IPlusOrder>('PlusOrder', plusOrderSchema);
