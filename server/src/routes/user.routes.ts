import { validateIds } from '../middleware/validateIds';
import { exportMyData } from '../controllers/export.controller';
import { Router } from 'express';
import {
  updateProfile,
  updatePassword,
  toggleMuteServer,
  getMutedServers,
  updatePrivacySettings,
  updateNotificationPrefs,
  updateNotificationSettings,
} from '../controllers/user.controller';
import { authenticate } from '../middleware/auth.middleware';
import { blockUser, getBlocked, unblockUser } from '../controllers/block.controller';
import { acceptTerms, getTermsStatus } from '../controllers/legal.controller';
import { getBadges } from '../controllers/plus.controller';

const router = validateIds(Router());
router.use(authenticate);

router.put('/me', updateProfile);
router.get('/me/terms', getTermsStatus);
router.post('/me/terms', acceptTerms);
router.put('/me/password', updatePassword);
router.get('/me/muted-servers', getMutedServers);
router.patch('/me/muted-servers/:serverId', toggleMuteServer);
router.patch('/me/privacy', updatePrivacySettings);
router.patch('/me/notifications', updateNotificationSettings);
router.patch('/me/notification-prefs', updateNotificationPrefs);
router.get('/me/export', exportMyData);
router.get('/me/blocks', getBlocked);
router.put('/me/blocks/:userId', blockUser);
router.delete('/me/blocks/:userId', unblockUser);
router.get('/:userId/badges', getBadges);

export default router;
