import { useEffect, useMemo, useRef, useState } from 'react';
import { Pause, Play } from '../ui/icons';
import { useActivityStore, type ActivityEvent } from '../../stores/useActivityStore';
import { useServerStore } from '../../stores/useServerStore';
import { useAuthStore } from '../../stores/useAuthStore';
import { useVoiceStore } from '../../stores/useVoiceStore';
import { identityColor } from '../../utils/identity';
import { useMediaQuery } from '../../hooks/useMediaQuery';

/*
 * Sentence templates per locale. {name} is rendered in the person's colour and {place}
 * is the channel or room. Whole sentences per language, never name + English verb,
 * so word order can change when Vietnamese copy lands.
 */
const TEMPLATES: Record<string, Record<ActivityEvent['kind'], string>> = {
  en: {
    online: '{name} came online',
    offline: '{name} went offline',
    'voice-join': '{name} joined voice · {place}',
    'voice-leave': '{name} left voice · {place}',
    message: '{name} posted in #{place}',
    join: '{name} joined the server',
  },
  vi: {
    online: '{name} vừa online',
    offline: '{name} đã offline',
    'voice-join': '{name} vào voice · {place}',
    'voice-leave': '{name} rời voice · {place}',
    message: '{name} nhắn trong #{place}',
    join: '{name} vừa vào server',
  },
};
const UI: Record<
  string,
  {
    live: string;
    online: string;
    inVoice: string;
    idle: string;
    quiet: string;
    quietShort: string;
    around: string;
    inRoom: string;
    about: string;
    pause: string;
    play: string;
  }
> = {
  en: {
    live: 'LIVE',
    online: 'online',
    inVoice: 'in voice',
    idle: 'Quiet right now. Messages, voice moves and new members show up here.',
    quiet: 'Quiet · activity from other channels shows up here',
    quietShort: 'Quiet',
    around: 'Around now:',
    inRoom: 'in voice',
    about: 'Live activity in this server: messages in other channels, voice moves and people coming online.',
    pause: 'Pause live activity',
    play: 'Resume live activity',
  },
  vi: {
    live: 'LIVE',
    online: 'online',
    inVoice: 'trong voice',
    idle: 'Đang yên ắng. Tin nhắn, người vào voice và thành viên mới sẽ hiện ở đây.',
    quiet: 'Đang yên · hoạt động ở kênh khác sẽ hiện ở đây',
    quietShort: 'Đang yên',
    around: 'Đang ở đây:',
    inRoom: 'trong voice',
    about: 'Hoạt động trực tiếp của server: tin nhắn ở kênh khác, người vào voice và người vừa online.',
    pause: 'Tạm dừng hoạt động',
    play: 'Tiếp tục hoạt động',
  },
};

const MERGE_MS = 30 * 1000; // presence of the same kind within this window becomes one item
const SCROLL_FROM = 4; // fewer events than this sit still instead of looping
const FRESH_MS = 60 * 1000; // the LIVE dot only blinks while something happened recently
const ANNOUNCE_EVERY_MS = 5000;

function locale() {
  const lang = (document.documentElement.lang || 'en').slice(0, 2);
  return TEMPLATES[lang] ? lang : 'en';
}

function sentence(e: ActivityEvent, lang: string) {
  return TEMPLATES[lang][e.kind].replace('{place}', e.place ?? '').split('{name}');
}

function age(at: number, now: number, lang: string) {
  const s = Math.max(0, Math.round((now - at) / 1000));
  const rtf = new Intl.RelativeTimeFormat(lang, { numeric: 'auto', style: 'narrow' });
  if (s < 45) return rtf.format(0, 'second');
  if (s < 3600) return rtf.format(-Math.round(s / 60), 'minute');
  return rtf.format(-Math.round(s / 3600), 'hour');
}

/** A strip of pixels that dissolves into the band's ends, drawn once as SVG. */
function PixelEdge({ side }: { side: 'left' | 'right' }) {
  const cells: { x: number; y: number; o: number }[] = [];
  for (let c = 0; c < 6; c++) {
    for (let r = 0; r < 8; r++) {
      const density = side === 'right' ? c / 5 : 1 - c / 5;
      const h = Math.abs(Math.sin((c + 1) * 12.9898 + (r + 1) * 78.233) * 43758.5453) % 1;
      if (h < density * 0.75) cells.push({ x: c * 4, y: r * 4, o: 0.25 + h * 0.4 });
    }
  }
  return (
    <svg aria-hidden="true" width="24" height="32" viewBox="0 0 24 32" className="shrink-0" shapeRendering="crispEdges">
      {cells.map((p, i) => (
        <rect key={i} x={p.x} y={p.y} width="4" height="4" fill="var(--band-fg)" opacity={p.o * 0.35} />
      ))}
    </svg>
  );
}

