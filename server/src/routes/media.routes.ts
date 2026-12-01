import { Router } from 'express';
import { validateIds } from '../middleware/validateIds';
import { authenticate } from '../middleware/auth.middleware';
import { completeUpload, createIntent } from '../controllers/media.controller';

/**
 * Uploads in three steps (controllers/media.controller.ts):
 *   POST /api/media/intent          → a signed URL for the bytes
 *   PUT  <signed URL>               → the browser sends the file (to R2/S3, or app.ts /direct)
 *   POST /api/media/:id/complete    → checked, processed, ready to use
 */
const router = validateIds(Router());

router.use(authenticate);
router.post('/intent', createIntent);
router.post('/:id/complete', completeUpload);

export default router;
