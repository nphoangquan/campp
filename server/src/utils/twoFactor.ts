import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { authenticator } from 'otplib';
import { env } from '../config/env';

/**
 * Two-factor sign-in with an authenticator app (TOTP, 30 s codes) plus one-time backup codes.
 * Codes from one step before or after are accepted (clock drift); a code can't be used twice.
 */
authenticator.options = { window: 1, step: 30, digits: 6 };

export const ISSUER = 'Camp';
export const BACKUP_CODE_COUNT = 10;

export const newSecret = (): string => authenticator.generateSecret();
export const otpauthUrl = (account: string, secret: string): string => authenticator.keyuri(account, ISSUER, secret);

/**
 * The time step a valid code belongs to, or null. Passing the last step this account used turns
 * away a replay of the same (or an older) code.
 */
export function verifyTotp(code: string, secret: string, lastStep = -1): number | null {
  const clean = code.replace(/\s/g, '');
  if (!/^\d{6}$/.test(clean)) return null;
  const delta = authenticator.checkDelta(clean, secret);
  if (delta === null) return null;
  const step = Math.floor(Date.now() / 1000 / 30) + delta;
  return step > lastStep ? step : null;
}

const hashCode = (code: string) =>
  crypto.createHash('sha256').update(code.replace(/[\s-]/g, '').toLowerCase()).digest('hex');

/** Ten codes like "4f9k-2m7q"; only their hashes are stored. */
export function newBackupCodes(): { plain: string[]; hashed: string[] } {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  const plain = Array.from({ length: BACKUP_CODE_COUNT }, () => {
    const chars = Array.from(crypto.randomBytes(8), (b) => alphabet[b % alphabet.length]).join('');
    return `${chars.slice(0, 4)}-${chars.slice(4)}`;
  });
  return { plain, hashed: plain.map(hashCode) };
}

/** Index of the matching unused backup code, or -1. */
export const findBackupCode = (code: string, hashed: string[]): number => hashed.indexOf(hashCode(code));

/**
 * The short-lived ticket between "password OK" and "code OK". Signed with its own key so it can
 * never pass as an access token (which would skip the code).
 */
const ticketKey = () => `${env.JWT_ACCESS_SECRET}:two-factor-ticket`;
export const signTicket = (userId: string): string =>
  jwt.sign({ userId, purpose: '2fa' }, ticketKey(), { expiresIn: '5m' });
export function verifyTicket(ticket: string): string | null {
  try {
    const p = jwt.verify(ticket, ticketKey()) as { userId?: string; purpose?: string };
    return p.purpose === '2fa' && p.userId ? p.userId : null;
  } catch {
    return null;
  }
}
