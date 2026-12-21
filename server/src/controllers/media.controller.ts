import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { Upload, type IUpload } from '../models/Upload';
import { maxFor, UPLOAD_KINDS, UPLOADS_PER_HOUR, type UploadKind } from '../config/uploadKinds';
import { DAILY_UPLOAD_BYTES, PLUS_DAILY_UPLOAD_BYTES } from '../config/plus';
import { userIsPlus } from '../utils/plus';
import { ACCEPTED_DESCRIPTION, sniff, type FileKind } from '../utils/sniff';
import { directUploadToken, INLINE_EXT, localStorageDriver, newKey, storage } from '../services/storage';
import { MediaError, processFile } from '../services/media';

const MB = 1024 * 1024;
const megabytes = (n: number) => `${Math.round((n / MB) * 10) / 10} MB`;

/** The extension a declared type usually has (so a raw upload can sometimes be served as is). */
const EXT_OF: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/avif': '.avif',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
  'audio/mpeg': '.mp3',
  'audio/ogg': '.ogg',
  'audio/wav': '.wav',
  'audio/mp4': '.m4a',
};

const familyOf = (mime: string): FileKind =>
  mime.startsWith('image/')
    ? 'image'
    : mime.startsWith('video/')
      ? 'video'
      : mime.startsWith('audio/')
        ? 'audio'
        : 'file';

/** What the browser gets back for a ready upload */
export const uploadDto = (u: IUpload) => ({
  id: String(u._id),
  kind: u.kind,
  name: u.name,
  url: u.url,
  mime: u.mime,
  fileKind: u.fileKind,
  size: u.size,
  width: u.width,
  height: u.height,
  variants: Object.fromEntries(Object.entries(u.variants ?? {}).map(([k, v]) => [k, v.url])),
});

const intentSchema = z.object({
  kind: z.enum(Object.keys(UPLOAD_KINDS) as [UploadKind, ...UploadKind[]]),
  name: z.string().trim().min(1).max(255),
  size: z.number().int().positive(),
  type: z.string().max(200).optional().default(''),
});

/**
 * POST /api/media/intent { kind, name, size, type }
 * Step 1 of an upload: checks the kind accepts this sort of file at this size, then hands back a
 * short-lived signed URL the browser PUTs the bytes to (straight to the store, not through us).
 */
