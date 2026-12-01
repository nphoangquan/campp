import { validateIds } from '../middleware/validateIds';
import { Router } from 'express';
import { getLinkPreview } from '../controllers/linkPreview.controller';

const router = validateIds(Router());

router.get('/', getLinkPreview);

export default router;
