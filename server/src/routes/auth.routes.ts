import { validateIds } from '../middleware/validateIds';
import { Router } from 'express';
import {
  register,
  verifyRegistration,
  resendRegistrationOtp,
  login,
  logout,
  refreshToken,
  getMe,
  listSessions,
  revokeSession,
  revokeOtherSessions,
  forgotPassword,
  verifyOtp,
  resetPassword,
  requestDeleteAccount,
  confirmDeleteAccount,
} from '../controllers/auth.controller';
import { authenticate } from '../middleware/auth.middleware';
import {
  disableTwoFactor,
  enableTwoFactor,
  loginWithTwoFactor,
  regenerateBackupCodes,
  setupTwoFactor,
  twoFactorStatus,
} from '../controllers/twoFactor.controller';

const router = validateIds(Router());

router.post('/register', register);
router.post('/register/verify', verifyRegistration);
router.post('/register/resend-otp', resendRegistrationOtp);
router.post('/login', login);
router.post('/logout', authenticate, logout);
router.post('/refresh-token', refreshToken);
router.get('/me', authenticate, getMe);
router.get('/sessions', authenticate, listSessions);
router.get('/2fa', authenticate, twoFactorStatus);
router.post('/2fa/setup', authenticate, setupTwoFactor);
router.post('/2fa/enable', authenticate, enableTwoFactor);
router.post('/2fa/disable', authenticate, disableTwoFactor);
router.post('/2fa/backup-codes', authenticate, regenerateBackupCodes);
router.post('/2fa/login', loginWithTwoFactor);
router.delete('/sessions/:sessionId', authenticate, revokeSession);
router.delete('/sessions', authenticate, revokeOtherSessions);
router.post('/forgot-password', forgotPassword);
router.post('/verify-otp', verifyOtp);
router.post('/reset-password', resetPassword);
router.post('/delete-account/request', authenticate, requestDeleteAccount);
router.post('/delete-account/confirm', authenticate, confirmDeleteAccount);

export default router;
