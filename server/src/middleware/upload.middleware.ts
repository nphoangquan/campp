import multer from 'multer';

/** A file type uploads don't accept; the error handler turns it into a 415 with this message. */
export class UnsupportedFileTypeError extends Error {
  constructor(mimetype: string) {
    super(`This file type isn't supported (${mimetype || 'unknown'}).`);
    this.name = 'UnsupportedFileTypeError';
  }
}

// Never trusted: SVG/HTML can carry scripts. Everything else is decided by the file's real bytes
// in the controller (utils/sniff.ts), not by the type the browser claims.
const REFUSED = new Set([
  'image/svg+xml',
  'text/html',
  'application/xhtml+xml',
  'application/javascript',
  'text/javascript',
]);

export const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 25 * 1024 * 1024, // the attachment limit for pictures and files; larger videos use /api/media
    files: 5,
  },
  fileFilter: (_req, file, cb) => {
    if (REFUSED.has(file.mimetype)) cb(new UnsupportedFileTypeError(file.mimetype));
    else cb(null, true);
  },
});
