/**
 * Camp's emoji core. Art is Twemoji, bundled under /twemoji (see scripts/build-emoji.mjs);
 * names, groups and keywords come from emojibase, loaded once from /emoji/data.json.
 * Server emoji travel in text as `<:name:id>` (animated: `<a:name:id>`).
 */

export interface EmojiItem {
  /** Unicode character(s). */
  u: string;
  /** Twemoji file name, without .svg. */
  h: string;
  /** English name, e.g. "grinning face". */
  n: string;
  /** emojibase group index. */
  g: number;
  /** Shortcodes, most familiar first: "thumbsup", "+1". */
  s: string[];
  /** Search keywords, space separated. */
  t?: string;
  /** Five skin tones: [unicode, file]. */
  k?: [string, string][];
}

export interface Category {
  id: number;
  label: string;
}

/** emojibase groups (2 = skin-tone components, skipped). */
export const CATEGORIES: Category[] = [
  { id: 0, label: 'Smileys & Emotion' },
  { id: 1, label: 'People & Body' },
  { id: 3, label: 'Animals & Nature' },
  { id: 4, label: 'Food & Drink' },
  { id: 5, label: 'Travel & Places' },
  { id: 6, label: 'Activities' },
  { id: 7, label: 'Objects' },
  { id: 8, label: 'Symbols' },
  { id: 9, label: 'Flags' },
];

export const SKIN_TONES = ['Default', 'Light', 'Medium-light', 'Medium', 'Medium-dark', 'Dark'];

let dataPromise: Promise<EmojiItem[]> | null = null;
let byUnicode: Map<string, EmojiItem> | null = null;
let byShortcode: Map<string, EmojiItem> | null = null;

export function loadEmojiData(): Promise<EmojiItem[]> {
  if (!dataPromise) {
    dataPromise = fetch('/emoji/data.json')
      .then((r) => {
        if (!r.ok) throw new Error(`emoji data ${r.status}`);
        return r.json() as Promise<EmojiItem[]>;
      })
      .then((list) => {
        byUnicode = new Map();
        byShortcode = new Map();
        for (const e of list) {
          byUnicode.set(stripVS(e.u), e);
          e.k?.forEach(([u]) => byUnicode!.set(stripVS(u), e));
          for (const s of e.s) if (!byShortcode.has(s)) byShortcode.set(s, e);
        }
        return list;
      })
      .catch((err) => {
        dataPromise = null;
        throw err;
      });
  }
  return dataPromise;
}

/** Sync lookups; null until loadEmojiData() resolves. */
export const emojiByUnicode = (u: string) => byUnicode?.get(stripVS(u)) ?? null;
export const emojiByShortcode = (s: string) => byShortcode?.get(s) ?? null;
export const emojiDataReady = () => byUnicode !== null;

const stripVS = (s: string) => s.replace(/️/g, '');

/** Twemoji file for any emoji string: code points in hex, FE0F dropped unless the sequence has a ZWJ. */
export function twemojiFile(emoji: string): string {
  const cps = Array.from(emoji).map((c) => c.codePointAt(0)!.toString(16));
  const hasZwj = cps.includes('200d');
  return (hasZwj ? cps : cps.filter((c) => c !== 'fe0f')).join('-');
}

export const twemojiUrl = (emoji: string) => `/twemoji/${twemojiFile(emoji)}.svg`;

/** Apply a skin tone (1–5) to an emoji that supports one. */
export function withSkin(e: EmojiItem, tone: number): { u: string; h: string } {
  if (tone > 0 && e.k) {
    const [u, h] = e.k[tone - 1];
    return { u, h };
  }
  return { u: e.u, h: e.h };
}

/** Best label to show for an emoji: its first shortcode, else its name. */
export const shortcodeOf = (e: EmojiItem) =>
  e.s.find((s) => /^[a-z]/.test(s)) ?? e.s[0] ?? e.n.replace(/[^a-z0-9]+/gi, '_').toLowerCase();

