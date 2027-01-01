import os from 'os';
import sharp from 'sharp';
import { Message } from '../models/Message';
import { DirectMessage } from '../models/DirectMessage';
import { User } from '../models/User';
import { Server } from '../models/Server';
import { Webhook } from '../models/Webhook';
import type { Metadata, Sharp } from 'sharp';
import { Upload, type IUploadVariant } from '../models/Upload';
import type { KindRule } from '../config/uploadKinds';
import type { Sniffed } from '../utils/sniff';
import { INLINE_EXT, newKey, storage } from './storage';
import { myTurn } from '../utils/counters';

/** Pictures bigger than this many pixels are refused (decompression bombs). */
const MAX_PIXELS = 50_000_000;

// sharp counts the machine's cores, not the container's share; every extra thread costs memory
sharp.concurrency(os.availableParallelism());

let last: Promise<unknown> = Promise.resolve();
/**
 * One file at a time: a big photo takes hundreds of MB while it is re-encoded, so a few at once
 * would run the server out of memory and take everyone offline.
 * shortcut: one line for the whole server, move to a worker when people wait long for uploads
 */
function inTurn<T>(job: () => Promise<T>): Promise<T> {
  const run = last.then(job);
  last = run.catch(() => undefined);
  return run;
}

export class MediaError extends Error {
  constructor(
    message: string,
    public status = 422
  ) {
    super(message);
  }
}

export interface Processed {
  key: string;
  url: string;
  mime: string;
  size: number;
  width?: number;
  height?: number;
  variants: Record<string, IUploadVariant>;
}

const animatedFormat = (s: Sniffed) => s.mime === 'image/gif' || s.mime === 'image/webp';

async function save(folder: string, data: Buffer, mime: string, ext: string, downloadName?: string) {
  const key = newKey(folder, ext);
  await storage.put(key, data, mime, downloadName);
  return { key, url: storage.publicUrl(key) };
}

async function webpVariant(folder: string, pipeline: Sharp): Promise<IUploadVariant & { size: number }> {
  const { data, info } = await pipeline.webp({ quality: 85, effort: 4 }).toBuffer({ resolveWithObject: true });
  const saved = await save(folder, data, 'image/webp', '.webp');
  return { ...saved, width: info.width, height: info.pageHeight ?? info.height, size: data.length };
}

/** `raw` may be a function, so the bytes are only read into memory when the file's turn comes. */
export const processFile = (
  raw: Buffer | (() => Promise<Buffer>),
  rule: KindRule,
  sniffed: Sniffed,
  name: string
): Promise<Processed> => inTurn(async () => clean(typeof raw === 'function' ? await raw() : raw, rule, sniffed, name));

/**
 * Turn a checked upload into what's served. Pictures are always re-encoded, which drops
 * EXIF (camera, GPS position), fixes rotation and catches files that only pretend to be images.
 */
