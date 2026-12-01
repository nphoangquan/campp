import { Upload } from '../models/Upload';
import type { UploadKind } from '../config/uploadKinds';

export const HEX_COLOR = /^#[0-9a-f]{6}$/i;

/**
 * May this person set `url` as a picture (avatar, banner, icon…)? Only:
 *  - '' (no picture),
 *  - what is already set (unchanged, including pictures from before uploads were tracked),
 *  - one of their own finished uploads of the right kind (any of its sizes).
 * So nobody can point their profile at an outside URL (tracking pixels, someone else's file).
 */
export async function canUsePicture(
  url: string,
  userId: string,
  kinds: UploadKind[],
  current?: string | null
): Promise<boolean> {
  if (url === '' || (current && url === current)) return true;
  if (url.length > 500) return false;
  return !!(await Upload.exists({ ownerId: userId, status: 'ready', kind: { $in: kinds }, urls: url }));
}

export const PICTURE_ERROR = 'Upload the picture first';