export function searchEmoji(list: EmojiItem[], query: string, limit = 400): EmojiItem[] {
  const q = query.trim().toLowerCase().replace(/^:|:$/g, '');
  if (!q) return [];
  const exact: EmojiItem[] = [];
  const prefix: EmojiItem[] = [];
  const rest: EmojiItem[] = [];
  for (const e of list) {
    if (e.s.some((s) => s === q)) exact.push(e);
    else if (e.s.some((s) => s.startsWith(q)) || e.n.toLowerCase().startsWith(q)) prefix.push(e);
    else if (
      e.n.toLowerCase().includes(q) ||
      e.s.some((s) => s.includes(q)) ||
      e.t?.split(' ').some((t) => t.startsWith(q))
    )
      rest.push(e);
  }
  // shorter names first, so ":fir" offers fire before firefighter
  const best = (e: EmojiItem) =>
    Math.min(
      ...e.s.filter((s) => s.startsWith(q)).map((s) => s.length),
      e.n.toLowerCase().startsWith(q) ? e.n.length : 99
    );
  prefix.sort((a, b) => best(a) - best(b));
  return [...exact, ...prefix, ...rest].slice(0, limit);
}

/* ---------- parsing message text ---------- */

export const CUSTOM_EMOJI_RE = /<(a?):([a-zA-Z0-9_]{2,32}):([a-f0-9]{24})>/;

/**
 * One emoji: a flag pair, a keycap, or a pictograph with optional VS16 / skin tone,
 * joined by ZWJ into sequences. Built on Unicode properties, so no 40 KB regex ships.
 */
const PIC = String.raw`\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?`;
const TAGS = String.raw`[\u{E0020}-\u{E007F}]*`; // subdivision flags (England, Scotland, Wales)
export const UNICODE_EMOJI_SOURCE =
  String.raw`\p{Regional_Indicator}{2}|[#*0-9]\uFE0F?\u20E3|` + `${PIC}${TAGS}(?:${String.raw`\u200D`}${PIC})*`;

/** ©, ® and ™ stay text unless written with VS16, as in most chat apps. */
const TEXT_DEFAULT = new Set(['©', '®', '™']);

export type EmojiPart =
  | { type: 'text'; text: string }
  | { type: 'unicode'; text: string }
  | { type: 'custom'; name: string; id: string; animated: boolean; text: string };

export function splitEmoji(text: string): EmojiPart[] {
  const re = new RegExp(`${CUSTOM_EMOJI_RE.source}|${UNICODE_EMOJI_SOURCE}`, 'gu');
  const parts: EmojiPart[] = [];
  let last = 0;
  for (const m of text.matchAll(re)) {
    const i = m.index!;
    if (m[2]) {
      if (i > last) parts.push({ type: 'text', text: text.slice(last, i) });
      parts.push({ type: 'custom', animated: m[1] === 'a', name: m[2], id: m[3], text: m[0] });
    } else {
      if (TEXT_DEFAULT.has(m[0])) continue;
      if (i > last) parts.push({ type: 'text', text: text.slice(last, i) });
      parts.push({ type: 'unicode', text: m[0] });
    }
    last = i + m[0].length;
  }
  if (last < text.length) parts.push({ type: 'text', text: text.slice(last) });
  // merge neighbouring text parts left by skipped matches
  return parts.reduce<EmojiPart[]>((acc, p) => {
    const prev = acc[acc.length - 1];
    if (p.type === 'text' && prev?.type === 'text') prev.text += p.text;
    else acc.push(p);
    return acc;
  }, []);
}

/** Messages made only of emoji (up to 27, like Discord) render large. */
export function isJumbo(text: string): boolean {
  if (!text || text.length > 400) return false;
  const parts = splitEmoji(text.trim());
  let n = 0;
  for (const p of parts) {
    if (p.type === 'text') {
      if (p.text.trim()) return false;
    } else n++;
  }
  return n > 0 && n <= 27;
}

export const customToken = (e: { name: string; _id: string; animated?: boolean }) =>
  `<${e.animated ? 'a' : ''}:${e.name}:${e._id}>`;

/**
 * On send: turn `:name:` into a server emoji token when one matches, else into the unicode
 * emoji with that shortcode. Code spans are left alone. The composer shows `:name:`, never ids.
 */
export function encodeShortcodes(
  text: string,
  findCustom: (name: string) => { name: string; _id: string; animated?: boolean } | undefined
): string {
  const re = /(```[\s\S]*?```|`[^`\n]*`|<a?:[a-zA-Z0-9_]{2,32}:[a-f0-9]{24}>)|:([a-zA-Z0-9_+-]{2,32}):/g;
  return text.replace(re, (whole, skip: string | undefined, name: string | undefined) => {
    if (skip || !name) return whole;
    const custom = findCustom(name);
    if (custom) return customToken(custom);
    const uni = emojiByShortcode(name.toLowerCase());
    return uni ? uni.u : whole;
  });
}

export const DEFAULT_QUICK_REACTIONS = ['👍', '❤️', '😂', '🔥', '✅', '👀'];
