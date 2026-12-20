import { useEffect, useState, type ReactNode } from 'react';
import { useEmojiStore } from '../../stores/useEmojiStore';
import { useAuthStore } from '../../stores/useAuthStore';
import { isPlus } from '../../utils/plus';
import {
  CUSTOM_EMOJI_RE,
  DEFAULT_QUICK_REACTIONS,
  emojiByShortcode,
  emojiByUnicode,
  emojiDataReady,
  loadEmojiData,
  shortcodeOf,
  splitEmoji,
  twemojiUrl,
} from './emojiCore';

/**
 * Loads names once so tooltips read ":thumbsup:" instead of the raw character. They are only seen on
 * hover, so they wait a moment and leave a slow connection to the messages.
 */
function useEmojiNames() {
  const [, setReady] = useState(emojiDataReady());
  useEffect(() => {
    if (emojiDataReady()) return;
    let alive = true;
    const timer = setTimeout(() => {
      loadEmojiData()
        .then(() => alive && setReady(true))
        .catch(() => {});
    }, 3000);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, []);
}

const labelFor = (u: string) => {
  const e = emojiByUnicode(u);
  return e ? `:${shortcodeOf(e)}:` : u;
};

interface GlyphProps {
  emoji: string;
  className?: string;
  /** Show the shortcode on hover. */
  tooltip?: boolean;
}

/** A unicode emoji drawn with Twemoji; falls back to the system glyph if the art is missing. */
export function TwemojiGlyph({ emoji, className = 'emoji', tooltip = false }: GlyphProps) {
  const [broken, setBroken] = useState(false);
  if (broken) return <span className={`${className} emoji-text`}>{emoji}</span>;
  return (
    <img
      src={twemojiUrl(emoji)}
      alt={emoji}
      title={tooltip ? labelFor(emoji) : undefined}
      draggable={false}
      loading="lazy"
      decoding="async"
      className={className}
      onError={() => setBroken(true)}
    />
  );
}

interface CustomProps {
  id: string;
  name: string;
  className?: string;
  tooltip?: boolean;
}

/** A server emoji; unknown ones (a server you're not in) read as :name:. */
export function CustomEmojiGlyph({ id, name, className = 'emoji', tooltip = true }: CustomProps) {
  const emoji = useEmojiStore((s) => s.byId[id]);
  const resolve = useEmojiStore((s) => s.resolve);
  // emoji from a server you're not in (sent with Camp Plus): fetched by id
  useEffect(() => {
    if (!emoji) resolve(id);
  }, [emoji, id, resolve]);
  if (!emoji) return <span className="text-fg-3">:{name}:</span>;
  return (
    <img
      src={emoji.url}
      alt={`:${emoji.name}:`}
      title={tooltip ? `:${emoji.name}:` : undefined}
      draggable={false}
      loading="lazy"
      decoding="async"
      className={className}
    />
  );
}

/** Either kind, from the stored string (unicode or `<:name:id>`); used for reactions and previews. */
export function AnyEmoji({
  value,
  className = 'emoji',
  tooltip = false,
}: {
  value: string;
  className?: string;
  tooltip?: boolean;
}) {
  useEmojiNames();
  const m = CUSTOM_EMOJI_RE.exec(value);
  if (m) return <CustomEmojiGlyph id={m[3]} name={m[2]} className={className} tooltip={tooltip} />;
  return <TwemojiGlyph emoji={value} className={className} tooltip={tooltip} />;
}

/** Short readable label for a stored emoji: ":thumbsup:" or ":party:". */
export function emojiLabel(value: string): string {
  const m = CUSTOM_EMOJI_RE.exec(value);
  return m ? `:${m[2]}:` : labelFor(value);
}

/** Replace emoji inside a plain text run with images. */
export function renderEmojiText(text: string, keyPrefix: string, jumbo = false): ReactNode[] {
  const cls = jumbo ? 'emoji emoji-jumbo' : 'emoji';
  return splitEmoji(text).map((p, i) => {
    const key = `${keyPrefix}-${i}`;
    if (p.type === 'text') return p.text;
    if (p.type === 'custom') return <CustomEmojiGlyph key={key} id={p.id} name={p.name} className={cls} />;
    return <TwemojiGlyph key={key} emoji={p.text} className={cls} tooltip />;
  });
}

export { useEmojiNames };

/**
 * Your most used emoji first, topped up with defaults. Server emoji only count inside the
 * server they belong to.
 */
export function useQuickReactions(count: number, serverId?: string | null): string[] {
  const frequent = useEmojiStore((s) => s.frequent);
  const byId = useEmojiStore((s) => s.byId);
  const ranked = Object.entries(frequent)
    .sort((a, b) => b[1] - a[1])
    .map(([k]) => k)
    .filter((k) => {
      const m = CUSTOM_EMOJI_RE.exec(k);
      return !m || (!!serverId && byId[m[3]]?.serverId === serverId);
    });
  const out = ranked.slice(0, count);
  for (const d of DEFAULT_QUICK_REACTIONS) if (out.length < count && !out.includes(d)) out.push(d);
  return out;
}

/** A server emoji by name, from the server you're writing in only (none in DMs). */
/** `:name:` → this server's emoji; with Camp Plus, then any server you're in (DMs too). */
export function findCustomEmoji(name: string, serverId?: string | null) {
  const { byServer } = useEmojiStore.getState();
  const here = serverId ? byServer[serverId]?.find((e) => e.name === name) : undefined;
  // another server's emoji never takes over a standard shortcode like :fire:
  if (here || !isPlus(useAuthStore.getState().user) || emojiByShortcode(name.toLowerCase())) return here;
  for (const pack of Object.values(byServer)) {
    const e = pack.find((x) => x.name === name);
    if (e) return e;
  }
  return undefined;
}
