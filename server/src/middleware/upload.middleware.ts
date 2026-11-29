import multer from 'multer';

/** A file type uploads don't accept; the error handler turns it into a 415 with this message. */
export class UnsupportedFileTypeError extends Error {
  constructor(mimetype: string) {
    super(`This file type isn't supported (${mimetype || 'unknown'}).`);
    this.name = 'UnsupportedFileTypeError';
  }
}

const storage = multer.memoryStorage();

export const upload = multer({
  storage,
  limits: {
    fileSize: 10 * 1024 * 1024, // 10MB
    files: 5,
  },
  fileFilter: (_req, file, cb) => {
    const allowedMimes = [
      'image/jpeg',
      'image/png',
      'image/gif',
      'image/webp',
      // No SVG: it can carry scripts, and avatars, banners and emoji are all raster images.
      'video/mp4',
      'video/webm',
      'application/pdf',
      'text/plain',
      'application/zip',
      'application/x-rar-compressed',
    ];

    if (allowedMimes.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new UnsupportedFileTypeError(file.mimetype));
    }
  },
});
