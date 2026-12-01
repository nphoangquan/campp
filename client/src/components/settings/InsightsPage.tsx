import { useEffect, useMemo, useRef, useState } from 'react';
import { format, parseISO } from 'date-fns';
import { Card, Page } from './kit';
import Segmented from '../ui/controls/Segmented';
import { staffApi, type Insights } from '../../services/api/community.api';
import { useTheme } from '../../hooks/useTheme';

/*
 * Charts follow the dataviz method: one series per chart (no dual axes), one hue (the validated
 * blue sequential ramp) for magnitude, thin columns with 2px gaps and rounded data ends, recessive
 * grid, a hover tooltip on every mark, and a table view for the same numbers.
 */
const BLUE = {
  light: ['#b7d3f6', '#86b6ef', '#5598e7', '#2a78d6', '#1c5cab'],
  dark: ['#184f95', '#1c5cab', '#256abf', '#3987e5', '#6da7ec'],
};
const SERIES = { light: '#2a78d6', dark: '#3987e5' };
const WEEK = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const WEEK_LONG = ['Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays', 'Sundays'];
const n = (v: number) => v.toLocaleString();

function Stat({ label, value, hint }: { label: string; value: number; hint?: string }) {
  return (
    <div className="rounded-xl bg-surface p-4 min-w-0">
      <p className="text-[12px] font-semibold text-fg-3">{label}</p>
      <p className="mt-1 text-[28px] font-bold text-fg tabular-nums leading-none">{n(value)}</p>
      {hint && <p className="mt-1.5 text-xs text-fg-3">{hint}</p>}
    </div>
  );
}

/** Hover tooltip that follows a mark, inside the chart box */
function Tip({ x, y, children }: { x: number; y: number; children: React.ReactNode }) {
  return (
    <div
      role="tooltip"
      className="pop pointer-events-none absolute z-10 rounded-lg px-2.5 py-1.5 text-xs text-fg whitespace-nowrap -translate-x-1/2 -translate-y-full"
      style={{ left: x, top: y - 8 }}
    >
      {children}
    </div>
  );
}

/** One series over days as thin columns. Hit target = the whole day slot, taller than the bar. */
function DailyColumns({
  data,
  label,
  color,
  unit,
}: {
  data: { day: string; value: number; extra?: string }[];
  label: string;
  color: string;
  unit: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  // drawn at the box's real width, so labels stay true-size text (not scaled with the SVG)
  const [W, setW] = useState(600);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(Math.max(240, el.clientWidth)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const H = 168;
  const padL = 34;
  const padB = 22;
  const padT = 10;
  const max = Math.max(1, ...data.map((d) => d.value));
  const nice = (() => {
    const p = 10 ** Math.floor(Math.log10(max));
    return [1, 2, 2.5, 5, 10].map((m) => m * p).find((v) => v >= max) ?? max;
  })();
  const slot = (W - padL) / data.length;
  const bw = Math.max(2, Math.min(18, slot - 2));
  const y = (v: number) => padT + (H - padB - padT) * (1 - v / nice);
  const every = Math.ceil(data.length / 7);
  const ticks = [0, nice / 2, nice];
  const h = hover !== null ? data[hover] : null;
  return (
    <div ref={box} className="relative w-full min-w-0 overflow-x-clip" onMouseLeave={() => setHover(null)}>
      <svg width={W} height={H} className="block" role="img" aria-label={`${label} per day`}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={padL} x2={W} y1={y(t)} y2={y(t)} stroke="var(--line)" strokeWidth={1} />
            <text x={padL - 8} y={y(t) + 4} textAnchor="end" className="fill-[var(--fg-3)] text-[11px] tabular-nums">
              {t >= 1000 ? `${t / 1000}k` : t}
            </text>
          </g>
        ))}
        {data.map((d, i) => {
          const x = padL + i * slot + (slot - bw) / 2;
          const top = y(d.value);
          const hgt = H - padB - top;
          return (
            <g key={d.day}>
              {d.value > 0 && (
                <path
                  d={`M${x},${H - padB} V${top + Math.min(4, hgt)} q0,-${Math.min(4, hgt)} ${Math.min(4, bw / 2)},-${Math.min(4, hgt)} H${x + bw - Math.min(4, bw / 2)} q${Math.min(4, bw / 2)},0 ${Math.min(4, bw / 2)},${Math.min(4, hgt)} V${H - padB} Z`}
                  fill={color}
                  opacity={hover === null || hover === i ? 1 : 0.45}
                />
              )}
              {i % every === 0 && (
                <text x={x + bw / 2} y={H - 5} textAnchor="middle" className="fill-[var(--fg-3)] text-[11px]">
                  {format(parseISO(d.day), 'd MMM')}
                </text>
              )}
              <rect
                x={padL + i * slot}
                y={0}
                width={slot}
                height={H - padB}
                fill="transparent"
                onMouseEnter={() => setHover(i)}
                onFocus={() => setHover(i)}
                tabIndex={-1}
              />
            </g>
          );
        })}
      </svg>
      {h && hover !== null && (
        <Tip x={Math.min(W - 70, Math.max(70, padL + hover * slot + slot / 2))} y={y(h.value)}>
          <strong className="font-semibold">{format(parseISO(h.day), 'EEE d MMM')}</strong> · {n(h.value)} {unit}
          {h.extra && <span className="block text-fg-3">{h.extra}</span>}
        </Tip>
      )}
    </div>
  );
}

