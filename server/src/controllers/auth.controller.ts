import { Request, Response } from 'express';
import bcrypt from 'bcrypt';
import { EmailCode, hashCode, live, newCode, renewSignUpCode } from '../models/EmailCode';
import { User, usernameTaken } from '../models/User';
import { verifyRefreshToken } from '../utils/jwt';
import {
  registerSchema,
  loginSchema,
  forgotPasswordSchema,
  verifyOtpSchema,
  resetPasswordSchema,
} from '../validators/auth.validator';
import { sendOtpEmail } from '../utils/email';
import { endSessions, issueTokens, startSession, touchSession } from '../utils/sessions';
import { Session } from '../models/Session';
import { signTicket } from '../utils/twoFactor';
import { clearTries, isLocked, takeTry, TOO_MANY_TRIES } from '../utils/tries';
import { TERMS_VERSION } from '../config/legal';
import { deleteAccountData, ownedServerNames } from '../utils/accountDeletion';

const REFRESH_TOKEN_COOKIE = 'refreshToken';
const OTP_MAX_ATTEMPTS = 5;
const LOGIN_MAX_ATTEMPTS = 10;
const RESEND_COOLDOWN_MS = 60 * 1000;

// shortcut: in this process's memory, so a restart lets people ask again early; move to Redis with tries.ts
const resendStore = new Map<string, number>();

// forget what has run out, so made-up addresses can't fill the memory
setInterval(() => {
  const now = Date.now();
  for (const [k, at] of resendStore) if (now - at > RESEND_COOLDOWN_MS) resendStore.delete(k);
}, 60_000).unref();

const cookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'strict' as const,
  maxAge: 7 * 24 * 60 * 60 * 1000,
};

export async function register(req: Request, res: Response): Promise<void> {
  const result = registerSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: result.error.issues[0].message });
    return;
  }

  const { username, email, password, displayName } = result.data;
  const normalizedEmail = email.toLowerCase();

  try {
    const existingEmail = await User.findOne({ email: normalizedEmail });
    if (existingEmail) {
      res.status(409).json({ error: 'This email is already in use' });
      return;
    }

    const existingUsername = await usernameTaken(username);
    if (existingUsername) {
      res.status(409).json({ error: 'This username is already taken' });
      return;
    }

    if (isLocked(`reg:${normalizedEmail}`, OTP_MAX_ATTEMPTS)) {
      res.status(429).json({ error: TOO_MANY_TRIES });
      return;
    }
    const now = Date.now();
    const lastResend = resendStore.get(`reg:${normalizedEmail}`);
    if (lastResend != null && now - lastResend < RESEND_COOLDOWN_MS) {
      res.status(429).json({ error: 'Please wait before requesting another verification code.' });
      return;
    }

    const passwordHash = await bcrypt.hash(password, 12);
    const code = await newCode(`reg:${normalizedEmail}`, {
      username,
      passwordHash,
      displayName,
      termsAcceptedAt: new Date(now),
    });
    await sendOtpEmail(normalizedEmail, code, 'email-verify');
    resendStore.set(`reg:${normalizedEmail}`, now);

    res.status(200).json({ requiresVerification: true, email: normalizedEmail });
  } catch (error) {
    console.error('Register error:', error);
    res.status(500).json({ error: 'Registration failed, please try again' });
  }
}

export async function verifyRegistration(req: Request, res: Response): Promise<void> {
  const result = verifyOtpSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: result.error.issues[0].message });
    return;
  }
  const { email, code } = result.data;
  const normalizedEmail = email.toLowerCase();
  const otpKey = `reg:${normalizedEmail}`;

  try {
    const stored = await EmailCode.findOne(live(otpKey)).lean();
    if (!stored?.pending) {
      res.status(400).json({ error: 'Invalid or expired code. Please register again.' });
      return;
    }
    if (!takeTry(otpKey, OTP_MAX_ATTEMPTS)) {
      res.status(429).json({ error: TOO_MANY_TRIES });
      return;
    }
    if (stored.codeHash !== hashCode(otpKey, code)) {
      res.status(400).json({ error: 'Invalid code' });
      return;
    }
    const { pending } = stored;

    const existingEmail = await User.findOne({ email: normalizedEmail });
    if (existingEmail) {
      await EmailCode.deleteOne({ _id: otpKey });
      res.status(409).json({ error: 'This email is already in use' });
      return;
    }
    const existingUsername = await usernameTaken(pending.username);
    if (existingUsername) {
      await EmailCode.deleteOne({ _id: otpKey });
      res.status(409).json({ error: 'This username is already taken' });
      return;
    }

    const user = await User.create({
      username: pending.username,
      email: normalizedEmail,
      passwordHash: pending.passwordHash,
      displayName: pending.displayName,
      emailVerified: true,
      termsAcceptedVersion: TERMS_VERSION,
      termsAcceptedAt: pending.termsAcceptedAt,
    });

    await EmailCode.deleteOne({ _id: otpKey });
    clearTries(otpKey);

    const { accessToken, refreshToken } = await startSession(req, user);

    const userObj = user.toJSON();
    if (!userObj.mutedServers) userObj.mutedServers = [];
    res.cookie(REFRESH_TOKEN_COOKIE, refreshToken, cookieOptions);
    res.status(201).json({ accessToken, user: userObj });
  } catch (error) {
    console.error('VerifyRegistration error:', error);
    res.status(500).json({ error: 'Registration failed, please try again' });
  }
}

