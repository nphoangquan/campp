import type { Router } from 'express';
import mongoose from 'mongoose';

const ID_PARAMS = [
  'serverId',
  'channelId',
  'categoryId',
  'messageId',
  'memberId',
  'roleId',
  'conversationId',
  'emojiId',
  'eventId',
  'reportId',
  'sessionId',
  'targetId',
  'threadId',
  'userId',
  'id',
];

/**
 * A malformed id in the URL is the caller's mistake: answer 400 up front instead of letting
 * Mongoose throw a CastError deep in a controller (which came back as a 500).
 */
export function validateIds(router: Router): Router {
  for (const name of ID_PARAMS) {
    router.param(name, (_req, res, next, value: string) => {
      if (mongoose.isValidObjectId(value) && /^[a-f\d]{24}$/i.test(value)) return next();
      res.status(400).json({ error: 'Invalid id' });
    });
  }
  return router;
}