/** 7×24 grid of messages, one blue ramp in 5 steps (0 = empty surface). */
function HourHeatmap({ hours, ramp }: { hours: number[][]; ramp: string[] }) {
  const max = Math.max(1, ...hours.flat());
  const [hover, setHover] = useState<{ d: number; h: number } | null>(null);
  const step = (v: number) => (v === 0 ? -1 : Math.min(4, Math.floor((v / max) * 5)));
  const busiest = useMemo(() => {
    let best = { d: 0, h: 0, v: -1 };
    hours.forEach((row, d) => row.forEach((v, h) => v > best.v && (best = { d, h, v })));
    return best;
  }, [hours]);
  return (
    <div>
      <div className="overflow-x-auto">
        <div
          className="grid gap-[2px]"
          style={{ gridTemplateColumns: '36px repeat(24, minmax(0, 1fr))' }}
          onMouseLeave={() => setHover(null)}
        >
          <span />
          {Array.from({ length: 24 }, (_, h) => (
            <span key={h} className="text-[10px] text-fg-4 text-center tabular-nums">
              {h % 3 === 0 ? h : ''}
            </span>
          ))}
          {hours.map((row, d) => (
            <div key={d} className="contents">
              <span className="text-[11px] text-fg-3 font-semibold flex items-center">{WEEK[d]}</span>
              {row.map((v, h) => {
                const s = step(v);
                return (
                  <span
                    key={h}
                    onMouseEnter={() => setHover({ d, h })}
                    aria-label={`${WEEK[d]} ${h}:00, ${v} messages`}
                    className={`relative h-5 rounded-[4px] ${s < 0 ? 'bg-surface-2' : ''} ${hover?.d === d && hover?.h === h ? 'ring-2 ring-fg' : ''}`}
                    style={s >= 0 ? { background: ramp[s] } : undefined}
                  >
                    {hover?.d === d && hover?.h === h && (
                      <span className="pop absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 z-10 rounded-lg px-2 py-1 text-xs text-fg whitespace-nowrap pointer-events-none">
                        {WEEK[d]} {String(h).padStart(2, '0')}:00 · {n(v)} messages
                      </span>
                    )}
                  </span>
                );
              })}
            </div>
          ))}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-fg-3">
        <span>
          {busiest.v > 0
            ? `Busiest: ${WEEK_LONG[busiest.d]} around ${String(busiest.h).padStart(2, '0')}:00`
            : 'No messages in this period yet.'}
        </span>
        <span className="flex items-center gap-1" aria-hidden="true">
          Fewer
          <span className="w-3.5 h-3.5 rounded-[3px] bg-surface-2" />
          {ramp.map((c) => (
            <span key={c} className="w-3.5 h-3.5 rounded-[3px]" style={{ background: c }} />
          ))}
          More
        </span>
      </div>
    </div>
  );
}

/**
 * Insights: how the server is doing, from what's already stored (no tracking added). Every
 * number is in the viewer's time zone.
 */
