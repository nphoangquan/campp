import { Request, Response } from 'express';
import { UPLOAD_KINDS } from '../config/uploadKinds';
import { Upload } from '../models/Upload';
import { MediaError, processFile } from '../services/media';
import { ACCEPTED_DESCRIPTION, sniff } from '../utils/sniff';

const MB = 1024 * 1024;

/**
 * POST /api/upload (multipart "files", up to 5): the older one-request upload, kept for callers
 * not yet on /api/media. Same checks as the new flow: the real type from the bytes, the size
 * limit of that type, pictures cleaned (no EXIF/GPS) with a preview size.
 */
export async function uploadFiles(req: Request, res: Response): Promise<void> {
  const files = req.files as Express.Multer.File[];
  if (!files || files.length === 0) {
    res.status(400).json({ error: 'No files provided' });
    return;
  }
  const rule = UPLOAD_KINDS.attachment;

  // check every file before storing any
  const checked = [];
  for (const file of files) {
    const sniffed = sniff(file.buffer.subarray(0, 4100), file.mimetype);
    if (!sniffed) {
      res
        .status(415)
        .json({ error: `${file.originalname} isn't a file type Camp accepts. You can send ${ACCEPTED_DESCRIPTION}.` });
      return;
    }
    const max = rule.max[sniffed.kind] ?? 0;
    if (file.size > max) {
      res.status(413).json({ error: `${file.originalname} is over ${Math.round(max / MB)} MB.` });
      return;
    }
    checked.push({ file, sniffed });
  }

  try {
    const attachments = [];
    for (const { file, sniffed } of checked) {
      const name = file.originalname.replace(/[\r\n"\\/]/g, '_').slice(0, 255) || 'file';
      const out = await processFile(file.buffer, rule, sniffed, name);
      await Upload.create({
        ownerId: req.user!.userId,
        kind: 'attachment',
        status: 'ready',
        rawKey: out.key,
        declaredMime: file.mimetype,
        declaredSize: file.size,
        name,
        mime: out.mime,
        fileKind: sniffed.kind,
        size: out.size,
        key: out.key,
        url: out.url,
        width: out.width,
        height: out.height,
        variants: out.variants,
        urls: [out.url, ...Object.values(out.variants).map((v) => v.url)],
      });
      // messages know image / video / file (audio plays from the file card for now)
      const type: 'image' | 'video' | 'file' =
        sniffed.kind === 'image' || sniffed.kind === 'video' ? sniffed.kind : 'file';
      attachments.push({ url: out.url, type, name, size: out.size });
    }
    res.json({ attachments });
  } catch (error) {
    if (error instanceof MediaError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    console.error('Upload error:', error);
    res.status(500).json({ error: 'Failed to upload files' });
  }
}
