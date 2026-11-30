import fs from 'fs/promises';
import path from 'path';
import crypto from 'crypto';
import { cloudinary } from '../config/cloudinary';
import { env } from '../config/env';

/**
 * Where uploaded files go. With CLOUDINARY_* set they go to Cloudinary; otherwise they're written
 * to UPLOAD_DIR on this server and served back at /api/uploads/... (same origin as the API, so it
 * works through the Vite proxy and the nginx config without extra setup).
 */
export const UPLOAD_DIR = path.resolve(env.UPLOAD_DIR || 'uploads');
export const UPLOAD_URL_PREFIX = '/api/uploads';

export const usingCloudinary = (): boolean =>
  !!(env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET);

/** Extension by mimetype: files are named by us, never by the uploader, so the type can't be spoofed. */
const EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'application/pdf': '.pdf',
  'text/plain': '.txt',
  'application/zip': '.zip',
  'application/x-rar-compressed': '.rar',
};

export type UploadFolder = 'files' | 'emoji';

export async function storeFile(buffer: Buffer, mimetype: string, folder: UploadFolder): Promise<string> {
  if (usingCloudinary()) {
    const resourceType = mimetype.startsWith('video/') ? 'video' : mimetype.startsWith('image/') ? 'image' : 'auto';
    return new Promise<string>((resolve, reject) => {
      cloudinary.uploader
        .upload_stream(
          { folder: folder === 'files' ? 'camp' : `camp/${folder}`, resource_type: resourceType },
          (error, result) => {
            if (error || !result) reject(error || new Error('Upload failed'));
            else resolve(result.secure_url);
          }
        )
        .end(buffer);
    });
  }

  const ext = EXT[mimetype];
  if (!ext) throw new Error(`Unsupported upload type ${mimetype}`);
  const dir = path.join(UPLOAD_DIR, folder);
  await fs.mkdir(dir, { recursive: true });
  const name = crypto.randomBytes(16).toString('hex') + ext;
  await fs.writeFile(path.join(dir, name), buffer);
  return `${UPLOAD_URL_PREFIX}/${folder}/${name}`;
}

/** Inline-safe types; everything else is served as a download. */
export const INLINE_EXT = new Set(['.jpg', '.png', '.gif', '.webp', '.mp4', '.webm']);
