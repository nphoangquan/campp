import fs from 'fs/promises';
import { createWriteStream } from 'fs';
import path from 'path';
import crypto from 'crypto';
import type { Readable } from 'stream';
import {
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { env } from '../config/env';

/**
 * Where uploaded files live, behind one small interface so the rest of Camp never cares:
 * - "local": UPLOAD_DIR on this server, served at /api/uploads (dev, tests, a single box)
 * - "s3": any S3-compatible bucket (Cloudflare R2 recommended, AWS S3, Backblaze B2, MinIO),
 *   served from STORAGE_PUBLIC_URL (the bucket's custom domain / CDN)
 * Browsers upload straight to the store with a short-lived signed URL (presignPut); the API
 * only checks and processes the file afterwards (controllers/media.controller.ts).
 */
export const UPLOAD_DIR = path.resolve(env.UPLOAD_DIR || 'uploads');
export const UPLOAD_URL_PREFIX = '/api/uploads';

/** Inline-safe types; everything else is served as a download. */
export const INLINE_EXT = new Set([
  '.jpg',
  '.png',
  '.gif',
  '.webp',
  '.avif',
  '.mp4',
  '.webm',
  '.mov',
  '.mp3',
  '.ogg',
  '.wav',
  '.m4a',
]);

export interface PresignedPut {
  url: string;
  method: 'PUT';
  /** Headers the browser must send with the PUT (they are part of the signature) */
  headers: Record<string, string>;
}

export interface StorageDriver {
  readonly name: 'local' | 's3';
  put(key: string, body: Buffer, contentType: string, download?: string): Promise<void>;
  /** The whole object, or its first `bytes` bytes */
  get(key: string, bytes?: number): Promise<Buffer>;
  /** Size in bytes, or null when it isn't there */
  size(key: string): Promise<number | null>;
  remove(keys: string[]): Promise<void>;
  presignPut(key: string, contentType: string, size: number, uploadId: string): Promise<PresignedPut>;
  publicUrl(key: string): string;
}

/** A key made by us, never by the uploader: folder/random[.ext] */
export const newKey = (folder: string, ext = '') => `${folder}/${crypto.randomBytes(16).toString('hex')}${ext}`;

const safeKey = (key: string) => {
  if (!/^[a-z0-9_-]+(\/[a-z0-9_-]+)*(\.[a-z0-9]+)?$/i.test(key) || key.includes('..'))
    throw new Error('Bad storage key');
  return key;
};

// ------------------------------------------------------------------------------------ local

/** Signed token for the local driver's direct-upload URL (stands in for an S3 signature). */
export function directUploadToken(uploadId: string, expiresAt: number): string {
  return crypto
    .createHmac('sha256', `${env.JWT_ACCESS_SECRET}:direct-upload`)
    .update(`${uploadId}.${expiresAt}`)
    .digest('base64url');
}

class LocalDriver implements StorageDriver {
  readonly name = 'local' as const;
  private file(key: string) {
    return path.join(UPLOAD_DIR, safeKey(key));
  }
  async put(key: string, body: Buffer): Promise<void> {
    const f = this.file(key);
    await fs.mkdir(path.dirname(f), { recursive: true });
    await fs.writeFile(f, body);
  }
  async get(key: string, bytes?: number): Promise<Buffer> {
    if (!bytes) return fs.readFile(this.file(key));
    const h = await fs.open(this.file(key), 'r');
    try {
      const buf = Buffer.alloc(bytes);
      const { bytesRead } = await h.read(buf, 0, bytes, 0);
      return buf.subarray(0, bytesRead);
    } finally {
      await h.close();
    }
  }
  async size(key: string): Promise<number | null> {
    try {
      return (await fs.stat(this.file(key))).size;
    } catch {
      return null;
    }
  }
  async remove(keys: string[]): Promise<void> {
    await Promise.all(keys.map((k) => fs.unlink(this.file(k)).catch(() => undefined)));
  }
  async presignPut(_key: string, contentType: string, _size: number, uploadId: string): Promise<PresignedPut> {
    const exp = Date.now() + 5 * 60_000;
    return {
      url: `/api/media/direct/${uploadId}?e=${exp}&t=${directUploadToken(uploadId, exp)}`,
      method: 'PUT',
      headers: { 'Content-Type': contentType },
    };
  }
  publicUrl(key: string): string {
    return `${UPLOAD_URL_PREFIX}/${safeKey(key)}`;
  }
  /** Stream a direct upload to disk, stopping past `max` bytes. Resolves to the bytes written. */
  async writeStream(key: string, stream: Readable, max: number): Promise<number> {
    const f = this.file(key);
    await fs.mkdir(path.dirname(f), { recursive: true });
    return new Promise((resolve, reject) => {
      let written = 0;
      let over = false;
      const out = createWriteStream(f);
      stream.on('data', (chunk: Buffer) => {
        written += chunk.length;
        if (over) {
          // let a slightly-too-big file finish arriving so the 413 reaches the browser; cut off a flood
          if (written > max * 2 + 1024 * 1024) stream.destroy();
          return;
        }
        if (written > max) {
          over = true;
          stream.unpipe(out);
          out.destroy();
          void fs.unlink(f).catch(() => undefined);
          reject(new Error('TOO_LARGE'));
        }
      });
      stream.on('error', reject);
      out.on('error', reject);
      out.on('finish', () => resolve(written));
      stream.pipe(out);
    });
  }
}

// --------------------------------------------------------------------------------------- s3

class S3Driver implements StorageDriver {
  readonly name = 's3' as const;
  private client: S3Client;
  private bucket: string;
  private base: string;

  constructor() {
    if (!env.S3_BUCKET || !env.S3_ACCESS_KEY_ID || !env.S3_SECRET_ACCESS_KEY || !env.STORAGE_PUBLIC_URL) {
      throw new Error(
        'STORAGE_DRIVER=s3 needs S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY and STORAGE_PUBLIC_URL (see .env.example)'
      );
    }
    this.bucket = env.S3_BUCKET;
    this.base = env.STORAGE_PUBLIC_URL.replace(/\/+$/, '');
    this.client = new S3Client({
      region: env.S3_REGION,
      endpoint: env.S3_ENDPOINT || undefined,
      forcePathStyle: env.S3_FORCE_PATH_STYLE === 'true',
      credentials: { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY },
    });
  }
  async put(key: string, body: Buffer, contentType: string, download?: string): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: safeKey(key),
        Body: body,
        ContentType: contentType,
        // keys are never reused: cache forever
        CacheControl: 'public, max-age=31536000, immutable',
        ...(download ? { ContentDisposition: `attachment; filename="${download.replace(/["\\\r\n]/g, '_')}"` } : {}),
      })
    );
  }
  async get(key: string, bytes?: number): Promise<Buffer> {
    const res = await this.client.send(
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: safeKey(key),
        ...(bytes ? { Range: `bytes=0-${bytes - 1}` } : {}),
      })
    );
    return Buffer.from(await res.Body!.transformToByteArray());
  }
  async size(key: string): Promise<number | null> {
    try {
      const res = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: safeKey(key) }));
      return res.ContentLength ?? null;
    } catch {
      return null;
    }
  }
  async remove(keys: string[]): Promise<void> {
    for (let i = 0; i < keys.length; i += 1000) {
      const batch = keys.slice(i, i + 1000).map((k) => ({ Key: safeKey(k) }));
      if (batch.length)
        await this.client.send(new DeleteObjectsCommand({ Bucket: this.bucket, Delete: { Objects: batch } }));
    }
  }
  async presignPut(key: string, contentType: string, size: number): Promise<PresignedPut> {
    // type and exact length are signed: the browser can't send something else or something bigger
    const url = await getSignedUrl(
      this.client,
      new PutObjectCommand({ Bucket: this.bucket, Key: safeKey(key), ContentType: contentType, ContentLength: size }),
      { expiresIn: 300 }
    );
    return { url, method: 'PUT', headers: { 'Content-Type': contentType } };
  }
  publicUrl(key: string): string {
    return `${this.base}/${safeKey(key)}`;
  }
}

export const storage: StorageDriver = env.STORAGE_DRIVER === 's3' ? new S3Driver() : new LocalDriver();
export const localStorageDriver = (): LocalDriver | null => (storage instanceof LocalDriver ? storage : null);

/** The public base for files in the current store (for validating URLs people send back). */
export const storagePublicBase = (): string =>
  env.STORAGE_DRIVER === 's3' ? (env.STORAGE_PUBLIC_URL ?? '').replace(/\/+$/, '') : UPLOAD_URL_PREFIX;
