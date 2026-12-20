import { Request, Response } from 'express';
import { User } from '../models/User';
import { TERMS_VERSION } from '../config/legal';

/** GET /users/me/terms — whether this person has agreed to the current Terms and Privacy Policy. */
export async function getTermsStatus(req: Request, res: Response): Promise<void> {
  try {
    const user = await User.findById(req.user!.userId).select('termsAcceptedVersion').lean();
    if (!user) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    res.json({ version: TERMS_VERSION, accepted: user.termsAcceptedVersion === TERMS_VERSION });
  } catch (error) {
    console.error('Terms status error:', error);
    res.status(500).json({ error: 'Failed to load the terms status' });
  }
}

/**
 * POST /users/me/terms { version } — agree to the current version (16 or older, Terms, Privacy).
 * The version must be the current one, so nobody agrees to a text they were not shown.
 */
export async function acceptTerms(req: Request, res: Response): Promise<void> {
  if (req.body?.version !== TERMS_VERSION) {
    res.status(409).json({ error: 'The terms were updated. Reload the page to read the new version.' });
    return;
  }
  try {
    await User.updateOne(
      { _id: req.user!.userId },
      { $set: { termsAcceptedVersion: TERMS_VERSION, termsAcceptedAt: new Date() } }
    );
    res.json({ version: TERMS_VERSION, accepted: true });
  } catch (error) {
    console.error('Accept terms error:', error);
    res.status(500).json({ error: 'Failed to save, please try again' });
  }
}
