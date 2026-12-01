import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { addDays, addMonths, format, isBefore, isSameDay, isSameMonth, startOfDay, startOfMonth } from 'date-fns';
import { Calendar, ChevronLeft, ChevronRight, X } from '../icons';
import Select from './Select';

const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];

/** Monday-first 6-week grid around a month */
function monthGrid(month: Date): Date[] {
  const first = startOfMonth(month);
  const offset = (first.getDay() + 6) % 7;
  const start = addDays(first, -offset);
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}

function CalendarPopover({
  anchor,
  value,
  min,
  onPick,
  onClose,
}: {
  anchor: DOMRect;
  value: Date | null;
  min?: Date;
  onPick: (day: Date) => void;
  onClose: () => void;
}) {
  const [month, setMonth] = useState(() => startOfMonth(value ?? new Date()));
  const [focus, setFocus] = useState<Date>(() => startOfDay(value ?? new Date()));
  const ref = useRef<HTMLDivElement>(null);
  const minDay = min ? startOfDay(min) : null;
  const today = startOfDay(new Date());
  const blocked = (d: Date) => !!minDay && isBefore(d, minDay);

  useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>(`[data-day="${format(focus, 'yyyy-MM-dd')}"]`)?.focus();
  }, [focus, month]);
  useEffect(() => {
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && onClose();
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [onClose]);

  const move = (days: number) => {
    const next = addDays(focus, days);
    setFocus(next);
    if (!isSameMonth(next, month)) setMonth(startOfMonth(next));
  };
  const saturday = addDays(today, (6 - today.getDay() + 7) % 7 || 7);
  const quick: [string, Date][] = [
    ['Today', today],
    ['Tomorrow', addDays(today, 1)],
    ['Saturday', saturday],
  ];

  const up = anchor.bottom + 372 > window.innerHeight && anchor.top > 372;
  return createPortal(
    <div
      ref={ref}
      role="dialog"
      aria-label="Choose a date"
      data-settings-modal
      onKeyDown={(e) => {
        const map: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
        if (e.key in map) {
          e.preventDefault();
          move(map[e.key]);
        } else if (e.key === 'PageUp' || e.key === 'PageDown') {
          e.preventDefault();
          const m = addMonths(month, e.key === 'PageUp' ? -1 : 1);
          setMonth(m);
          setFocus(addMonths(focus, e.key === 'PageUp' ? -1 : 1));
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }
      }}
      style={{
        left: Math.min(anchor.left, window.innerWidth - 296),
        ...(up ? { bottom: window.innerHeight - anchor.top + 4 } : { top: anchor.bottom + 4 }),
      }}
      className="pop fixed z-[300] w-[288px] rounded-xl p-3 animate-[pop-in_120ms_ease-out] motion-reduce:animate-none"
    >
      <div className="flex items-center justify-between mb-2">
        <button
          type="button"
          onClick={() => setMonth(addMonths(month, -1))}
          aria-label="Previous month"
          className="w-8 h-8 rounded-lg flex items-center justify-center text-fg-3 hover:text-fg hover:bg-surface-2 cursor-pointer"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>
        <span className="text-sm font-semibold text-fg" aria-live="polite">
          {format(month, 'MMMM yyyy')}
        </span>
        <button
          type="button"
          onClick={() => setMonth(addMonths(month, 1))}
          aria-label="Next month"
          className="w-8 h-8 rounded-lg flex items-center justify-center text-fg-3 hover:text-fg hover:bg-surface-2 cursor-pointer"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>
      <div className="grid grid-cols-7 gap-0.5 text-center" role="grid">
        {WEEKDAYS.map((d) => (
          <span
            key={d}
            className="h-7 text-[11px] font-semibold uppercase tracking-[0.06em] text-fg-4 flex items-center justify-center"
          >
            {d}
          </span>
        ))}
        {monthGrid(month).map((d) => {
          const isSel = !!value && isSameDay(d, value);
          const out = !isSameMonth(d, month);
          const off = blocked(d);
          const isToday = isSameDay(d, today);
          return (
            <button
              key={d.toISOString()}
              type="button"
              data-day={format(d, 'yyyy-MM-dd')}
              tabIndex={isSameDay(d, focus) ? 0 : -1}
              disabled={off}
              aria-pressed={isSel}
              aria-label={format(d, 'EEEE d MMMM yyyy')}
              onClick={() => onPick(d)}
              className={`h-9 rounded-lg text-[13px] tabular-nums cursor-pointer transition-colors disabled:cursor-default disabled:opacity-30 focus-visible:outline-2 ${
                isSel
                  ? 'bg-fg text-bg font-semibold'
                  : isToday
                    ? 'bg-surface-2 text-fg font-semibold shadow-[inset_0_0_0_1.5px_var(--line-strong)]'
                    : out
                      ? 'text-fg-4 hover:bg-surface-2'
                      : 'text-fg-2 hover:bg-surface-2 hover:text-fg'
              }`}
            >
              {format(d, 'd')}
            </button>
          );
        })}
      </div>
      <div className="mt-2 pt-2 flex flex-wrap gap-1 shadow-[0_-1px_0_var(--line)]">
        {quick.map(([label, d]) => (
          <button
            key={label}
            type="button"
            disabled={blocked(d)}
            onClick={() => onPick(d)}
            className="h-7 px-2.5 rounded-full bg-surface-2 text-[12px] font-semibold text-fg-2 hover:text-fg hover:bg-raised cursor-pointer disabled:opacity-40 disabled:cursor-default"
          >
            {label}
          </button>
        ))}
      </div>
    </div>,
    document.body
  );
}

