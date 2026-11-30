import { Request, Response } from 'express';
import { storeFile } from '../services/storage';

export async function uploadFiles(req: Request, res: Response): Promise<void> {
  const files = req.files as Express.Multer.File[];
  if (!files || files.length === 0) {
    res.status(400).json({ error: 'No files provided' });
    return;
  }

  try {
    const attachments = await Promise.all(
      files.map(async (file) => {
        const url = await storeFile(file.buffer, file.mimetype, 'files');
        const type: 'image' | 'video' | 'file' = file.mimetype.startsWith('image/')
          ? 'image'
          : file.mimetype.startsWith('video/')
            ? 'video'
            : 'file';
        return { url, type, name: file.originalname, size: file.size };
      })
    );
    res.json({ attachments });
  } catch (error) {
    console.error('Upload error:', error);
    res.status(500).json({ error: 'Failed to upload files' });
  }
}
