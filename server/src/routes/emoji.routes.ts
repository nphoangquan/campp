import { Router } from 'express';
import { authenticate } from '../middleware/auth.middleware';
import { lookupEmojis } from '../controllers/emoji.controller';

const router = Router();
router.use(authenticate);
router.get('/', lookupEmojis);

export default router;
