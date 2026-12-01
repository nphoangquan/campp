/**
 * What a file really is, from its first bytes ("magic numbers"), never from the name or the
 * type the browser claims. Only the formats Camp accepts are recognised; anything else is null.
 */
export type FileKind = 'image' | 'video' | 'audio' | 'file';
export interface Sniffed {
  mime: string;
  ext: string;
  kind: FileKind;
}

const at = (b: Buffer, offset: number, sig: number[]) => sig.every((v, i) => b[offset + i] === v);
const ascii = (b: Buffer, offset: number, s: string) => b.toString('latin1', offset, offset + s.length) === s;

/** Office and similar formats are zip files inside: trust the declared type only for these. */
const ZIP_DOCS: Record<string, string> = {
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx',
  'application/vnd.oasis.opendocument.text': '.odt',
  'application/epub+zip': '.epub',
};

/** Plain-text formats: accepted when the bytes really are text (UTF-8, no NULs). */
const TEXT: Record<string, string> = {
  'text/plain': '.txt',
  'text/markdown': '.md',
  'text/csv': '.csv',
  'application/json': '.json',
};

function looksLikeText(b: Buffer): boolean {
  if (b.length === 0) return false;
  if (b.includes(0)) return false;
  // strict UTF-8 check on what we have (the last char may be cut in half: allow that)
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(b.subarray(0, Math.max(0, b.length - 4)));
    return true;
  } catch {
    return false;
  }
}

/**
 * @param head the first ~4 KB of the file
 * @param declared the type the browser sent (only used to pick between same-container formats)
 */
export function sniff(head: Buffer, declared = ''): Sniffed | null {
  const b = head;
  if (at(b, 0, [0xff, 0xd8, 0xff])) return { mime: 'image/jpeg', ext: '.jpg', kind: 'image' };
  if (at(b, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    return { mime: 'image/png', ext: '.png', kind: 'image' };
  if (ascii(b, 0, 'GIF87a') || ascii(b, 0, 'GIF89a')) return { mime: 'image/gif', ext: '.gif', kind: 'image' };
  if (ascii(b, 0, 'RIFF') && ascii(b, 8, 'WEBP')) return { mime: 'image/webp', ext: '.webp', kind: 'image' };
  if (ascii(b, 0, 'RIFF') && ascii(b, 8, 'WAVE')) return { mime: 'audio/wav', ext: '.wav', kind: 'audio' };
  if (ascii(b, 4, 'ftyp')) {
    const brand = b.toString('latin1', 8, 12);
    if (brand === 'avif' || brand === 'avis') return { mime: 'image/avif', ext: '.avif', kind: 'image' };
    if (brand === 'qt  ') return { mime: 'video/quicktime', ext: '.mov', kind: 'video' };
    if (brand.startsWith('M4A')) return { mime: 'audio/mp4', ext: '.m4a', kind: 'audio' };
    if (['heic', 'heix', 'mif1', 'msf1'].includes(brand)) return null; // HEIC: browsers can't show it
    return { mime: 'video/mp4', ext: '.mp4', kind: 'video' };
  }
  if (at(b, 0, [0x1a, 0x45, 0xdf, 0xa3])) return { mime: 'video/webm', ext: '.webm', kind: 'video' };
  if (ascii(b, 0, 'ID3') || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0))
    return { mime: 'audio/mpeg', ext: '.mp3', kind: 'audio' };
  if (ascii(b, 0, 'OggS')) return { mime: 'audio/ogg', ext: '.ogg', kind: 'audio' };
  if (ascii(b, 0, '%PDF-')) return { mime: 'application/pdf', ext: '.pdf', kind: 'file' };
  if (at(b, 0, [0x50, 0x4b, 0x03, 0x04]) || at(b, 0, [0x50, 0x4b, 0x05, 0x06])) {
    if (ZIP_DOCS[declared]) return { mime: declared, ext: ZIP_DOCS[declared], kind: 'file' };
    return { mime: 'application/zip', ext: '.zip', kind: 'file' };
  }
  if (ascii(b, 0, 'Rar!\x1a\x07')) return { mime: 'application/vnd.rar', ext: '.rar', kind: 'file' };
  if (at(b, 0, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]))
    return { mime: 'application/x-7z-compressed', ext: '.7z', kind: 'file' };
  const saysText = !declared || declared === 'application/octet-stream' || !!TEXT[declared];
  if (saysText && looksLikeText(b)) {
    const mime = TEXT[declared] ? declared : 'text/plain';
    return { mime, ext: TEXT[mime], kind: 'file' };
  }
  return null;
}

/** Human list of what's accepted, for error messages */
export const ACCEPTED_DESCRIPTION =
  'images (JPG, PNG, GIF, WebP, AVIF), video (MP4, WebM, MOV), audio (MP3, OGG, WAV, M4A), PDF, Office documents, text, ZIP, RAR or 7z';
