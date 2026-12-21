import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import { createPortal } from 'react-dom';
import { useEmojiStore } from '../../stores/useEmojiStore';
import { useServerStore } from '../../stores/useServerStore';
import type { CustomEmoji } from '../../services/api/server.api';
import { initials } from '../../utils/identity';
import { usePlus } from '../../utils/plus';
import {
  Activity,
  Clock,
  Flag,
  Food,
  HandWaving,
  Heart,
  Lightbulb,
  PawPrint,
  Plane,
  Search,
  Smile,
  X,
} from '../ui/icons';
import {
  CATEGORIES,
  SKIN_TONES,
  customToken,
  loadEmojiData,
  searchEmoji,
  shortcodeOf,
  withSkin,
  type EmojiItem,
} from './emojiCore';

type IconC = ComponentType<{ className?: string }>;

const CATEGORY_ICONS: Record<number, IconC> = {
  0: Smile,
  1: HandWaving,
  3: PawPrint,
  4: Food,
  5: Plane,
  6: Activity,
  7: Lightbulb,
  8: Heart,
  9: Flag,
};

/** Shown under Frequently Used until the person has picked a few of their own. */
const STARTER = ['👍', '❤️', '😂', '🔥', '✅', '😮', '😢', '🎉', '👀', '🙏', '💯', '😅'];

const CELL = 40;

const TONE_HEX = ['', '1f3fb', '1f3fc', '1f3fd', '1f3fe', '1f3ff'];
/** Raised hand in a skin tone, for the tone switch. */
const handFile = (tone: number) => `/twemoji/270b${tone ? `-${TONE_HEX[tone]}` : ''}.svg`;

interface Cell {
  key: string;
  /** What gets inserted / reacted with: unicode, or `<:name:id>`. */
  value: string;
  /** Frequency key: base unicode (no skin tone) or the custom token. */
  freqKey: string;
  src: string;
  label: string;
  source: string;
}

interface Section {
  id: string;
  title: string;
  icon?: IconC;
  serverIcon?: { name: string; icon: string };
  cells: Cell[];
}

const unicodeCell = (e: EmojiItem, skin: number, source: string, keyPrefix = ''): Cell => {
  const { u, h } = withSkin(e, skin);
  return { key: keyPrefix + e.h, value: u, freqKey: e.u, src: `/twemoji/${h}.svg`, label: shortcodeOf(e), source };
};

const customCell = (e: CustomEmoji, serverName: string, keyPrefix = ''): Cell => ({
  key: keyPrefix + e._id,
  value: customToken(e),
  freqKey: customToken(e),
  src: e.url,
  label: e.name,
  source: serverName,
});

export interface EmojiPickerProps {
  /** Rect of the button that opened the picker; the picker sits above it, or below if there's no room. */
  anchor: DOMRect;
  onSelect: (value: string) => void;
  onClose: () => void;
  /** Heading read by screen readers. */
  label?: string;
  /**
   * The server whose own emoji can be used here (its pack shows after Frequently used).
   * Leave empty in DMs. With Camp Plus, the packs of every other server you're in follow.
   */
  serverId?: string | null;
}

/**
 * Camp's emoji picker: search, a category rail, Frequently Used, the current server's own emoji
 * (if it has any), the shared unicode set, skin tones and a preview footer. Shift-click picks several without closing.
 */
