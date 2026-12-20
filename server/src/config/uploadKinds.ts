import { PLUS_ATTACHMENT_MAX } from './plus';
import type { FileKind } from '../utils/sniff';

/**
 * What each kind of upload may be and what Camp makes of it. The browser asks for one of these
 * (POST /api/media/intent); the server enforces the type (by the file's real bytes) and size.
 *
 * Images are re-encoded by the pipeline (services/media.ts): that strips EXIF/GPS, fixes the
 * rotation and makes the sizes each place needs.
 */
export type UploadKind = 'attachment' | 'avatar' | 'banner' | 'server_icon' | 'server_banner' | 'emoji';

export interface KindRule {
  /** Accepted families of file */
  accept: FileKind[];
  /** Max bytes per family (missing = not accepted) */
  max: Partial<Record<FileKind, number>>;
  /** Storage folder */
  folder: string;
  /** How images are turned into what's served */
  image?:
    | { mode: 'square'; sizes: number[] } // cover-cropped squares (avatars, icons)
    | { mode: 'wide'; widths: number[]; ratio: number } // cover-cropped to width/ratio (banners)
    | { mode: 'fit'; box: number } // fit inside a square box (emoji)
    | { mode: 'original'; thumb: number }; // keep (cleaned) original + a thumbnail (attachments)
}

const MB = 1024 * 1024;

export const UPLOAD_KINDS: Record<UploadKind, KindRule> = {
  attachment: {
    accept: ['image', 'video', 'audio', 'file'],
    max: { image: 25 * MB, video: 100 * MB, audio: 25 * MB, file: 25 * MB },
    folder: 'attachments',
    image: { mode: 'original', thumb: 960 }, // the chat shows pictures up to 550x400
  },
  avatar: {
    accept: ['image'],
    max: { image: 8 * MB },
    folder: 'avatars',
    image: { mode: 'square', sizes: [128, 256, 512] },
  },
  server_icon: {
    accept: ['image'],
    max: { image: 8 * MB },
    folder: 'icons',
    image: { mode: 'square', sizes: [128, 256, 512] },
  },
  banner: {
    accept: ['image'],
    max: { image: 10 * MB },
    folder: 'banners',
    image: { mode: 'wide', widths: [960, 1920], ratio: 3 },
  },
  server_banner: {
    accept: ['image'],
    max: { image: 10 * MB },
    folder: 'banners',
    image: { mode: 'wide', widths: [960, 1920], ratio: 16 / 9 },
  },
  emoji: {
    accept: ['image'],
    max: { image: 512 * 1024 },
    folder: 'emoji',
    image: { mode: 'fit', box: 128 },
  },
};

/** The size limit for this kind and family; attachments are larger with Camp Plus. */
export function maxFor(kind: UploadKind, family: string, plus: boolean): number | undefined {
  const free = UPLOAD_KINDS[kind].max[family as FileKind];
  if (!free || kind !== 'attachment' || !plus) return free;
  return Math.max(free, PLUS_ATTACHMENT_MAX[family] ?? 0);
}

export const isUploadKind = (k: unknown): k is UploadKind => typeof k === 'string' && k in UPLOAD_KINDS;

/** The largest file any kind accepts (the direct-upload stream stops past this) */
export const MAX_UPLOAD_BYTES = Math.max(
  ...Object.values(UPLOAD_KINDS).flatMap((r) => Object.values(r.max).map((n) => n ?? 0))
);

/** How many uploads one person may start per hour */
export const UPLOADS_PER_HOUR = 120;
