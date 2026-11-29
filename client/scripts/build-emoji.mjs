/**
 * Bundles Twemoji into the app (no CDN):
 *  - copies @twemoji/svg into public/twemoji/<hex>.svg
 *  - writes public/emoji/data.json, a compact list the picker and `:name` autocomplete read
 * Both outputs are generated (gitignored); this runs before `dev` and `build`.
 */
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const svgDir = path.dirname(require.resolve('@twemoji/svg/package.json'));
const outSvg = path.join(root, 'public', 'twemoji');
const outData = path.join(root, 'public', 'emoji');

const compact = require('emojibase-data/en/compact.json');
const iamcal = require('emojibase-data/en/shortcodes/iamcal.json');
const github = require('emojibase-data/en/shortcodes/github.json');
const emojibase = require('emojibase-data/en/shortcodes/emojibase.json');

const svgs = new Set(
  fs
    .readdirSync(svgDir)
    .filter((f) => f.endsWith('.svg'))
    .map((f) => f.slice(0, -4))
);

/** Twemoji drops FE0F from file names unless the sequence has a ZWJ; try both. */
function fileFor(hexcode) {
  const hex = hexcode.toLowerCase();
  if (svgs.has(hex)) return hex;
  const stripped = hex
    .split('-')
    .filter((p) => p !== 'fe0f')
    .join('-');
  if (svgs.has(stripped)) return stripped;
  return null;
}

const list = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
function shortcodes(hexcode) {
  const out = [];
  for (const src of [iamcal, github, emojibase]) for (const s of list(src[hexcode])) if (!out.includes(s)) out.push(s);
  return out;
}

const emojis = [];
let missing = 0;
for (const e of compact) {
  if (e.group === undefined || e.group === 2) continue; // 2 = skin-tone components
  const h = fileFor(e.hexcode);
  if (!h) {
    missing++;
    continue;
  }
  const item = { u: e.unicode, h, n: e.label, g: e.group, o: e.order ?? 0, s: shortcodes(e.hexcode) };
  if (e.tags?.length) item.t = e.tags.join(' ');
  if (e.skins?.length === 5) {
    const skins = e.skins.map((k) => [k.unicode, fileFor(k.hexcode)]);
    if (skins.every((k) => k[1])) item.k = skins;
  }
  emojis.push(item);
}
emojis.sort((a, b) => a.o - b.o);
for (const e of emojis) delete e.o;

fs.mkdirSync(outSvg, { recursive: true });
fs.mkdirSync(outData, { recursive: true });
let copied = 0;
for (const name of svgs) {
  const dest = path.join(outSvg, `${name}.svg`);
  if (!fs.existsSync(dest)) {
    fs.copyFileSync(path.join(svgDir, `${name}.svg`), dest);
    copied++;
  }
}
fs.writeFileSync(path.join(outData, 'data.json'), JSON.stringify(emojis));
console.log(`[emoji] ${emojis.length} emoji (${missing} without art), ${copied} new svg files`);