interface Item {
  key: string;
  lead: ActivityEvent;
  others: ActivityEvent[];
}

/** Presence of the same kind that arrives together reads as one line: "Quỳnh, Tuấn Lê +2 came online". */
function group(events: ActivityEvent[]): Item[] {
  const out: Item[] = [];
  for (const e of events) {
    const last = out[out.length - 1];
    const presence = e.kind === 'online' || e.kind === 'offline';
    if (presence && last && last.lead.kind === e.kind && Math.abs(last.lead.at - e.at) < MERGE_MS) {
      last.others.push(e);
    } else {
      out.push({ key: e.id, lead: e, others: [] });
    }
  }
  return out;
}

function EventItem({ item, lang, now, compact = false }: { item: Item; lang: string; now: number; compact?: boolean }) {
  const { lead, others } = item;
  const [before, after] = sentence(lead, lang);
  const shown = [lead, ...others].slice(0, 2);
  const extra = others.length + 1 - shown.length;
  return (
    <li className={compact ? 'min-w-0 truncate [&>span]:mr-1.5' : 'flex items-center gap-1.5'}>
      {before && <span className="text-band-fg/75">{before}</span>}
      {shown.map((e, i) => (
        <span key={e.id} className="font-semibold" style={{ color: identityColor(e.userId, true) }}>
          {e.name}
          {i < shown.length - 1 ? ',' : ''}
        </span>
      ))}
      {extra > 0 && <span className="font-semibold text-band-fg">+{extra}</span>}
      <span className="text-band-fg/75">{after}</span>
      <span className="text-band-fg/70 tabular-nums">· {age(lead.at, now, lang)}</span>
    </li>
  );
}

/**
 * The live band: always black, in both themes. It carries only news (messages in other
 * channels, voice moves, arrivals) for the open server. Short lists sit still, long ones
 * scroll and can be paused by pointer, keyboard focus, or the pause button. Screen readers
 * get one throttled announcement of the newest event instead of the moving list.
 */