export async function resendRegistrationOtp(req: Request, res: Response): Promise<void> {
  const result = forgotPasswordSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: result.error.issues[0].message });
    return;
  }
  const normalizedEmail = result.data.email.toLowerCase();
  if (isLocked(`reg:${normalizedEmail}`, OTP_MAX_ATTEMPTS)) {
    res.status(429).json({ error: TOO_MANY_TRIES });
    return;
  }
  const now = Date.now();
  const lastResend = resendStore.get(`reg:${normalizedEmail}`);
  if (lastResend != null && now - lastResend < RESEND_COOLDOWN_MS) {
    res.status(429).json({ error: 'Please wait before requesting another code.' });
    return;
  }
  const code = await renewSignUpCode(`reg:${normalizedEmail}`);
  if (!code) {
    res.status(400).json({ error: 'No pending registration. Please register again.' });
    return;
  }
  await sendOtpEmail(normalizedEmail, code, 'email-verify');
  resendStore.set(`reg:${normalizedEmail}`, now);
  res.json({ message: 'Verification code resent' });
}

export async function login(req: Request, res: Response): Promise<void> {
  const result = loginSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: result.error.issues[0].message });
    return;
  }

  const { email, password } = result.data;

  try {
    const user = await User.findOne({ email });
    // Someone else guessing must not lock the owner out: an address they are already signed in
    // from has tries of its own.
    const key = `login:${email.toLowerCase()}`;
    const ownKey = `${key}:${req.ip}`;
    if (
      !takeTry(key, LOGIN_MAX_ATTEMPTS) &&
      !(user && (await Session.exists({ userId: user._id, ip: req.ip })) && takeTry(ownKey, LOGIN_MAX_ATTEMPTS))
    ) {
      res.status(429).json({ error: 'Too many wrong tries. Wait 15 minutes, or reset your password to sign in now.' });
      return;
    }
    if (!user) {
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }

    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }

    clearTries(key);
    clearTries(ownKey);

    // Password checks out; with two-factor on, the code comes next (POST /auth/2fa/login)
    if (user.twoFactorEnabled) {
      res.json({ twoFactorRequired: true, ticket: signTicket(user._id.toString()) });
      return;
    }

    const { accessToken, refreshToken } = await startSession(req, user);

    const userObj = user.toJSON();
    if (!userObj.mutedServers) userObj.mutedServers = [];
    res.cookie(REFRESH_TOKEN_COOKIE, refreshToken, cookieOptions);
    res.json({ accessToken, user: userObj });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Login failed, please try again' });
  }
}

export async function logout(req: Request, res: Response): Promise<void> {
  const userId = req.user?.userId;
  if (userId) {
    // This device's session ends with it (taken from the access token, or the refresh cookie), and
    // so do its other tabs; presence goes offline when the last connection closes.
    let sid = req.user?.sid;
    if (!sid) {
      try {
        sid = verifyRefreshToken(req.cookies?.[REFRESH_TOKEN_COOKIE] ?? '').sid;
      } catch {
        /* no usable cookie */
      }
    }
    if (sid) await endSessions(userId, { only: [sid] }).catch(() => null);
  }
  res.clearCookie(REFRESH_TOKEN_COOKIE);
  res.json({ message: 'Logged out successfully' });
}

