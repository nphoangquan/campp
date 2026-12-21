import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { usePendingCaret } from '../../hooks/usePendingCaret';
import { useEmojiStore } from '../../stores/useEmojiStore';
import { useServerStore } from '../../stores/useServerStore';
import { usePlus } from '../../utils/plus';
import {
  customToken,
  emojiDataReady,
  loadEmojiData,
  searchEmoji,
  shortcodeOf,
  withSkin,
  type EmojiItem,
} from './emojiCore';

const MAX = 10;

/** `:par` right before the caret (at the start or after a space), at least two letters. */
function getQuery(value: string, caret: number): { query: string; start: number } | null {
  const m = /(^|\s):([a-zA-Z0-9_+-]{2,32})$/.exec(value.slice(0, caret));
  if (!m) return null;
  return { query: m[2].toLowerCase(), start: caret - m[2].length - 1 };
}

interface Option {
  key: string;
  insert: string;
  /** Frequency key: unicode, or the `<:name:id>` token. */
  freq: string;
  src: string;
  label: string;
  source?: string;
}

interface Props {
  inputRef: React.RefObject<HTMLInputElement | null>;
  value: string;
  onChange: (value: string) => void;
  /** Server emoji from here are listed first. */
  serverId?: string | null;
}

/** Type `:` and two letters to get emoji suggestions; ↑↓ to move, Enter or Tab to pick, Esc to dismiss. */
export default function EmojiAutocomplete({ inputRef, value, onChange, serverId }: Props) {
  const [ready, setReady] = useState(emojiDataReady());
  const [data, setData] = useState<EmojiItem[] | null>(null);
  const [selected, setSelected] = useState(0);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [caret, setCaret] = useState(0);
  const plus = usePlus();
  const byServer = useEmojiStore((s) => s.byServer);
  const skin = useEmojiStore((s) => s.skin);
  const bump = useEmojiStore((s) => s.bump);
  const servers = useServerStore((s) => s.servers);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const placeCaret = usePendingCaret(inputRef, value);

  // track the caret, which value alone doesn't tell us
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    const sync = () => setCaret(el.selectionStart ?? el.value.length);
    sync();
    el.addEventListener('keyup', sync);
    el.addEventListener('click', sync);
    el.addEventListener('select', sync);
    return () => {
      el.removeEventListener('keyup', sync);
      el.removeEventListener('click', sync);
      el.removeEventListener('select', sync);
    };
  }, [inputRef, value]);

  const parsed = getQuery(value, Math.min(caret, value.length));
  const hasColon = value.includes(':');
  const active = !!parsed && dismissed !== `${parsed.start}:${parsed.query}`;

  useEffect(() => {
    // any colon, not only a name being typed: sending turns a pasted :fire: into the emoji too
    if (!hasColon || data) return;
    loadEmojiData()
      .then((d) => {
        setData(d);
        setReady(true);
      })
      .catch(() => {});
  }, [hasColon, data]);

  const options = useMemo<Option[]>(() => {
    if (!active || !parsed) return [];
    const q = parsed.query;
    const out: Option[] = [];
    // this server's own emoji (none in DMs; with Camp Plus, every server you're in), then the shared set
    const usable = servers
      .filter((s) => s._id === serverId || plus)
      .sort((a, b) => Number(b._id === serverId) - Number(a._id === serverId));
    for (const here of usable)
      for (const e of byServer[here._id] ?? []) {
        if (out.length >= MAX) break;
        const name = e.name.toLowerCase();
        if (name.startsWith(q) || (q.length >= 3 && name.includes(q))) {
          out.push({
            key: e._id,
            insert: `:${e.name}: `,
            freq: customToken(e),
            src: e.url,
            label: e.name,
            source: here.name,
          });
        }
      }
    if (ready && data) {
      for (const e of searchEmoji(data, q, MAX)) {
        if (out.length >= MAX) break;
        const { u, h } = withSkin(e, skin);
        out.push({ key: e.h, insert: `${u} `, freq: e.u, src: `/twemoji/${h}.svg`, label: shortcodeOf(e) });
      }
    }
    return out;
  }, [active, parsed?.query, servers, serverId, byServer, ready, data, skin, plus]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => setSelected(0), [parsed?.query]);
  useEffect(() => {
    itemRefs.current[selected]?.scrollIntoView({ block: 'nearest' });
  }, [selected]);

  const choose = useCallback(
    (opt: Option) => {
      const el = inputRef.current;
      if (!el || !parsed) return;
      const end = el.selectionStart ?? value.length;
      const next = value.slice(0, parsed.start) + opt.insert + value.slice(end);
      const pos = parsed.start + opt.insert.length;
      bump(opt.freq);
      placeCaret(pos);
      setCaret(pos);
      onChange(next);
    },
    [inputRef, parsed, value, onChange, bump, placeCaret]
  );

  // Capture phase on window, so Enter picks a suggestion instead of sending the message.
  useEffect(() => {
    if (!options.length) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target !== inputRef.current) return;
      const stop = () => {
        e.preventDefault();
        e.stopPropagation();
      };
      if (e.key === 'ArrowDown') {
        stop();
        setSelected((i) => (i + 1) % options.length);
      } else if (e.key === 'ArrowUp') {
        stop();
        setSelected((i) => (i - 1 + options.length) % options.length);
      } else if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') {
        stop();
        choose(options[selected]);
      } else if (e.key === 'Escape') {
        stop();
        if (parsed) setDismissed(`${parsed.start}:${parsed.query}`);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [options, selected, choose, inputRef, parsed]);

  if (!options.length || !parsed) return null;
  const anchor = inputRef.current?.parentElement?.getBoundingClientRect();
  if (!anchor) return null;

  return createPortal(
    <div
      role="listbox"
      aria-label="Emoji suggestions"
      className="pop fixed z-[100] rounded-xl overflow-hidden flex flex-col"
      style={{
        top: anchor.top - 8,
        left: anchor.left,
        width: anchor.width,
        transform: 'translateY(-100%)',
        maxHeight: 360,
      }}
    >
      <p className="px-3 pt-2.5 pb-1.5 text-fg-3 text-[11px] font-semibold uppercase tracking-[0.08em] truncate shrink-0">
        Emoji matching <span className="text-fg normal-case tracking-normal">:{parsed.query}</span>
      </p>
      <div className="overflow-y-auto px-1 pb-1">
        {options.map((o, i) => (
          <button
            key={o.key}
            ref={(el) => {
              itemRefs.current[i] = el;
            }}
            type="button"
            role="option"
            aria-selected={i === selected}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => choose(o)}
            onMouseEnter={() => setSelected(i)}
            className={`w-full flex items-center gap-3 px-2.5 h-10 rounded-lg text-left cursor-pointer ${i === selected ? 'bg-surface-2' : ''}`}
          >
            <img src={o.src} alt="" className="w-6 h-6 object-contain shrink-0" draggable={false} />
            <span className="flex-1 min-w-0 text-sm font-semibold text-fg truncate">:{o.label}:</span>
            {o.source && <span className="text-xs text-fg-3 truncate max-w-[40%]">{o.source}</span>}
          </button>
        ))}
      </div>
    </div>,
    document.body
  );
}