export default function EmojiPicker({
  anchor,
  onSelect,
  onClose,
  label = 'Emoji picker',
  serverId = null,
}: EmojiPickerProps) {
  const [data, setData] = useState<EmojiItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState('');
  const [preview, setPreview] = useState<Cell | null>(null);
  const [activeSection, setActiveSection] = useState('frequent');
  const [skinOpen, setSkinOpen] = useState(false);
  const [cols, setCols] = useState(9);

  const skin = useEmojiStore((s) => s.skin);
  const setSkin = useEmojiStore((s) => s.setSkin);
  const frequent = useEmojiStore((s) => s.frequent);
  const bump = useEmojiStore((s) => s.bump);
  const loadServer = useEmojiStore((s) => s.loadServer);
  const byServer = useEmojiStore((s) => s.byServer);
  const servers = useServerStore((s) => s.servers);
  const plus = usePlus();
  // this server's pack first; with Camp Plus, every other server you're in follows
  const packs = useMemo(
    () =>
      servers
        .filter((s) => s._id === serverId || plus)
        .sort((a, b) => Number(b._id === serverId) - Number(a._id === serverId))
        .map((s) => ({ server: s, emojis: byServer[s._id] ?? [] }))
        .filter((p) => p.emojis.length > 0),
    [servers, byServer, serverId, plus]
  );

  const panelRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const kbdIndex = useRef(-1);
  const restoreFocus = useRef<HTMLElement | null>(document.activeElement as HTMLElement | null);

  const load = useCallback(() => {
    setFailed(false);
    loadEmojiData()
      .then(setData)
      .catch(() => setFailed(true));
  }, []);
  useEffect(load, [load]);
  useEffect(() => {
    if (serverId) loadServer(serverId);
  }, [serverId, loadServer]);

  // Give focus back on close, unless the opener already moved it (the composer takes it after a pick).
  useEffect(() => {
    const back = restoreFocus.current;
    return () => {
      if (document.activeElement === document.body) back?.focus?.({ preventScroll: true });
    };
  }, []);

  /* ---------- sections ---------- */
  const sections = useMemo<Section[]>(() => {
    if (!data) return [];
    const byU = new Map(data.map((e) => [e.u, e]));
    const out: Section[] = [];

    // Frequently used
    const ranked = Object.entries(frequent)
      .sort((a, b) => b[1] - a[1])
      .map(([k]) => k);
    const freqCells: Cell[] = [];
    for (const k of ranked.length >= 6 ? ranked : [...ranked, ...STARTER.filter((s) => !ranked.includes(s))]) {
      if (freqCells.length >= cols * 2) break;
      if (k.startsWith('<')) {
        // a server emoji only counts here if it can be used here
        const id = k.slice(k.lastIndexOf(':') + 1, -1);
        for (const p of packs) {
          const ce = p.emojis.find((e) => e._id === id);
          if (ce) freqCells.push(customCell(ce, p.server.name, 'f-'));
        }
      } else {
        const e = byU.get(k);
        if (e) freqCells.push(unicodeCell(e, skin, 'Frequently used', 'f-'));
      }
    }
    if (freqCells.length) out.push({ id: 'frequent', title: 'Frequently used', icon: Clock, cells: freqCells });

    // Server emoji: this server's, then (with Plus) the others'
    for (const { server, emojis } of packs) {
      out.push({
        id: `server-${server._id}`,
        title: server.name,
        serverIcon: { name: server.name, icon: server.icon },
        cells: emojis.map((e) => customCell(e, server.name)),
      });
    }

    // Unicode categories
    for (const c of CATEGORIES) {
      out.push({
        id: `cat-${c.id}`,
        title: c.label,
        icon: CATEGORY_ICONS[c.id],
        cells: data.filter((e) => e.g === c.id).map((e) => unicodeCell(e, skin, c.label)),
      });
    }
    return out;
  }, [data, frequent, packs, skin, cols]);

  const results = useMemo<Section[] | null>(() => {
    const q = query.trim().toLowerCase().replace(/^:|:$/g, '');
    if (!q || !data) return null;
    const custom: Cell[] = [];
    for (const { server, emojis } of packs)
      for (const e of emojis) if (e.name.toLowerCase().includes(q)) custom.push(customCell(e, server.name, 'r-'));
    const uni = searchEmoji(data, q).map((e) =>
      unicodeCell(e, skin, CATEGORIES.find((c) => c.id === e.g)?.label ?? '', 'r-')
    );
    return [{ id: 'results', title: 'Search results', icon: Search, cells: [...custom, ...uni] }];
  }, [query, data, packs, skin]);

  const shown = results ?? sections;
  const flat = useMemo(() => shown.flatMap((s) => s.cells), [shown]);

  /* ---------- picking ---------- */
  const pick = useCallback(
    (cell: Cell, keepOpen: boolean) => {
      bump(cell.freqKey);
      onSelect(cell.value);
      if (!keepOpen) onClose();
    },
    [bump, onSelect, onClose]
  );

  /* ---------- layout: columns follow the grid width ---------- */
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setCols(Math.max(5, Math.floor((el.clientWidth - 16) / CELL))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  /* ---------- section tracking for the rail ---------- */
  const onScroll = () => {
    const el = scrollRef.current;
    if (!el || results) return;
    const secs = el.querySelectorAll<HTMLElement>('[data-section]');
    let cur = secs[0]?.dataset.section ?? 'frequent';
    for (const s of secs) if (s.offsetTop - el.offsetTop <= el.scrollTop + 8) cur = s.dataset.section!;
    setActiveSection(cur);
  };
  const jump = (id: string) => {
    setQuery('');
    requestAnimationFrame(() => {
      const el = scrollRef.current;
      const sec = el?.querySelector<HTMLElement>(`[data-section="${id}"]`);
      if (el && sec) el.scrollTop = sec.offsetTop - el.offsetTop;
      setActiveSection(id);
    });
  };

  /* ---------- keyboard: arrows move through the grid, Enter picks ---------- */
  const setKbd = (i: number) => {
    const root = scrollRef.current;
    root?.querySelector('[data-kbd]')?.removeAttribute('data-kbd');
    kbdIndex.current = i;
    if (i < 0) return;
    const btn = root?.querySelector<HTMLElement>(`[data-idx="${i}"]`);
    if (btn) {
      btn.setAttribute('data-kbd', '');
      btn.scrollIntoView({ block: 'nearest' });
      setPreview(flat[i]);
    }
  };
  useEffect(() => {
    // new results: highlight the first one so Enter picks it
    setKbd(results && flat.length ? 0 : -1);
    if (!results) setPreview(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [results]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      if (skinOpen) setSkinOpen(false);
      else onClose();
      return;
    }
    if (!flat.length) return;
    const i = kbdIndex.current;
    const move = (to: number) => {
      e.preventDefault();
      setKbd(Math.max(0, Math.min(flat.length - 1, to)));
    };
    if (e.key === 'ArrowRight') move(i < 0 ? 0 : i + 1);
    else if (e.key === 'ArrowLeft') move(i < 0 ? 0 : i - 1);
    else if (e.key === 'ArrowDown') move(i < 0 ? 0 : i + cols);
    else if (e.key === 'ArrowUp') move(i < 0 ? 0 : i - cols);
    else if (e.key === 'Enter' && i >= 0) {
      e.preventDefault();
      pick(flat[i], e.shiftKey);
    }
  };

  /* ---------- position ---------- */
  const [pos, setPos] = useState<{ left: number; top: number; width: number; height: number; sheet: boolean } | null>(
    null
  );
  useLayoutEffect(() => {
    const place = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      if (vw < 640) {
        setPos({ left: 0, top: Math.round(vh * 0.38), width: vw, height: Math.round(vh * 0.62), sheet: true });
        return;
      }
      const width = Math.min(424, vw - 16);
      const height = Math.min(452, vh - 16);
      const left = Math.max(8, Math.min(anchor.right - width, vw - width - 8));
      const above = anchor.top - height - 8;
      const top = above >= 8 ? above : Math.min(anchor.bottom + 8, vh - height - 8);
      setPos({ left, top, width, height, sheet: false });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [anchor]);

  // Focus search once placed: until then the panel is hidden, and a hidden field can't take focus.
  const placed = pos !== null;
  useEffect(() => {
    if (placed) searchRef.current?.focus({ preventScroll: true });
  }, [placed]);

  const onHover = useCallback((cell: Cell) => setPreview(cell), []);

  return createPortal(
    <>
      <div className="fixed inset-0 z-[99] max-sm:bg-black/40" onMouseDown={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        role="dialog"
        aria-label={label}
        onKeyDown={onKeyDown}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        className={`pop fixed z-[100] flex flex-col overflow-hidden ${pos?.sheet ? 'rounded-t-2xl' : 'rounded-xl'} animate-[pop-in_140ms_ease-out] motion-reduce:animate-none`}
        style={pos ? { left: pos.left, top: pos.top, width: pos.width, height: pos.height } : { visibility: 'hidden' }}
      >
        {/* Search + skin tone */}
        <div className="flex items-center gap-2 p-3 pb-2 shrink-0">
          <label className="flex-1 h-9 flex items-center gap-2 px-2.5 rounded-lg bg-surface-2 focus-within:shadow-[inset_0_0_0_2px_var(--fg-4)]">
            <Search className="w-4 h-4 text-fg-3 shrink-0" />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Find the perfect emoji"
              aria-label="Search emoji"
              className="flex-1 min-w-0 bg-transparent text-sm text-fg placeholder:text-fg-4 outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  searchRef.current?.focus();
                }}
                aria-label="Clear search"
                className="w-5 h-5 rounded flex items-center justify-center text-fg-3 hover:text-fg cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </label>
          <div className="relative">
            <button
              type="button"
              onClick={() => setSkinOpen((o) => !o)}
              aria-label={`Skin tone: ${SKIN_TONES[skin]}`}
              aria-expanded={skinOpen}
              title="Skin tone"
              className="w-9 h-9 rounded-lg flex items-center justify-center hover:bg-surface-2 cursor-pointer"
            >
              <img src={handFile(skin)} alt="" className="w-[22px] h-[22px]" draggable={false} />
            </button>
            {skinOpen && (
              <div
                role="radiogroup"
                aria-label="Skin tone"
                className="pop absolute right-0 top-10 z-10 flex gap-0.5 p-1 rounded-lg"
              >
                {SKIN_TONES.map((name, t) => {
                  return (
                    <button
                      key={name}
                      type="button"
                      role="radio"
                      aria-checked={skin === t}
                      aria-label={name}
                      title={name}
                      onClick={() => {
                        setSkin(t);
                        setSkinOpen(false);
                        searchRef.current?.focus();
                      }}
                      className={`w-8 h-8 rounded-md flex items-center justify-center cursor-pointer ${skin === t ? 'bg-surface-2' : 'hover:bg-surface-2'}`}
                    >
                      <img src={handFile(t)} alt="" className="w-5 h-5" draggable={false} />
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="flex-1 flex min-h-0">
          {/* Category rail */}
          <nav
            aria-label="Emoji categories"
            className="w-12 shrink-0 bg-surface-2 overflow-y-auto py-1.5 flex flex-col items-center gap-0.5 [scrollbar-width:none]"
          >
            {sections.map((s, i) => {
              const active = !results && activeSection === s.id;
              // a hairline between groups: frequent | server emoji | categories
              const divider = i > 0 && (s.id === 'cat-0' || (!!s.serverIcon && !sections[i - 1].serverIcon));
              return (
                <div key={s.id} className="flex flex-col items-center">
                  {divider && <span aria-hidden="true" className="w-6 h-px bg-line-strong my-1" />}
                  <button
                    type="button"
                    onClick={() => jump(s.id)}
                    aria-label={s.title}
                    aria-current={active || undefined}
                    title={s.title}
                    className={`w-9 h-9 rounded-lg flex items-center justify-center cursor-pointer transition-colors ${
                      active ? 'bg-pop text-fg shadow-[var(--shadow-soft)]' : 'text-fg-3 hover:text-fg hover:bg-pop/70'
                    }`}
                  >
                    {s.serverIcon ? (
                      s.serverIcon.icon ? (
                        <img src={s.serverIcon.icon} alt="" className="w-6 h-6 rounded-md object-cover" />
                      ) : (
                        <span className="w-6 h-6 rounded-md bg-raised text-fg-2 text-[10px] font-bold flex items-center justify-center">
                          {initials(s.serverIcon.name)}
                        </span>
                      )
                    ) : s.icon ? (
                      <s.icon className="w-[18px] h-[18px]" />
                    ) : null}
                  </button>
                </div>
              );
            })}
          </nav>

          {/* Grid */}
          <div
            ref={scrollRef}
            onScroll={onScroll}
            className="flex-1 overflow-y-auto overscroll-contain px-2 pb-2 relative"
          >
            {failed ? (
              <div className="h-full flex flex-col items-center justify-center gap-2 text-center px-6">
                <p className="text-sm text-fg-2">Couldn't load emoji.</p>
                <button
                  type="button"
                  onClick={load}
                  className="h-8 px-3 rounded-lg bg-surface-2 text-sm font-semibold text-fg hover:bg-raised cursor-pointer"
                >
                  Try again
                </button>
              </div>
            ) : !data ? (
              <div
                className="grid gap-0 pt-8"
                style={{ gridTemplateColumns: `repeat(${cols}, ${CELL}px)` }}
                aria-busy="true"
              >
                {Array.from({ length: cols * 6 }, (_, i) => (
                  <span key={i} className="w-10 h-10 p-2">
                    <span className="block w-full h-full rounded-full bg-surface-2 animate-pulse motion-reduce:animate-none" />
                  </span>
                ))}
              </div>
            ) : results && results[0].cells.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center gap-1 text-center px-6">
                <img src="/twemoji/1f50d.svg" alt="" className="w-10 h-10 mb-1 opacity-80" />
                <p className="text-sm font-semibold text-fg">No emoji match “{query.trim()}”</p>
                <p className="text-xs text-fg-3">Try a shorter word, like “happy” or “cat”.</p>
              </div>
            ) : (
              <Grid sections={shown} cols={cols} onPick={pick} onHover={onHover} />
            )}
          </div>
        </div>

        {/* Preview (not on phones: there is no hover, and a tap picks) */}
        <div className="max-sm:hidden h-12 shrink-0 flex items-center gap-2.5 px-3 bg-surface-2/60 shadow-[0_-1px_0_var(--line)]">
          {preview ? (
            <>
              <img src={preview.src} alt="" className="w-7 h-7 object-contain shrink-0" draggable={false} />
              <div className="min-w-0 leading-tight">
                <p className="text-sm font-semibold text-fg truncate">:{preview.label}:</p>
                <p className="text-xs text-fg-3 truncate">
                  {preview.source.startsWith('Frequently')
                    ? 'Frequently used'
                    : preview.value.startsWith('<')
                      ? `From ${preview.source}`
                      : preview.source}
                </p>
              </div>
            </>
          ) : (
            <p className="text-xs text-fg-3">Shift-click to pick more than one.</p>
          )}
        </div>
      </div>
    </>,
    document.body
  );
}

interface GridProps {
  sections: Section[];
  cols: number;
  onPick: (cell: Cell, keepOpen: boolean) => void;
  onHover: (cell: Cell) => void;
}

/** Memoised so hovering (which updates the preview) doesn't re-render 1,800 buttons. */
const Grid = memo(function Grid({ sections, cols, onPick, onHover }: GridProps) {
  let idx = 0;
  return (
    <>
      {sections.map((s) => (
        <section key={s.id} data-section={s.id} aria-label={s.title}>
          <h3 className="sticky top-0 z-[1] bg-[var(--pop-bg)] h-8 flex items-center gap-1.5 px-1 text-[11px] font-semibold uppercase tracking-[0.06em] text-fg-3">
            {s.serverIcon ? (
              s.serverIcon.icon ? (
                <img src={s.serverIcon.icon} alt="" className="w-4 h-4 rounded object-cover" />
              ) : null
            ) : s.icon ? (
              <s.icon className="w-3.5 h-3.5" />
            ) : null}
            <span className="truncate">{s.title}</span>
          </h3>
          <div className="grid" style={{ gridTemplateColumns: `repeat(${cols}, ${CELL}px)` }}>
            {s.cells.map((c) => {
              const i = idx++;
              return (
                <button
                  key={c.key}
                  type="button"
                  data-idx={i}
                  onClick={(e) => onPick(c, e.shiftKey)}
                  onMouseEnter={() => onHover(c)}
                  onFocus={() => onHover(c)}
                  aria-label={`:${c.label}:`}
                  className="emoji-cell w-10 h-10 p-1.5 rounded-lg flex items-center justify-center cursor-pointer hover:bg-surface-2 data-[kbd]:bg-surface-2 data-[kbd]:shadow-[inset_0_0_0_2px_var(--fg-4)]"
                >
                  <img
                    src={c.src}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    draggable={false}
                    className="w-7 h-7 object-contain transition-transform duration-100"
                  />
                </button>
              );
            })}
          </div>
        </section>
      ))}
    </>
  );
});