export async function refreshToken(req: Request, res: Response): Promise<void> {
  const token = req.cookies[REFRESH_TOKEN_COOKIE];
  if (!token) {
    res.status(401).json({ error: 'No refresh token provided' });
    return;
  }

  let payload: ReturnType<typeof verifyRefreshToken>;
  try {
    payload = verifyRefreshToken(token);
  } catch {
    res.clearCookie(REFRESH_TOKEN_COOKIE);
    res.status(401).json({ error: 'Invalid refresh token' });
    return;
  }

  try {
    const user = await User.findById(payload.userId);
    if (!user) {
      res.status(401).json({ error: 'User not found' });
      return;
    }
    const currentVersion = user.tokenVersion ?? 0;
    if (payload.tokenVersion !== undefined && payload.tokenVersion !== currentVersion) {
      res.clearCookie(REFRESH_TOKEN_COOKIE);
      res.status(401).json({ error: 'Session invalidated. Please log in again.' });
      return;
    }

    const sid = await touchSession(req, payload.sid, user._id.toString());
    if (!sid) {
      res.clearCookie(REFRESH_TOKEN_COOKIE);
      res.status(401).json({ error: 'This device was signed out. Please log in again.' });
      return;
    }
    const { accessToken, refreshToken: newRefreshToken } = issueTokens(user, sid);

    res.cookie(REFRESH_TOKEN_COOKIE, newRefreshToken, cookieOptions);
    res.json({ accessToken });
  } catch (error) {
    // the database is busy, not the session over: the app keeps you signed in and tries again
    console.error('Refresh token error:', error);
    res.status(503).json({ error: 'Camp is busy right now. Try again in a moment.' });
  }
}

export async function getMe(req: Request, res: Response): Promise<void> {
  try {
    const user = await User.findById(req.user?.userId);
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    const userObj = user.toJSON();
    if (!userObj.mutedServers) userObj.mutedServers = [];
    res.json({ user: userObj });
  } catch (error) {
    console.error('GetMe error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
}

function ownsServersMessage(names: string[]): string {
  const list = names.length > 3 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(', ');
  const one = names.length === 1;
  return `You own ${one ? 'a server' : `${names.length} servers`} (${list}). Transfer ownership or delete ${one ? 'it' : 'them'} first.`;
}

export async function forgotPassword(req: Request, res: Response): Promise<void> {
  const result = forgotPasswordSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: result.error.issues[0].message });
    return;
  }
  const { email } = result.data;
  const normalizedEmail = email.toLowerCase();
  // Everything below answers the same, and as fast, whether or not the email has an account
  try {
    if (isLocked(normalizedEmail, OTP_MAX_ATTEMPTS)) {
      res.status(429).json({ error: TOO_MANY_TRIES });
      return;
    }
    const now = Date.now();
    const lastResend = resendStore.get(normalizedEmail);
    if (lastResend != null && now - lastResend < RESEND_COOLDOWN_MS) {
      res.status(429).json({ error: 'Please wait before requesting another OTP.' });
      return;
    }
    resendStore.set(normalizedEmail, now);
    const user = await User.findOne({ email: normalizedEmail });
    const code = await newCode(normalizedEmail); // saved either way, only sent when there is an account
    if (user) {
      sendOtpEmail(normalizedEmail, code, 'password-reset').catch((error) => {
        console.error('ForgotPassword email error:', error);
        resendStore.delete(normalizedEmail); // let them ask again right away
      });
    }
    res.status(200).json({ message: 'If an account exists with this email, you will receive an OTP shortly.' });
  } catch (error) {
    console.error('ForgotPassword error:', error);
    res.status(500).json({ error: 'Failed to send verification code' });
  }
}

export async function verifyOtp(req: Request, res: Response): Promise<void> {
  const result = verifyOtpSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: result.error.issues[0].message });
    return;
  }
  const { email, code } = result.data;
  const key = email.toLowerCase();
  if (!takeTry(key, OTP_MAX_ATTEMPTS)) {
    res.status(429).json({ error: TOO_MANY_TRIES });
    return;
  }
  // one answer for wrong, expired and never sent, so it doesn't tell which emails have an account
  const right = await EmailCode.updateOne({ ...live(key), codeHash: hashCode(key, code) }, { verified: true });
  if (!right.matchedCount) {
    res.status(400).json({ error: 'Invalid or expired code. Check the latest email, or request a new code.' });
    return;
  }
  clearTries(key);
  res.json({ verified: true });
}

export async function resetPassword(req: Request, res: Response): Promise<void> {
  const result = resetPasswordSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ error: result.error.issues[0].message });
    return;
  }
  const { email, code, newPassword } = result.data;
  const key = email.toLowerCase();
  try {
    // taken out before it is checked: one guess per code, however many are sent at once
    const stored = await EmailCode.findOneAndDelete(live(key)).lean();
    if (!stored?.verified || stored.codeHash !== hashCode(key, code)) {
      res.status(400).json({ error: 'Invalid or expired code. Please start again.' });
      return;
    }
    const user = await User.findOne({ email: key });
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    user.passwordHash = await bcrypt.hash(newPassword, 12);
    user.tokenVersion = (user.tokenVersion ?? 0) + 1;
    await user.save();
    await endSessions(user._id.toString()); // a reset password signs every device out
    clearTries(key);
    clearTries(`login:${key}`); // the way back in for someone locked out by another person's guesses
    res.clearCookie(REFRESH_TOKEN_COOKIE);
    res.json({ message: 'Password updated successfully' });
  } catch (error) {
    console.error('ResetPassword error:', error);
    res.status(500).json({ error: 'Failed to update password' });
  }
}