async function clean(raw: Buffer, rule: KindRule, sniffed: Sniffed, name: string): Promise<Processed> {
  const folder = rule.folder;
  if (sniffed.kind !== 'image' || !rule.image) {
    // video, audio, documents: stored as they came; anything a browser shouldn't render inline downloads
    const download = INLINE_EXT.has(sniffed.ext)
      ? undefined
      : `${name.replace(/\.[^.]*$/, '') || 'file'}${sniffed.ext}`;
    const saved = await save(folder, raw, sniffed.mime, sniffed.ext, download);
    return { ...saved, mime: sniffed.mime, size: raw.length, variants: {} };
  }

  const animated = animatedFormat(sniffed);
  const base = () => sharp(raw, { animated, limitInputPixels: MAX_PIXELS }).rotate();
  let meta: Metadata;
  try {
    meta = await sharp(raw, { limitInputPixels: MAX_PIXELS }).metadata();
  } catch {
    throw new MediaError("That picture couldn't be read. It may be damaged or too large.");
  }
  if (!meta.width || !meta.height) throw new MediaError("That picture couldn't be read.");

  try {
    const spec = rule.image;
    const variants: Record<string, IUploadVariant> = {};
    if (spec.mode === 'square') {
      let topSize = 0;
      for (const s of spec.sizes) {
        const v = await webpVariant(folder, base().resize(s, s, { fit: 'cover', position: 'attention' }));
        variants[String(s)] = { key: v.key, url: v.url, width: v.width, height: v.height };
        if (s === Math.max(...spec.sizes)) topSize = v.size;
      }
      const top = variants[String(Math.max(...spec.sizes))];
      return {
        key: top.key,
        url: top.url,
        mime: 'image/webp',
        size: topSize,
        width: top.width,
        height: top.height,
        variants,
      };
    }
    if (spec.mode === 'wide') {
      let topSize = 0;
      for (const w of spec.widths) {
        const v = await webpVariant(
          folder,
          base().resize(w, Math.round(w / spec.ratio), {
            fit: 'cover',
            position: 'attention',
            withoutEnlargement: false,
          })
        );
        variants[String(w)] = { key: v.key, url: v.url, width: v.width, height: v.height };
        if (w === Math.max(...spec.widths)) topSize = v.size;
      }
      const top = variants[String(Math.max(...spec.widths))];
      return {
        key: top.key,
        url: top.url,
        mime: 'image/webp',
        size: topSize,
        width: top.width,
        height: top.height,
        variants,
      };
    }
    if (spec.mode === 'fit') {
      const v = await webpVariant(
        folder,
        base().resize(spec.box, spec.box, { fit: 'inside', withoutEnlargement: true })
      );
      return {
        key: v.key,
        url: v.url,
        mime: 'image/webp',
        size: v.size,
        width: v.width,
        height: v.height,
        variants: {},
      };
    }

    // attachments: the cleaned original plus a small preview
    let original: { key: string; url: string; size: number; mime: string };
    if (sniffed.mime === 'image/gif') {
      // GIFs carry no EXIF; re-encoding would hurt the animation, so they're kept as sent
      const saved = await save(folder, raw, 'image/gif', '.gif');
      original = { ...saved, size: raw.length, mime: 'image/gif' };
    } else {
      const p = base();
      const out =
        sniffed.mime === 'image/png'
          ? await p.png({ compressionLevel: 9 }).toBuffer()
          : sniffed.mime === 'image/webp'
            ? await p.webp({ quality: 90 }).toBuffer()
            : sniffed.mime === 'image/avif'
              ? await p.avif({ quality: 60 }).toBuffer()
              : await p.jpeg({ quality: 90, mozjpeg: true }).toBuffer();
      const saved = await save(folder, out, sniffed.mime, sniffed.ext);
      original = { ...saved, size: out.length, mime: sniffed.mime };
    }
    const rotated = (meta.orientation ?? 1) >= 5; // 90° turns swap width and height
    const width = rotated ? meta.height : meta.width;
    const height = rotated ? meta.width : (meta.pageHeight ?? meta.height);
    if ((meta.pages ?? 1) === 1) {
      // (animated pictures get no preview: it would be a still)
      const thumb = await webpVariant(
        folder,
        sharp(raw, { limitInputPixels: MAX_PIXELS })
          .rotate()
          .resize(spec.thumb, spec.thumb, { fit: 'inside', withoutEnlargement: true })
      );
      variants.thumb = { key: thumb.key, url: thumb.url, width: thumb.width, height: thumb.height };
    }
    return { key: original.key, url: original.url, mime: original.mime, size: original.size, width, height, variants };
  } catch (err) {
    if (err instanceof MediaError) throw err;
    throw new MediaError("That picture couldn't be processed. Try a different file.");
  }
}

/** Every stored key of an upload (raw, final and sizes), for deleting it. */
export function keysOf(u: { rawKey?: string; key?: string; variants?: Record<string, IUploadVariant> }): string[] {
  return [u.rawKey, u.key, ...Object.values(u.variants ?? {}).map((v) => v.key)].filter((k): k is string => !!k);
}

