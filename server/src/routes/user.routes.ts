import { validateIds } from '../middleware/validateIds';
import { Router } from 'express';
import {
  updateProfile,
  updatePassword,
  toggleMuteServer,
  getMutedServers,
  updatePrivacySettings,
  updateNotificationSettings,
} from '../controllers/user.controller';
import { authenticate } from '../middleware/auth.middleware';
import { blockUser, getBlocked, unblockUser } from '../controllers/block.controller';

const router = validateIds(Router());
router.use(authenticate);

router.put('/me', updateProfile);
router.put('/me/password', updatePassword);
router.get('/me/muted-servers', getMutedServers);
router.patch('/me/muted-servers/:serverId', toggleMuteServer);
router.patch('/me/privacy', updatePrivacySettings);
router.patch('/me/notifications', updateNotificationSettings);
router.get('/me/blocks', getBlocked);
router.put('/me/blocks/:userId', blockUser);
router.delete('/me/blocks/:userId', unblockUser);

export default router;
