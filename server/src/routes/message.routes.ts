import { validateIds } from '../middleware/validateIds';
import { Router } from 'express';
import { authenticate } from '../middleware/auth.middleware';
import {
  getMessages,
  sendMessage,
  editMessage,
  deleteMessage,
  getEditHistory,
} from '../controllers/message.controller';
import { toggleReaction } from '../controllers/reaction.controller';
import { togglePin, getPinnedMessages } from '../controllers/pin.controller';
import { markChannelRead } from '../controllers/readState.controller';
import { createPoll, endPoll, votePoll } from '../controllers/poll.controller';
import { createThread, getThread, listThreads } from '../controllers/thread.controller';

const router = validateIds(Router());
router.use(authenticate);

router.post('/:channelId/read', markChannelRead);
router.get('/:channelId/messages', getMessages);
router.post('/:channelId/messages', sendMessage);
router.get('/:channelId/pinned', getPinnedMessages);
router.patch('/messages/:messageId', editMessage);
router.get('/messages/:messageId/edits', getEditHistory);
router.post('/:channelId/polls', createPoll);
router.get('/threads/:threadId', getThread);
router.get('/:channelId/threads', listThreads);
router.post('/:channelId/threads', createThread);
router.post('/messages/:messageId/poll/vote', votePoll);
router.post('/messages/:messageId/poll/end', endPoll);
router.delete('/messages/:messageId', deleteMessage);
router.post('/messages/:messageId/reactions', toggleReaction);
router.patch('/messages/:messageId/pin', togglePin);

export default router;
