import { validateIds } from '../middleware/validateIds';
import { Router } from 'express';
import { authenticate } from '../middleware/auth.middleware';
import { announceChannels } from '../middleware/announceChannels';
import {
  createServer,
  getServer,
  updateServer,
  deleteServer,
  regenerateInviteCode,
  joinServerByInvite,
  leaveServer,
  getServerMembers,
  getUserServers,
  getTemplates,
  transferOwnership,
  setMyNickname,
  setMyServerAvatar,
} from '../controllers/server.controller';
import {
  createCategory,
  updateCategory,
  deleteCategory,
  reorderCategories,
  updateCategoryPermissions,
  syncChannelWithCategory,
} from '../controllers/category.controller';
import {
  createChannel,
  updateChannel,
  deleteChannel,
  getServerChannels,
  updateChannelPermissions,
  reorderChannels,
} from '../controllers/channel.controller';
import { getUnreadCounts, markServerRead } from '../controllers/readState.controller';
import { createInvite, listInvites, revokeInvite } from '../controllers/invite.controller';
import { listEmojis, createEmoji, renameEmoji, deleteEmoji } from '../controllers/emoji.controller';

const router = validateIds(Router());
router.use(authenticate);

// Server
router.get('/me', getUserServers);
router.get('/templates', getTemplates);
router.post('/', createServer);
router.get('/:serverId/unread-counts', getUnreadCounts);
router.post('/:serverId/read-all', markServerRead);
router.get('/:serverId', getServer);
router.patch('/:serverId', updateServer);
router.post('/:serverId/regenerate-invite', regenerateInviteCode);
router.delete('/:serverId', deleteServer);
router.post('/join/:inviteCode', joinServerByInvite);
router.post('/:serverId/leave', leaveServer);
router.get('/:serverId/members', getServerMembers);
router.post('/:serverId/transfer-ownership', transferOwnership);
router.patch('/:serverId/members/me/nickname', setMyNickname);
router.patch('/:serverId/members/me/avatar', setMyServerAvatar);

// Invites
router.get('/:serverId/invites', listInvites);
router.post('/:serverId/invites', createInvite);
router.delete('/:serverId/invites/:code', revokeInvite);

// Emoji
router.get('/:serverId/emojis', listEmojis);
router.post('/:serverId/emojis', createEmoji);
router.patch('/:serverId/emojis/:emojiId', renameEmoji);
router.delete('/:serverId/emojis/:emojiId', deleteEmoji);

// Category
router.post('/:serverId/categories', announceChannels, createCategory);
router.patch('/categories/:categoryId', announceChannels, updateCategory);
router.patch('/categories/:categoryId/permissions', updateCategoryPermissions);
router.post('/channels/:channelId/permissions/sync', syncChannelWithCategory);
router.delete('/categories/:categoryId', announceChannels, deleteCategory);
router.patch('/:serverId/categories/reorder', announceChannels, reorderCategories);

// Channel
router.post('/:serverId/channels', announceChannels, createChannel);
router.get('/:serverId/channels', getServerChannels);
router.patch('/channels/:channelId', announceChannels, updateChannel);
router.delete('/channels/:channelId', announceChannels, deleteChannel);
router.patch('/channels/:channelId/permissions', updateChannelPermissions);
router.patch('/:serverId/channels/reorder', announceChannels, reorderChannels);

export default router;
