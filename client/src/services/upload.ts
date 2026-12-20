import axios from 'axios';
import apiClient from './api/client';

/**
 * Uploading a file in three steps (server: controllers/media.controller.ts, docs/storage.md):
 *   1. ask the API for a signed link (it checks the kind, size and quota first)
 *   2. send the bytes straight to storage with that link: R2/S3 in production, so big files never
 *      go through the API; progress is reported while it goes
 *   3. tell the API it's there: it checks what the file really is, cleans pictures (no EXIF/GPS)
 *      and makes the sizes each place needs
 */
export type UploadKind = 'attachment' | 'avatar' | 'banner' | 'server_icon' | 'server_banner' | 'emoji';

export interface UploadedFile {
  id: string;
  kind: UploadKind;
  name: string;
  url: string;
  mime: string;
  fileKind: 'image' | 'video' | 'audio' | 'file';
  size: number;
  width?: number;
  height?: number;
  /** Other sizes by name, e.g. { "128": url, "256": url } for avatars or { thumb: url } for pictures */
  variants: Record<string, string>;
}

export interface UploadOptions {
  /** 0 to 1 while the bytes go up (the final check afterwards is quick) */
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}

export class UploadError extends Error {
  /** Set when Camp Plus would allow it (the app then offers Plus). */
  plus?: string;
  constructor(
    message: string,
    public status = 0
  ) {
    super(message);
    this.name = 'UploadError';
  }
}

const API_BASE = import.meta.env.VITE_API_URL || '/api';

/** The local driver hands out a path on the API ("/api/media/direct/…"); S3 a full URL. */
function absolute(url: string): string {
  if (/^https?:\/\//.test(url)) return url;
  if (/^https?:\/\//.test(API_BASE)) return new URL(url, API_BASE).toString();
  return url;
}

function messageOf(err: unknown, fallback: string): UploadError {
  if (err instanceof UploadError) return err;
  if (axios.isAxiosError(err)) {
    const data = err.response?.data as { error?: string; plus?: string } | undefined;
    const out = new UploadError(data?.error || fallback, err.response?.status ?? 0);
    out.plus = data?.plus;
    return out;
  }
  return new UploadError(fallback);
}

function put(
  url: string,
  headers: Record<string, string>,
  file: File,
  { onProgress, signal }: UploadOptions
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', absolute(url));
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress?.(e.loaded / e.total);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve();
      let msg = '';
      try {
        msg = (JSON.parse(xhr.responseText) as { error?: string }).error ?? '';
      } catch {
        /* S3 answers in XML */
      }
      reject(new UploadError(msg || 'The upload was interrupted. Try again.', xhr.status));
    };
    xhr.onerror = () => reject(new UploadError('The upload was interrupted. Check your connection and try again.'));
    xhr.onabort = () => reject(new UploadError('Upload cancelled.'));
    if (signal) {
      if (signal.aborted) return xhr.abort();
      signal.addEventListener('abort', () => xhr.abort(), { once: true });
    }
    xhr.send(file);
  });
}

export async function uploadFile(file: File, kind: UploadKind, opts: UploadOptions = {}): Promise<UploadedFile> {
  let intent: { id: string; upload: { url: string; headers: Record<string, string> } };
  try {
    intent = (
      await apiClient.post('/media/intent', { kind, name: file.name || 'file', size: file.size, type: file.type })
    ).data;
  } catch (err) {
    throw messageOf(err, "Couldn't start the upload. Try again.");
  }
  await put(intent.upload.url, intent.upload.headers, file, opts);
  opts.onProgress?.(1);
  try {
    return (await apiClient.post(`/media/${intent.id}/complete`)).data.upload as UploadedFile;
  } catch (err) {
    throw messageOf(err, "Couldn't finish the upload. Try again.");
  }
}