export async function requestDeleteAccount(req: Request, res: Response): Promise<void> {
  const userId = req.user?.userId;
  if (!userId) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }
  try {
    const user = await User.findById(userId);
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    const owned = await ownedServerNames(userId);
    if (owned.length) {
      res.status(409).json({ error: ownsServersMessage(owned), servers: owned });
      return;
    }
    const key = `del:${user.email}`;
    if (isLocked(key, OTP_MAX_ATTEMPTS)) {
      res.status(429).json({ error: TOO_MANY_TRIES });
      return;
    }
    const now = Date.now();
    const lastResend = resendStore.get(key);
    if (lastResend != null && now - lastResend < RESEND_COOLDOWN_MS) {
      res.status(429).json({ error: 'Please wait before requesting another code.' });
      return;
    }
    const code = await newCode(key);
    await sendOtpEmail(user.email, code, 'delete-account');
    resendStore.set(key, now);
    res.json({ message: 'Verification code sent to your email.' });
  } catch (error) {
    console.error('RequestDeleteAccount error:', error);
    res.status(500).json({ error: 'Failed to send verification code' });
  }
}

export async function confirmDeleteAccount(req: Request, res: Response): Promise<void> {
  const userId = req.user?.userId;
  if (!userId) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }
  const { code } = req.body;
  if (!code || typeof code !== 'string' || !/^\d{6}$/.test(code)) {
    res.status(400).json({ error: 'Invalid code format' });
    return;
  }
  try {
    const user = await User.findById(userId);
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    const key = `del:${user.email}`;
    const stored = await EmailCode.findOne(live(key)).lean();
    if (!stored) {
      res.status(400).json({ error: 'Invalid or expired code. Please request a new code.' });
      return;
    }
    if (!takeTry(key, OTP_MAX_ATTEMPTS)) {
      res.status(429).json({ error: TOO_MANY_TRIES });
      return;
    }
    if (stored.codeHash !== hashCode(key, code)) {
      res.status(400).json({ error: 'Invalid code' });
      return;
    }

    // checked again: a server could have been created or handed over since the code was sent
    const owned = await ownedServerNames(userId);
    if (owned.length) {
      res.status(409).json({ error: ownsServersMessage(owned), servers: owned });
      return;
    }

    await EmailCode.deleteOne({ _id: key });
    clearTries(key);

    await deleteAccountData(userId);
    res.clearCookie(REFRESH_TOKEN_COOKIE);
    res.json({ message: 'Account deleted successfully' });
  } catch (error) {
    console.error('ConfirmDeleteAccount error:', error);
    res.status(500).json({ error: 'Failed to delete account' });
  }
}

/** Signed-in devices, most recent first; the one making the request is marked current. */
export async function listSessions(req: Request, res: Response): Promise<void> {
  try {
    const sessions = await Session.find({ userId: req.user!.userId }).sort({ lastUsedAt: -1 }).lean();
    res.json({
      sessions: sessions.map((s) => ({
        _id: s._id,
        userAgent: s.userAgent,
        ip: s.ip,
        createdAt: s.createdAt,
        lastUsedAt: s.lastUsedAt,
        current: String(s._id) === req.user!.sid,
      })),
    });
  } catch (error) {
    console.error('List sessions error:', error);
    res.status(500).json({ error: 'Failed to load your devices' });
  }
}

/** Sign one device out (not this one: use Log out for that). */
export async function revokeSession(req: Request, res: Response): Promise<void> {
  const id = String(req.params.sessionId);
  if (id === req.user!.sid) {
    res.status(400).json({ error: 'Use Log out to sign out of this device' });
    return;
  }
  try {
    const n = await endSessions(req.user!.userId, { only: [id] });
    if (!n) {
      res.status(404).json({ error: 'That device is already signed out' });
      return;
    }
    res.json({ ok: true });
  } catch (error) {
    console.error('Revoke session error:', error);
    res.status(500).json({ error: 'Failed to sign that device out' });
  }
}

/** Sign out every other device. */
export async function revokeOtherSessions(req: Request, res: Response): Promise<void> {
  try {
    const n = await endSessions(req.user!.userId, { except: req.user!.sid });
    res.json({ ended: n });
  } catch (error) {
    console.error('Revoke sessions error:', error);
    res.status(500).json({ error: 'Failed to sign the other devices out' });
  }
}
