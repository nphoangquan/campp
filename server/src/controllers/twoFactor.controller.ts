import { Request, Response } from 'express';
import QRCode from 'qrcode';
import { User } from '../models/User';
import {
  BACKUP_CODE_COUNT,
  findBackupCode,
  newBackupCodes,
  newSecret,
  otpauthUrl,
  verifyTicket,
  verifyTotp,
} from '../utils/twoFactor';
import { startSession, SESSION_TTL_MS } from '../utils/sessions';
import { clearTries, takeTry, TOO_MANY_TRIES } from '../utils/tries';

const SECRET_FIELDS = '+twoFactorSecret +twoFactorPendingSecret +twoFactorBackupCodes +twoFactorLastStep';

const MAX_TRIES = 10;

const refreshCookie = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'strict' as const,
  maxAge: SESSION_TTL_MS,
};

/** Step 1 of turning it on: a new secret (kept pending until a code proves the app has it). */
export async function setupTwoFactor(req: Request, res: Response): Promise<void> {
  try {
    const user = await User.findById(req.user!.userId).select(SECRET_FIELDS);
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    if (user.twoFactorEnabled) {
      res.status(400).json({ error: 'Two-factor authentication is already on' });
      return;
    }
    const secret = newSecret();
    user.twoFactorPendingSecret = secret;
    await user.save();
    const url = otpauthUrl(user.email, secret);
    res.json({ secret, otpauthUrl: url, qr: await QRCode.toDataURL(url, { margin: 1, width: 220 }) });
  } catch (error) {
    console.error('2FA setup error:', error);
    res.status(500).json({ error: 'Failed to start two-factor setup' });
  }
}

/** Step 2: the first code from the app turns it on and returns the backup codes (shown once). */
export async function enableTwoFactor(req: Request, res: Response): Promise<void> {
  try {
    const user = await User.findById(req.user!.userId).select(SECRET_FIELDS);
    if (!user?.twoFactorPendingSecret) {
      res.status(400).json({ error: 'Start the setup again' });
      return;
    }
    const step = verifyTotp(String(req.body?.code ?? ''), user.twoFactorPendingSecret);
    if (step === null) {
      res.status(400).json({ error: "That code didn't match. Check the time on your phone and try the newest code." });
      return;
    }
    const codes = newBackupCodes();
    user.twoFactorSecret = user.twoFactorPendingSecret;
    user.twoFactorPendingSecret = undefined;
    user.twoFactorEnabled = true;
    user.twoFactorBackupCodes = codes.hashed;
    user.twoFactorLastStep = step;
    await user.save();
    res.json({ backupCodes: codes.plain });
  } catch (error) {
    console.error('2FA enable error:', error);
    res.status(500).json({ error: 'Failed to turn on two-factor authentication' });
  }
}

/** Checks a TOTP or backup code for this user and records its use. */
async function useCode(userId: string, code: string): Promise<'ok' | 'bad' | 'off' | 'locked'> {
  const user = await User.findById(userId).select(SECRET_FIELDS);
  if (!user?.twoFactorEnabled || !user.twoFactorSecret) return 'off';
  const key = `2fa:${userId}`;
  if (!(await takeTry(key, MAX_TRIES))) return 'locked';
  const step = verifyTotp(code, user.twoFactorSecret, user.twoFactorLastStep ?? -1);
  if (step !== null) {
    // only if no one else used a code meanwhile: the same code sent twice at once signs in once
    const used = await User.updateOne(
      { _id: userId, twoFactorLastStep: user.twoFactorLastStep ?? null },
      { $set: { twoFactorLastStep: step } }
    );
    if (!used.modifiedCount) return 'bad';
    await clearTries(key);
    return 'ok';
  }
  const i = findBackupCode(code, user.twoFactorBackupCodes ?? []);
  if (i >= 0) {
    // each backup code works once, also when sent twice at once
    const spent = user.twoFactorBackupCodes![i];
    const used = await User.updateOne(
      { _id: userId, twoFactorBackupCodes: spent },
      { $pull: { twoFactorBackupCodes: spent } }
    );
    if (!used.modifiedCount) return 'bad';
    await clearTries(key);
    return 'ok';
  }
  return 'bad';
}

