import { Request, Response, NextFunction } from 'express';
import multer from 'multer';
import { UnsupportedFileTypeError } from './upload.middleware';

const MULTER_MESSAGES: Partial<Record<string, [number, string]>> = {
  LIMIT_FILE_SIZE: [413, 'That file is too large. The limit is 10 MB.'],
  LIMIT_FILE_COUNT: [400, 'Too many files. Attach up to 5 at a time.'],
  LIMIT_UNEXPECTED_FILE: [400, 'Unexpected file field.'],
};

/**
 * Last stop for errors. Known client mistakes (bad upload, malformed or oversized JSON) get their
 * real status and a readable message; anything else is logged and answered with a plain 500.
 */
export function errorHandler(err: Error, _req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof UnsupportedFileTypeError) {
    res.status(415).json({ error: err.message });
    return;
  }
  if (err instanceof multer.MulterError) {
    const [status, message] = MULTER_MESSAGES[err.code] ?? [400, 'The upload could not be read.'];
    res.status(status).json({ error: message });
    return;
  }
  // express.json(): body too large, or not valid JSON
  const parserError = err as Error & { type?: string; status?: number };
  if (parserError.type === 'entity.too.large') {
    res.status(413).json({ error: 'The request is too large.' });
    return;
  }
  if (parserError.type === 'entity.parse.failed') {
    res.status(400).json({ error: 'The request body is not valid JSON.' });
    return;
  }

  console.error('Server error:', err);
  res.status(500).json({ error: 'Internal server error' });
}

export function notFound(req: Request, res: Response): void {
  res.status(404).json({ error: `Route ${req.method} ${req.path} not found` });
}
