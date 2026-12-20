import crypto from 'crypto';
import mongoose, { Schema } from 'mongoose';
import { env } from '../config/env';

const EXPIRY_MS = 10 * 60 * 1000;

/** Sign-up details waiting for the code; the account is created only once it is entered. */
interface PendingSignUp {
  username: string;
  passwordHash: string;
  displayName: string;
  /** when they ticked the sign-up checkbox (config/legal.ts) */
  termsAcceptedAt: Date;
}

/** A code sent by email. In the database, not in memory, so a restart doesn't lose it. */
interface IEmailCode {
  /** what it is for: the email address alone (password reset), `reg:` or `del:` in front of it */
  _id: string;
  codeHash: string;
  /** password reset only: the code was entered, so a new password may follow */
  verified: boolean;
  pending?: PendingSignUp;
  /** MongoDB removes it some time after this passes (up to a minute late, so reads check it too) */
  expiresAt: Date;
}

const emailCodeSchema = new Schema<IEmailCode>({
  _id: { type: String, required: true },
  codeHash: { type: String, required: true },
  verified: { type: Boolean, default: false },
  pending: {
    type: new Schema<PendingSignUp>(
      { username: String, passwordHash: String, displayName: String, termsAcceptedAt: Date },
      { _id: false }
    ),
  },
  expiresAt: { type: Date, required: true },
});

emailCodeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const EmailCode = mongoose.model<IEmailCode>('EmailCode', emailCodeSchema);

/** Keyed with a server secret: six digits alone are quick to guess from a plain hash. */
export const hashCode = (key: string, code: string): string =>
  crypto.createHmac('sha256', `${env.JWT_ACCESS_SECRET}:email-code`).update(`${key}:${code}`).digest('hex');

const fresh = (key: string) => {
  const code = crypto.randomInt(100000, 999999).toString();
  return { code, set: { codeHash: hashCode(key, code), expiresAt: new Date(Date.now() + EXPIRY_MS) } };
};

/** Makes a code, replacing any earlier one for the same key, and returns it to be emailed. */
export async function newCode(key: string, pending?: PendingSignUp): Promise<string> {
  const { code, set } = fresh(key);
  await EmailCode.replaceOne({ _id: key }, { ...set, verified: false, pending }, { upsert: true });
  return code;
}

/** A new code for a sign-up still waiting, with 10 more minutes; null when there is none. */
export async function renewSignUpCode(key: string): Promise<string | null> {
  const { code, set } = fresh(key);
  const r = await EmailCode.updateOne({ ...live(key), pending: { $exists: true } }, { $set: set });
  return r.matchedCount ? code : null;
}

/** Filter for the code of a key while it is still good. */
export const live = (key: string) => ({ _id: key, expiresAt: { $gt: new Date() } });