export default function LiveBand() {
  const events = useActivityStore((s) => s.events);
  const clear = useActivityStore((s) => s.clear);
  const members = useServerStore((s) => s.members);
  const currentServer = useServerStore((s) => s.currentServer);
  const voiceStates = useVoiceStore((s) => s.voiceStates);
  const [paused, setPaused] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [announce, setAnnounce] = useState('');
  const lastAnnounced = useRef<{ id: string; at: number } | null>(null);
  const lang = locale();
  const t = UI[lang];

  // Activity belongs to the open server; start fresh when switching.
  useEffect(() => clear(), [currentServer?._id, clear]);

  // Ages and the LIVE dot's freshness tick every 20 seconds.
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 20000);
    return () => clearInterval(id);
  }, []);

  // One polite, throttled announcement of the newest event.
  useEffect(() => {
    const newest = events[0];
    if (!newest || lastAnnounced.current?.id === newest.id) return;
    const wait = Math.max(0, (lastAnnounced.current?.at ?? 0) + ANNOUNCE_EVERY_MS - Date.now());
    const timer = setTimeout(() => {
      lastAnnounced.current = { id: newest.id, at: Date.now() };
      setAnnounce(sentence(newest, lang).join(newest.name));
    }, wait);
    return () => clearTimeout(timer);
  }, [events, lang]);

  const summary = useMemo(() => {
    const online = members.filter((m) => m.status && m.status !== 'offline' && m.status !== 'invisible').length;
    const channelIds = new Set((currentServer?.channels ?? []).map((c) => (typeof c === 'string' ? c : c._id)));
    const inVoice = Object.entries(voiceStates ?? {})
      .filter(([cid]) => channelIds.size === 0 || channelIds.has(cid))
      .reduce((n, [, users]) => n + (users?.length ?? 0), 0);
    return { online, inVoice };
  }, [members, currentServer, voiceStates]);

  // When nothing new has happened, the band shows the room as it is: who's online and which
  // voice rooms are busy. Real presence, never filler.
  const presentNow = useMemo(() => {
    const me = useAuthStore.getState().user?._id;
    const online = members
      .filter((m) => m._id !== me && m.status && m.status !== 'offline' && m.status !== 'invisible')
      .slice(0, 4);
    const allChannels = [
      ...useServerStore.getState().uncategorizedChannels,
      ...useServerStore.getState().categories.flatMap((c) => c.channels || []),
    ];
    const rooms = Object.entries(voiceStates ?? {})
      .map(([cid, users]) => ({ name: allChannels.find((c) => c._id === cid)?.name, count: users?.length ?? 0 }))
      .filter((r) => r.name && r.count > 0);
    return { online, rooms };
  }, [members, voiceStates]);

  const narrow = useMediaQuery('(max-width: 479px)');
  // Phones get the newest item, standing still; wider screens scroll once there is enough to read.
  const items = group(events).slice(0, narrow ? 1 : 10);
  const scrolling = !narrow && items.length >= SCROLL_FROM;
  const fresh = !!events[0] && now - events[0].at < FRESH_MS;
  const duration = Math.max(30, items.length * 7);

  const idle = items.length === 0;

  return (
    <div
      title={t.about}
      className="h-8 shrink-0 bg-band text-band-fg flex items-center overflow-hidden border-b border-band-2 select-none"
    >
      <p className="sr-only" role="status" aria-live="polite">
        {announce}
      </p>
      <span className="flex items-center gap-2 pl-4 pr-3 h-full shrink-0">
        <span
          aria-hidden="true"
          className={`block w-1.5 h-1.5 ${fresh ? 'bg-danger-500 animate-[live-blink_1.6s_steps(2,end)_infinite] motion-reduce:animate-none' : 'bg-band-fg/40'}`}
        />
        <span className="text-[11px] font-bold tracking-[0.14em] leading-none">{t.live}</span>
      </span>
      <span className="hidden sm:contents">
        <PixelEdge side="left" />
      </span>

      <div
        aria-hidden="true"
        className={`relative flex-1 min-w-0 h-full overflow-hidden group ${narrow ? '' : '[mask-image:linear-gradient(to_right,transparent,#000_24px,#000_calc(100%-24px),transparent)]'}`}
      >
        {idle ? (
          presentNow.online.length > 0 || presentNow.rooms.length > 0 ? (
            <p
              className={`h-full flex items-center gap-1.5 text-[13px] text-band-fg/60 whitespace-nowrap overflow-hidden ${narrow ? 'px-2' : 'px-6'}`}
            >
              <span className="shrink-0">{t.around}</span>
              {presentNow.online.map((m, i) => (
                <span key={m._id} className="font-semibold shrink-0" style={{ color: identityColor(m._id, true) }}>
                  {m.nickname || m.displayName}
                  {i < presentNow.online.length - 1 ? ',' : ''}
                </span>
              ))}
              {!narrow &&
                presentNow.rooms.map((r) => (
                  <span key={r.name} className="shrink-0">
                    · <span className="text-band-fg font-semibold tabular-nums">{r.count}</span> {t.inRoom} {r.name}
                  </span>
                ))}
            </p>
          ) : (
            <p className="h-full flex items-center px-6 text-[13px] text-band-fg/55 whitespace-nowrap truncate">
              {narrow ? t.quietShort : t.quiet}
            </p>
          )
        ) : scrolling ? (
          <div
            className={`absolute inset-y-0 left-0 flex items-center whitespace-nowrap animate-[band-scroll_var(--band-dur)_linear_infinite] group-hover:[animation-play-state:paused] motion-reduce:animate-none ${
              paused ? '[animation-play-state:paused]' : ''
            }`}
            style={{ ['--band-dur' as string]: `${duration}s` }}
          >
            {[0, 1].map((copy) => (
              <ul key={copy} className="flex items-center gap-8 pr-8 text-[13px]">
                {items.map((it) => (
                  <EventItem key={it.key} item={it} lang={lang} now={now} />
                ))}
              </ul>
            ))}
          </div>
        ) : (
          <ul className={`h-full flex items-center gap-8 text-[13px] whitespace-nowrap ${narrow ? 'px-2' : 'px-6'}`}>
            {items.map((it) => (
              <EventItem key={it.key} item={it} lang={lang} now={now} compact={narrow} />
            ))}
          </ul>
        )}
      </div>

      <span className="hidden sm:contents">
        <PixelEdge side="right" />
      </span>
      {scrolling && (
        <button
          type="button"
          onClick={() => setPaused((p) => !p)}
          aria-pressed={paused}
          aria-label={paused ? t.play : t.pause}
          title={paused ? t.play : t.pause}
          className="ml-1 p-1 text-band-fg/70 hover:text-band-fg focus:outline-none focus-visible:ring-2 focus-visible:ring-band-fg/60 cursor-pointer"
        >
          {paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
        </button>
      )}
      <span className="pr-4 pl-2 text-[12px] text-band-fg/75 shrink-0 flex items-center gap-3">
        {summary.inVoice > 0 && (
          <span className="hidden sm:inline">
            <span className="font-semibold tabular-nums text-band-fg">{summary.inVoice}</span> {t.inVoice}
          </span>
        )}
        <span>
          <span className="font-semibold tabular-nums text-band-fg">{summary.online}</span> {t.online}
        </span>
      </span>
    </div>
  );
}