/** 15-minute slots of a day as "HH:mm" */
const SLOTS = Array.from(
  { length: 96 },
  (_, i) => `${String(Math.floor(i / 4)).padStart(2, '0')}:${String((i % 4) * 15).padStart(2, '0')}`
);

/**
 * Camp's date + time picker: a date button opening a month calendar (Monday first, today marked,
 * quick picks, past days off when `min` is set) beside a time dropdown in 15-minute steps.
 * With `clearable`, an empty value shows "Add" and a filled one has a clear button.
 */
export default function DateTimePicker({
  value,
  onChange,
  min,
  clearable,
  emptyLabel = 'Add a time',
  ariaLabel,
  id,
}: {
  value: Date | null;
  onChange: (value: Date | null) => void;
  min?: Date;
  clearable?: boolean;
  emptyLabel?: string;
  ariaLabel: string;
  id?: string;
}) {
  const [cal, setCal] = useState<DOMRect | null>(null);
  const btn = useRef<HTMLButtonElement>(null);

  const time = value ? format(value, 'HH:mm') : null;
  const timeOptions = useMemo(() => {
    const slots = time && !SLOTS.includes(time) ? [...SLOTS, time].sort() : SLOTS;
    return slots.map((t) => {
      let disabled = false;
      if (min && value && isSameDay(value, min)) {
        const [h, m] = t.split(':').map(Number);
        const at = new Date(value);
        at.setHours(h, m, 0, 0);
        disabled = isBefore(at, min);
      }
      return { value: t, label: t, disabled };
    });
  }, [time, min, value]);

  const setDay = (d: Date) => {
    const next = new Date(d);
    if (value) next.setHours(value.getHours(), value.getMinutes(), 0, 0);
    else {
      // a new date starts at the next whole hour (or 20:00 on another day)
      // (an end time starts an hour after `min`)
      const now = new Date();
      if (min && isSameDay(d, min)) next.setTime(Math.ceil((min.getTime() + 3_600_000) / 900_000) * 900_000);
      else if (isSameDay(d, now)) next.setHours(now.getHours() + 1, 0, 0, 0);
      else next.setHours(20, 0, 0, 0);
    }
    if (min && isBefore(next, min)) next.setTime(Math.ceil(min.getTime() / 900_000) * 900_000);
    onChange(next);
    setCal(null);
    btn.current?.focus();
  };
  const setTime = (t: string) => {
    if (!value) return;
    const [h, m] = t.split(':').map(Number);
    const next = new Date(value);
    next.setHours(h, m, 0, 0);
    onChange(next);
  };

  if (!value && clearable) {
    return (
      <button
        id={id}
        ref={btn}
        type="button"
        onClick={() => setCal(btn.current!.getBoundingClientRect())}
        className="h-10 w-full flex items-center gap-2 px-3 rounded-lg bg-surface-2/60 hover:bg-surface-2 text-sm text-fg-3 hover:text-fg cursor-pointer"
      >
        <Calendar className="w-4 h-4" />
        {emptyLabel}
        {cal && <CalendarPopover anchor={cal} value={null} min={min} onPick={setDay} onClose={() => setCal(null)} />}
      </button>
    );
  }

  return (
    <div className="flex gap-2 min-w-0" role="group" aria-label={ariaLabel}>
      <button
        id={id}
        ref={btn}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={!!cal}
        onClick={() => (cal ? setCal(null) : setCal(btn.current!.getBoundingClientRect()))}
        className={`h-10 flex-1 min-w-0 flex items-center gap-2 px-3 rounded-lg text-sm text-left cursor-pointer transition-colors ${
          cal
            ? 'bg-surface shadow-[inset_0_0_0_1px_var(--line-strong)] ring-4 ring-link/15'
            : 'bg-surface-2 hover:bg-raised'
        }`}
      >
        <Calendar className="w-4 h-4 text-fg-3 shrink-0" />
        <span className="truncate text-fg">{value ? format(value, 'EEE, d MMM yyyy') : 'Pick a date'}</span>
      </button>
      <div className="w-[104px] shrink-0">
        <Select
          value={time}
          onChange={setTime}
          options={timeOptions}
          ariaLabel={`${ariaLabel}: time`}
          disabled={!value}
        />
      </div>
      {clearable && (
        <button
          type="button"
          onClick={() => onChange(null)}
          aria-label={`Clear ${ariaLabel.toLowerCase()}`}
          title="Clear"
          className="w-10 h-10 shrink-0 rounded-lg flex items-center justify-center text-fg-3 hover:text-fg hover:bg-surface-2 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      )}
      {cal && <CalendarPopover anchor={cal} value={value} min={min} onPick={setDay} onClose={() => setCal(null)} />}
    </div>
  );
}