/** Uploads never finished within an hour: delete their bytes and records. */
export async function cleanupPendingUploads(olderThanMs = 60 * 60_000): Promise<number> {
  const stale = await Upload.find({ status: 'pending', createdAt: { $lt: new Date(Date.now() - olderThanMs) } })
    .limit(500)
    .lean();
  if (!stale.length) return 0;
  await storage.remove(stale.flatMap((u) => keysOf(u)));
  await Upload.deleteMany({ _id: { $in: stale.map((u) => u._id) } });
  return stale.length;
}

/** Of these URLs, the ones something still shows (a message, a profile, a server, a webhook). */
async function urlsInUse(urls: string[]): Promise<Set<string>> {
  const used = new Set<string>();
  const add = (v: unknown) => typeof v === 'string' && used.add(v);
  const $in = urls;
  const [msgs, dms, users, servers, hooks, hookMsgs] = await Promise.all([
    Message.find({ 'attachments.url': { $in } }, { 'attachments.url': 1 }).lean(),
    DirectMessage.find({ 'attachments.url': { $in } }, { 'attachments.url': 1 }).lean(),
    User.find({ $or: [{ avatar: { $in } }, { banner: { $in } }] }, { avatar: 1, banner: 1 }).lean(),
    Server.find(
      { $or: [{ icon: { $in } }, { banner: { $in } }, { 'members.avatar': { $in } }] },
      { icon: 1, banner: 1, 'members.avatar': 1 }
    ).lean(),
    Webhook.find({ avatar: { $in } }, { avatar: 1 }).lean(),
    Message.find({ 'webhook.avatar': { $in } }, { 'webhook.avatar': 1 }).lean(),
  ]);
  for (const m of [...msgs, ...dms]) m.attachments?.forEach((a) => add(a.url));
  for (const u of users) [u.avatar, u.banner].forEach(add);
  for (const s of servers) [s.icon, s.banner, ...(s.members ?? []).map((m) => m.avatar)].forEach(add);
  for (const h of hooks) add(h.avatar);
  for (const m of hookMsgs) add(m.webhook?.avatar);
  return used;
}

/**
 * Files are only removed when nobody can need them any more, like Discord/Telegram:
 *  - uploaded but never used (picked, then not sent): after a day
 *  - their message was deleted: 7 days later (time for reports and moderators to look)
 * Anything found in use (also a deleted message's file someone reposted) is kept and marked used.
 * Files in use are never swept, and there is no storage quota.
 */
export async function cleanupUnusedUploads(batch = 300): Promise<number> {
  const now = Date.now();
  const due = await Upload.find({
    status: 'ready',
    $or: [
      { usedAt: null, releasedAt: null, createdAt: { $lt: new Date(now - 24 * 3600_000) } },
      { releasedAt: { $lt: new Date(now - 7 * 24 * 3600_000) } },
    ],
  })
    .limit(batch)
    .lean();
  if (!due.length) return 0;
  const used = await urlsInUse(due.flatMap((u) => u.urls ?? []));
  const inUse = (u: (typeof due)[number]) => !u.urls?.length || u.urls.some((url) => used.has(url));
  const gone = due.filter((u) => !inUse(u));
  const kept = due.filter(inUse);
  if (gone.length) {
    await storage.remove(gone.flatMap((u) => keysOf(u)));
    await Upload.deleteMany({ _id: { $in: gone.map((u) => u._id) } });
  }
  if (kept.length) {
    await Upload.updateMany(
      { _id: { $in: kept.map((u) => u._id) } },
      { $set: { usedAt: new Date() }, $unset: { releasedAt: 1 } }
    );
  }
  return gone.length;
}

/** What showed these files is gone (a message, channel, server or account): they go in 7 days. */
export async function releaseUploads(urls: string[]): Promise<void> {
  const list = urls.filter(Boolean);
  if (list.length) await Upload.updateMany({ urls: { $in: list } }, { $set: { releasedAt: new Date() } });
}

export function startUploadCleanup(): NodeJS.Timeout {
  const every = 15 * 60_000;
  const t = setInterval(() => {
    void (async () => {
      if (!(await myTurn('uploads', every))) return;
      await cleanupPendingUploads();
      await cleanupUnusedUploads();
    })().catch((e) => console.error('Upload cleanup error:', e));
  }, every);
  t.unref();
  return t;
}
