import { Request, Response } from 'express';
import { fetchPage, UnsafeUrlError } from '../utils/publicFetch';

const URL_REGEX = /^https?:\/\/(?:[a-zA-Z0-9-]+\.)+[a-zA-Z]{2,}(?:\/[^\s]*)?$/;
const CACHE_TTL_MS = 60 * 60 * 1000;
const CACHE_MAX = 500;

interface Preview {
  title?: string;
  description?: string;
  image?: string;
  siteName?: string;
}
const previewCache = new Map<string, { data: Preview; expires: number }>();

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
/** "B&#225;o" is "Báo" */
const decode = (text: string) =>
  text.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,4}));/gi, (all, dec, hex, name) => {
    if (name) return ENTITIES[name.toLowerCase()] ?? all;
    const point = dec ? Number(dec) : parseInt(hex, 16);
    return point <= 0x10ffff ? String.fromCodePoint(point) : all;
  });

/** Every pattern here is bounded: the page is someone else's and may be built to make them crawl. */
export function extractOgMeta(html: string): Preview {
  const og: Record<string, string> = {};
  for (const [tag] of html.matchAll(/<meta\b[^<>]{0,2000}>/gi)) {
    const name = /\bproperty=["']og:(title|description|image|site_name)["']/i.exec(tag)?.[1].toLowerCase();
    const content = /\bcontent=(?:"([^"]*)"|'([^']*)')/i.exec(tag);
    const value = decode(content?.[1] ?? content?.[2] ?? '').trim();
    if (name && value) og[name] ??= value;
  }
  const title = og.title ?? decode(/<title\b[^<>]{0,200}>([^<]{1,1000})</i.exec(html)?.[1] ?? '').trim();
  return {
    ...(title && { title: title.slice(0, 200) }),
    ...(og.description && { description: og.description.slice(0, 300) }),
    ...(og.image && { image: og.image }),
    ...(og.site_name && { siteName: og.site_name.slice(0, 100) }),
  };
}

export async function getLinkPreview(req: Request, res: Response): Promise<void> {
  const url = req.query.url as string;
  if (!url || typeof url !== 'string') {
    res.status(400).json({ error: 'URL is required' });
    return;
  }

  const trimmed = url.trim().replace(/\*+$/, '');
  if (!trimmed || trimmed.length > 2048 || !URL_REGEX.test(trimmed)) {
    res.status(400).json({ error: 'Invalid or unsafe URL' });
    return;
  }

  const cached = previewCache.get(trimmed);
  if (cached && cached.expires > Date.now()) {
    res.json({ data: cached.data });
    return;
  }

  try {
    const html = await fetchPage(trimmed);
    if (html === null) {
      res.status(400).json({ error: 'URL does not point to HTML' });
      return;
    }
    const preview = extractOgMeta(html);

    if (!preview.title && !preview.description && !preview.image) {
      res.status(404).json({ error: 'No preview data found' });
      return;
    }

    if (previewCache.size >= CACHE_MAX) previewCache.delete(previewCache.keys().next().value!);
    previewCache.set(trimmed, { data: preview, expires: Date.now() + CACHE_TTL_MS });
    res.json({ data: preview });
  } catch (err) {
    if (err instanceof UnsafeUrlError) {
      res.status(400).json({ error: 'Invalid or unsafe URL' });
      return;
    }
    if (['AbortError', 'TimeoutError'].includes((err as Error).name)) {
      res.status(504).json({ error: 'Request timeout' });
      return;
    }
    res.status(502).json({ error: 'Failed to fetch URL' });
  }
}
