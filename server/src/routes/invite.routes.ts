import { validateIds } from '../middleware/validateIds';
import { Router } from 'express';
import { getInvitePreview } from '../controllers/invite.controller';

const router = validateIds(Router());

router.get('/:code/preview', getInvitePreview);

export default router;