/** Turning it off needs a current code (or a backup code). */
export async function disableTwoFactor(req: Request, res: Response): Promise<void> {
  try {
    const result = await useCode(req.user!.userId, String(req.body?.code ?? ''));
    if (result === 'locked') {
      res.status(429).json({ error: TOO_MANY_TRIES });
      return;
    }
    if (result === 'off') {
      res.status(400).json({ error: 'Two-factor authentication is already off' });
      return;
    }
    if (result === 'bad') {
      res.status(400).json({ error: "That code didn't match" });
      return;
    }
    await User.updateOne(
      { _id: req.user!.userId },
      {
        twoFactorEnabled: false,
        $unset: { twoFactorSecret: 1, twoFactorPendingSecret: 1, twoFactorBackupCodes: 1, twoFactorLastStep: 1 },
      }
    );
    res.json({ ok: true });
  } catch (error) {
    console.error('2FA disable error:', error);
    res.status(500).json({ error: 'Failed to turn off two-factor authentication' });
  }
}

/** New backup codes (the old ones stop working); needs a current code. */
export async function regenerateBackupCodes(req: Request, res: Response): Promise<void> {
  try {
    const result = await useCode(req.user!.userId, String(req.body?.code ?? ''));
    if (result === 'locked') {
      res.status(429).json({ error: TOO_MANY_TRIES });
      return;
    }
    if (result !== 'ok') {
      res.status(400).json({ error: result === 'off' ? 'Two-factor authentication is off' : "That code didn't match" });
      return;
    }
    const codes = newBackupCodes();
    await User.updateOne({ _id: req.user!.userId }, { twoFactorBackupCodes: codes.hashed });
    res.json({ backupCodes: codes.plain });
  } catch (error) {
    console.error('2FA backup codes error:', error);
    res.status(500).json({ error: 'Failed to make new backup codes' });
  }
}

/** How many backup codes are left (for the settings card). */
export async function twoFactorStatus(req: Request, res: Response): Promise<void> {
  const user = await User.findById(req.user!.userId).select('+twoFactorBackupCodes twoFactorEnabled');
  res.json({
    enabled: !!user?.twoFactorEnabled,
    backupCodesLeft: user?.twoFactorEnabled ? (user.twoFactorBackupCodes?.length ?? 0) : 0,
    backupCodesTotal: BACKUP_CODE_COUNT,
  });
}

/** Second half of signing in: the ticket from /login plus a code. */
export async function loginWithTwoFactor(req: Request, res: Response): Promise<void> {
  const userId = verifyTicket(String(req.body?.ticket ?? ''));
  if (!userId) {
    res.status(401).json({ error: 'That sign-in took too long. Enter your password again.' });
    return;
  }
  try {
    const result = await useCode(userId, String(req.body?.code ?? ''));
    if (result === 'locked') {
      res.status(429).json({ error: TOO_MANY_TRIES });
      return;
    }
    if (result === 'bad') {
      res.status(400).json({ error: "That code didn't match. Try the newest one from your app, or a backup code." });
      return;
    }
    const user = await User.findById(userId);
    if (!user) {
      res.status(401).json({ error: 'Enter your password again.' });
      return;
    }
    const { accessToken, refreshToken } = await startSession(req, user);
    const userObj = user.toJSON();
    if (!userObj.mutedServers) userObj.mutedServers = [];
    res.cookie('refreshToken', refreshToken, refreshCookie);
    res.json({ accessToken, user: userObj });
  } catch (error) {
    console.error('2FA login error:', error);
    res.status(500).json({ error: 'Sign-in failed, please try again' });
  }
}
