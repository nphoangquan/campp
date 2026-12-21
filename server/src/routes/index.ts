import { validateIds } from '../middleware/validateIds';
import { getIceServers } from '../controllers/voice.controller';
import {
  createWebhook,
  deleteWebhook,
  executeWebhook,
  listWebhooks,
  updateWebhook,
} from '../controllers/webhook.controller';
import {
  deleteServerTemplate,
  getServerTemplate,
  previewTemplate,
  saveServerTemplate,
} from '../controllers/template.controller';
import { bulkMembers, listMembers, pruneMembers } from '../controllers/members.controller';
import { getInsights } from '../controllers/insights.controller';
import { Router } from 'express';
import authRoutes from './auth.routes';
import userRoutes from './user.routes';
import serverRoutes from './server.routes';
import messageRoutes from './message.routes';
import uploadRoutes from './upload.routes';
import mediaRoutes from './media.routes';
import emojiRoutes from './emoji.routes';
import { payRoutes, plusRoutes } from './plus.routes';
import roleRoutes from './role.routes';
import moderationRoutes from './moderation.routes';
import friendRoutes from './friend.routes';
import dmRoutes from './dm.routes';
import notificationRoutes from './notification.routes';
import linkPreviewRoutes from './linkPreview.routes';
import inviteRoutes from './invite.routes';
import pushRoutes from './push.routes';
import { createReport, listReports, openReportCount, updateReport } from '../controllers/report.controller';
import { browse, joinFromDiscovery, listCategories, recommended } from '../controllers/discovery.controller';
import { cancelEvent, createEvent, listEvents, setInterest, updateEvent } from '../controllers/event.controller';
import {
  acceptRules,
  getAutomod,
  pauseJoins,
  updateAutomod,
  updateOnboarding,
  updateSafety,
} from '../controllers/community.controller';
import { authenticate } from '../middleware/auth.middleware';
import { searchMessages } from '../controllers/search.controller';

const router = validateIds(Router());

router.use('/auth', authRoutes);
router.use('/users', userRoutes);
router.use('/link-preview', linkPreviewRoutes);
router.use('/invite', inviteRoutes);
router.use('/servers', roleRoutes);
router.use('/servers', serverRoutes);
router.use('/channels', messageRoutes);
router.use('/upload', uploadRoutes);
router.use('/media', mediaRoutes);
router.use('/emojis', emojiRoutes);
router.use('/plus', plusRoutes);
router.use('/pay', payRoutes);
router.get('/voice/ice', authenticate, getIceServers);
router.use('/moderation', moderationRoutes);
router.use('/friends', friendRoutes);
router.use('/dm', dmRoutes);
router.use('/notifications', notificationRoutes);
router.use('/push', pushRoutes);

router.get('/search/:serverId', authenticate, searchMessages);
router.get('/discover/categories', authenticate, listCategories);
router.get('/discover/recommended', authenticate, recommended);
router.get('/discover', authenticate, browse);
router.post('/discover/:serverId/join', authenticate, joinFromDiscovery);
router.post('/reports', authenticate, createReport);
router.get('/servers/:serverId/reports', authenticate, listReports);
router.get('/servers/:serverId/reports/open-count', authenticate, openReportCount);
router.patch('/reports/:reportId', authenticate, updateReport);
router.get('/servers/:serverId/events', authenticate, listEvents);
router.get('/servers/:serverId/automod', authenticate, getAutomod);
router.put('/servers/:serverId/automod', authenticate, updateAutomod);
router.put('/servers/:serverId/onboarding', authenticate, updateOnboarding);
router.post('/servers/:serverId/rules/accept', authenticate, acceptRules);
router.put('/servers/:serverId/safety', authenticate, updateSafety);
router.post('/servers/:serverId/safety/pause', authenticate, pauseJoins);
router.get('/servers/:serverId/members/manage', authenticate, listMembers);
router.post('/servers/:serverId/members/bulk', authenticate, bulkMembers);
router.post('/servers/:serverId/members/prune', authenticate, pruneMembers);
router.get('/servers/:serverId/insights', authenticate, getInsights);
router.get('/servers/:serverId/template', authenticate, getServerTemplate);
router.put('/servers/:serverId/template', authenticate, saveServerTemplate);
router.delete('/servers/:serverId/template', authenticate, deleteServerTemplate);
router.get('/templates/:code', authenticate, previewTemplate);
router.get('/servers/:serverId/webhooks', authenticate, listWebhooks);
router.post('/servers/:serverId/webhooks', authenticate, createWebhook);
router.patch('/webhooks/:webhookId', authenticate, updateWebhook);
router.delete('/webhooks/:webhookId', authenticate, deleteWebhook);
// posting through a webhook: the secret URL is the credential (no login)
router.post('/hooks/:webhookId/:token', executeWebhook);
router.post('/servers/:serverId/events', authenticate, createEvent);
router.patch('/events/:eventId', authenticate, updateEvent);
router.delete('/events/:eventId', authenticate, cancelEvent);
router.put('/events/:eventId/interest', authenticate, setInterest);
router.delete('/events/:eventId/interest', authenticate, setInterest);

export default router;