export async function createIntent(req: Request, res: Response): Promise<void> {
  const parsed = intentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0].message });
    return;
  }
  const { kind, name, size, type } = parsed.data;
  const rule = UPLOAD_KINDS[kind];
  const family = familyOf(type);
  const plus = kind === 'attachment' && (await userIsPlus(req.user!.userId));
  const max = maxFor(kind, family, plus);
  if (!rule.accept.includes(family) || !max) {
    res.status(415).json({
      error:
        kind === 'attachment'
          ? `You can send ${ACCEPTED_DESCRIPTION}.`
          : 'Pick a picture (JPG, PNG, GIF, WebP or AVIF).',
    });
    return;
  }
  if (size > max) {
    const freeMax = maxFor(kind, family, false) ?? 0;
    const more = !plus && kind === 'attachment' && (maxFor(kind, family, true) ?? 0) > freeMax;
    res.status(413).json({
      error: `That file is ${megabytes(size)}. The limit here is ${megabytes(max)}${more ? ' (larger with Camp Plus)' : ''}.`,
      ...(more && { plus: 'upload' }),
    });
    return;
  }
  try {
    const userId = req.user!.userId;
    const recent = await Upload.countDocuments({
      ownerId: userId,
      createdAt: { $gte: new Date(Date.now() - 3600_000) },
    });
    if (recent >= UPLOADS_PER_HOUR) {
      res.status(429).json({ error: "You've uploaded a lot in the last hour. Take a short break and try again." });
      return;
    }
    if (kind === 'attachment') {
      const [day] = await Upload.aggregate<{ bytes: number }>([
        {
          $match: {
            ownerId: new mongoose.Types.ObjectId(userId),
            kind: 'attachment',
            createdAt: { $gte: new Date(Date.now() - 86_400_000) },
          },
        },
        { $group: { _id: null, bytes: { $sum: '$declaredSize' } } },
      ]);
      if ((day?.bytes ?? 0) + size > (plus ? PLUS_DAILY_UPLOAD_BYTES : DAILY_UPLOAD_BYTES)) {
        res.status(429).json({
          error: "You've reached today's upload allowance. Try again tomorrow.",
          ...(!plus && { plus: 'upload' }),
        });
        return;
      }
    }
    const contentType = type || 'application/octet-stream';
    const upload = await Upload.create({
      ownerId: userId,
      kind,
      rawKey: newKey('incoming', EXT_OF[contentType] ?? ''),
      declaredMime: contentType,
      declaredSize: size,
      name: name.replace(/[\r\n"\\/]/g, '_'),
    });
    const put = await storage.presignPut(upload.rawKey, contentType, size, String(upload._id));
    res.status(201).json({ id: String(upload._id), upload: put });
  } catch (error) {
    console.error('Upload intent error:', error);
    res.status(500).json({ error: 'Could not start the upload' });
  }
}

/**
 * PUT /api/media/direct/:id?e=&t= — the local driver's stand-in for an S3 signed URL: the token
 * proves the API handed this URL out; the body is streamed to disk and capped at the declared size.
 */
export async function directUpload(req: Request, res: Response): Promise<void> {
  const local = localStorageDriver();
  const id = String(req.params.id);
  const exp = Number(req.query.e);
  const token = String(req.query.t ?? '');
  if (!local || !mongoose.isValidObjectId(id) || !exp || exp < Date.now() || token !== directUploadToken(id, exp)) {
    res.status(403).json({ error: 'This upload link has expired. Try again.' });
    return;
  }
  try {
    const upload = await Upload.findOne({ _id: id, status: 'pending' });
    if (!upload) {
      res.status(404).json({ error: 'Upload not found' });
      return;
    }
    const written = await local.writeStream(upload.rawKey, req, upload.declaredSize);
    if (written !== upload.declaredSize) {
      await local.remove([upload.rawKey]);
      res.status(400).json({ error: 'The file arrived incomplete. Try again.' });
      return;
    }
    res.status(200).end();
  } catch (error) {
    if ((error as Error).message === 'TOO_LARGE') {
      res.status(413).json({ error: 'That file is bigger than announced.' });
      return;
    }
    console.error('Direct upload error:', error);
    res.status(500).json({ error: 'Upload failed' });
  }
}

/**
 * POST /api/media/:id/complete — step 3: the bytes are in the store. Check the real size and the
 * real type (from the file's first bytes), clean and resize pictures, and mark it ready.
 */
export async function completeUpload(req: Request, res: Response): Promise<void> {
  const id = String(req.params.id);
  if (!mongoose.isValidObjectId(id)) {
    res.status(400).json({ error: 'Invalid upload' });
    return;
  }
  try {
    const upload = await Upload.findOne({ _id: id, ownerId: req.user!.userId });
    if (!upload) {
      res.status(404).json({ error: 'Upload not found' });
      return;
    }
    if (upload.status === 'ready') {
      res.json({ upload: uploadDto(upload) });
      return;
    }
    const size = await storage.size(upload.rawKey);
    if (size === null) {
      res.status(400).json({ error: "The file hasn't arrived yet. Try uploading it again." });
      return;
    }
    const rule = UPLOAD_KINDS[upload.kind];
    const fail = async (status: number, error: string) => {
      await storage.remove([upload.rawKey]);
      await Upload.deleteOne({ _id: upload._id });
      res.status(status).json({ error });
    };
    if (size !== upload.declaredSize)
      return void (await fail(400, 'The file arrived with a different size. Try again.'));

    const sniffed = sniff(await storage.get(upload.rawKey, 4100), upload.declaredMime);
    if (!sniffed || !rule.accept.includes(sniffed.kind)) {
      return void (await fail(
        415,
        upload.kind === 'attachment'
          ? `That isn't a file type Camp accepts. You can send ${ACCEPTED_DESCRIPTION}.`
          : "That file isn't a picture Camp can use (JPG, PNG, GIF, WebP or AVIF)."
      ));
    }
    const max = maxFor(upload.kind, sniffed.kind, upload.kind === 'attachment' && (await userIsPlus(req.user!.userId)));
    if (!max || size > max)
      return void (await fail(413, `That file is too big for here (limit ${megabytes(max ?? 0)}).`));

    // video/audio that is what it said it is, under the right name: serve the raw upload as is
    // (no need to pull up to 100 MB through the API). Everything else is processed or copied.
    const keepRaw =
      sniffed.kind !== 'image' &&
      sniffed.mime === upload.declaredMime &&
      upload.rawKey.endsWith(sniffed.ext) &&
      INLINE_EXT.has(sniffed.ext);
    let result;
    if (keepRaw) {
      result = { key: upload.rawKey, url: storage.publicUrl(upload.rawKey), mime: sniffed.mime, size, variants: {} };
    } else {
      try {
        result = await processFile(() => storage.get(upload.rawKey), rule, sniffed, upload.name);
      } catch (err) {
        if (err instanceof MediaError) return void (await fail(err.status, err.message));
        throw err;
      }
      await storage.remove([upload.rawKey]); // the raw bytes may carry EXIF/GPS: never kept
    }

    upload.set({
      status: 'ready',
      mime: result.mime,
      fileKind: sniffed.kind,
      size: result.size || size,
      key: result.key,
      url: result.url,
      width: 'width' in result ? result.width : undefined,
      height: 'height' in result ? result.height : undefined,
      variants: result.variants,
      urls: [result.url, ...Object.values(result.variants).map((v) => v.url)],
    });
    upload.markModified('variants');
    await upload.save();
    res.json({ upload: uploadDto(upload) });
  } catch (error) {
    console.error('Complete upload error:', error);
    res.status(500).json({ error: 'Could not finish the upload' });
  }
}