export default function InsightsPage({ serverId }: { serverId: string }) {
  const [days, setDays] = useState(30);
  const [data, setData] = useState<Insights | null>(null);
  const [error, setError] = useState(false);
  const [table, setTable] = useState(false);
  const { resolved } = useTheme();
  const ramp = BLUE[resolved];
  const color = SERIES[resolved];

  useEffect(() => {
    let alive = true;
    setError(false);
    staffApi
      .insights(serverId, days)
      .then((d) => alive && setData(d))
      .catch(() => alive && setError(true));
    return () => {
      alive = false;
    };
  }, [serverId, days]);

  const header = (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <Segmented
        ariaLabel="Period"
        value={days}
        onChange={setDays}
        options={[
          { value: 7, label: '7 days' },
          { value: 30, label: '30 days' },
          { value: 90, label: '90 days' },
        ]}
      />
      <Segmented
        size="sm"
        ariaLabel="View"
        value={table ? 'table' : 'charts'}
        onChange={(v) => setTable(v === 'table')}
        options={[
          { value: 'charts', label: 'Charts' },
          { value: 'table', label: 'Table' },
        ]}
      />
    </div>
  );

  if (error) {
    return (
      <Page title="Insights" wide>
        <Card>
          <p className="text-sm text-fg-3">Couldn’t load insights. Try again in a moment.</p>
        </Card>
      </Page>
    );
  }
  if (!data) {
    return (
      <Page title="Insights" wide>
        {header}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-[92px] rounded-xl bg-surface animate-pulse motion-reduce:animate-none" />
          ))}
        </div>
        <div className="h-56 rounded-xl bg-surface animate-pulse motion-reduce:animate-none" />
      </Page>
    );
  }

  const maxChannel = Math.max(1, ...data.topChannels.map((c) => c.messages));
  return (
    <Page
      title="Insights"
      description={`How your server is doing over the last ${data.days} days, in your time zone (${data.timeZone}).`}
      wide
    >
      {header}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label="Members" value={data.summary.members} hint="In the server now" />
        <Stat label="New members" value={data.summary.joined} hint={`Joined in the last ${data.days} days`} />
        <Stat
          label="Messages"
          value={data.summary.messages}
          hint={`${n(Math.round(data.summary.messages / data.days))} a day on average`}
        />
        <Stat
          label="People who wrote"
          value={data.summary.activeMembers}
          hint={`of ${n(data.summary.members)} members`}
        />
      </div>

      {table ? (
        <Card title="By day">
          <div className="overflow-x-auto -mx-2">
            <table className="w-full text-sm tabular-nums">
              <thead>
                <tr className="text-left text-fg-3 text-xs">
                  <th className="px-2 py-2 font-semibold">Day</th>
                  <th className="px-2 py-2 font-semibold text-right">Messages</th>
                  <th className="px-2 py-2 font-semibold text-right">People who wrote</th>
                  <th className="px-2 py-2 font-semibold text-right">Joined</th>
                  <th className="px-2 py-2 font-semibold text-right">Members</th>
                </tr>
              </thead>
              <tbody>
                {[...data.activity].reverse().map((a, i) => {
                  const m = data.members[data.members.length - 1 - i];
                  return (
                    <tr key={a.day} className="shadow-[0_-1px_0_var(--line)]">
                      <td className="px-2 py-1.5 text-fg">{format(parseISO(a.day), 'EEE d MMM')}</td>
                      <td className="px-2 py-1.5 text-right text-fg-2">{n(a.messages)}</td>
                      <td className="px-2 py-1.5 text-right text-fg-2">{n(a.activeMembers)}</td>
                      <td className="px-2 py-1.5 text-right text-fg-2">{n(m.joins)}</td>
                      <td className="px-2 py-1.5 text-right text-fg-2">{n(m.total)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      ) : (
        <>
          <Card title="Messages per day">
            <DailyColumns
              label="Messages"
              unit="messages"
              color={color}
              data={data.activity.map((a) => ({
                day: a.day,
                value: a.messages,
                extra: `${a.activeMembers} people wrote`,
              }))}
            />
          </Card>
          <div className="grid gap-4 lg:grid-cols-2 [&>*]:min-w-0">
            <Card title="People who wrote, per day">
              <DailyColumns
                label="People who wrote"
                unit="people"
                color={color}
                data={data.activity.map((a) => ({ day: a.day, value: a.activeMembers }))}
              />
            </Card>
            <Card title="New members per day">
              <DailyColumns
                label="New members"
                unit="joined"
                color={color}
                data={data.members.map((m) => ({
                  day: m.day,
                  value: m.joins,
                  extra: `${n(m.total)} members that day`,
                }))}
              />
            </Card>
          </div>
          <div className="grid gap-4 lg:grid-cols-[1fr_1.4fr] [&>*]:min-w-0">
            <Card title="Busiest channels">
              {data.topChannels.length === 0 ? (
                <p className="text-sm text-fg-3">No messages in this period yet.</p>
              ) : (
                <ul className="space-y-2.5">
                  {data.topChannels.map((c) => (
                    <li key={c.channelId} title={`${n(c.messages)} messages`}>
                      <div className="flex items-baseline justify-between gap-2 text-sm">
                        <span className="text-fg truncate">
                          {c.isThread ? '↳ ' : '#'}
                          {c.name}
                        </span>
                        <span className="text-fg-3 tabular-nums">{n(c.messages)}</span>
                      </div>
                      <div className="mt-1 h-2 rounded-full bg-surface-2">
                        <div
                          className="h-2 rounded-full"
                          style={{ width: `${(c.messages / maxChannel) * 100}%`, background: color }}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            <Card title="When people talk">
              <HourHeatmap hours={data.hours} ramp={ramp} />
            </Card>
          </div>
        </>
      )}
    </Page>
  );
}
