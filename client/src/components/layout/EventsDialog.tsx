import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { format, isSameDay } from 'date-fns';
import { toast } from 'sonner';
import { Calendar, MapPin, Pencil, Plus, Star, Trash2, Volume2, X } from '../ui/icons';
import { eventApi, eventEnd, isLive, type EventInput, type ServerEvent } from '../../services/api/event.api';
import { useServerStore } from '../../stores/useServerStore';
import { usePermissions } from '../../hooks/usePermissions';
import { useAuthStore } from '../../stores/useAuthStore';
import { Permissions } from '../../types';
import Select from '../ui/controls/Select';
import DateTimePicker from '../ui/controls/DateTimePicker';

const errorOf = (err: unknown, fallback: string) =>
  (err as { response?: { data?: { error?: string } } })?.response?.data?.error || fallback;

/** "Fri 5 Dec, 20:00 – 22:00", "Today, 20:00", "Fri 5 Dec 20:00 – Sat 6 Dec 02:00" */
function when(e: ServerEvent): string {
  const start = new Date(e.startsAt);
  const day = isSameDay(start, new Date()) ? 'Today' : format(start, 'EEE d MMM');
  const s = `${day}, ${format(start, 'HH:mm')}`;
  if (!e.endsAt) return s;
  const end = new Date(e.endsAt);
  return isSameDay(start, end) ? `${s} – ${format(end, 'HH:mm')}` : `${s} – ${format(end, 'EEE d MMM HH:mm')}`;
}

/** datetime-local value for a Date, in local time */
const local = (d: Date) => format(d, "yyyy-MM-dd'T'HH:mm");

function EventForm({
  serverId,
  editing,
  onDone,
}: {
  serverId: string;
  editing: ServerEvent | null;
  onDone: () => void;
}) {
  // Select the stored arrays as they are (stable), then derive: a selector that builds a new array
  // on every call makes Zustand 5 re-render forever ("Maximum update depth exceeded")
  const uncategorized = useServerStore((s) => s.uncategorizedChannels);
  const categories = useServerStore((s) => s.categories);
  const voiceChannels = useMemo(
    () => [...uncategorized, ...categories.flatMap((c) => c.channels || [])].filter((c) => c.type === 'voice'),
    [uncategorized, categories]
  );
  const nextHour = new Date(Math.ceil(Date.now() / 3600_000) * 3600_000);
  const [title, setTitle] = useState(editing?.title ?? '');
  const [description, setDescription] = useState(editing?.description ?? '');
  const [where, setWhere] = useState<'voice' | 'place'>(editing && !editing.channelId ? 'place' : 'voice');
  const [channelId, setChannelId] = useState(editing?.channelId?._id ?? voiceChannels[0]?._id ?? '');
  const [place, setPlace] = useState(editing?.place ?? '');
  const [start, setStart] = useState(local(editing ? new Date(editing.startsAt) : nextHour));
  const [end, setEnd] = useState(editing?.endsAt ? local(new Date(editing.endsAt)) : '');
  const [saving, setSaving] = useState(false);

  const startDate = new Date(start);
  const problem = !title.trim()
    ? 'Give the event a title.'
    : where === 'voice' && !channelId
      ? 'Pick a voice channel.'
      : where === 'place' && !place.trim()
        ? 'Say where it happens.'
        : isNaN(startDate.getTime())
          ? 'Pick a start time.'
          : !editing && startDate.getTime() < Date.now() - 60_000
            ? 'The start has to be in the future.'
            : end && new Date(end) <= startDate
              ? 'The end has to be after the start.'
              : null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (problem) return;
    const data: EventInput = {
      title: title.trim(),
      description: description.trim(),
      channelId: where === 'voice' ? channelId : null,
      place: where === 'place' ? place.trim() : '',
      startsAt: startDate.toISOString(),
      endsAt: end ? new Date(end).toISOString() : null,
    };
    setSaving(true);
    try {
      if (editing) await eventApi.update(editing._id, data);
      else await eventApi.create(serverId, data);
      toast.success(editing ? 'Event updated' : 'Event scheduled');
      onDone();
    } catch (err) {
      toast.error(errorOf(err, "Couldn't save the event. Try again."));
      setSaving(false);
    }
  };

  const label = 'block text-[11px] font-semibold text-fg-3 uppercase tracking-[0.08em] mb-1.5';
  return (
    <form onSubmit={submit} className="flex flex-col min-h-0">
      <div className="px-5 pb-2 overflow-y-auto space-y-4">
        <div>
          <label htmlFor="ev-title" className={label}>
            Title
          </label>
          <input
            id="ev-title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={100}
            placeholder="Friday game night"
            autoFocus
            className="w-full input text-sm px-3 h-10"
          />
        </div>
        <fieldset>
          <legend className={label}>Where</legend>
          <div className="inline-flex gap-0.5 p-0.5 rounded-lg bg-surface-2">
            {(
              [
                ['voice', 'Voice channel'],
                ['place', 'Somewhere else'],
              ] as const
            ).map(([k, l]) => (
              <button
                key={k}
                type="button"
                aria-pressed={where === k}
                onClick={() => setWhere(k)}
                className={`h-8 px-3 rounded-md text-[13px] font-semibold cursor-pointer transition-colors ${
                  where === k ? 'bg-surface text-fg shadow-[var(--shadow-soft)]' : 'text-fg-3 hover:text-fg'
                }`}
              >
                {l}
              </button>
            ))}
          </div>
          <div className="mt-2">
            {where === 'voice' ? (
              voiceChannels.length ? (
                <Select
                  ariaLabel="Voice channel"
                  value={channelId}
                  onChange={setChannelId}
                  options={voiceChannels.map((c) => ({ value: c._id, label: c.name, icon: Volume2 }))}
                />
              ) : (
                <p className="text-sm text-fg-3">This server has no voice channels. Use "Somewhere else".</p>
              )
            ) : (
              <input
                aria-label="Place"
                value={place}
                onChange={(e) => setPlace(e.target.value)}
                maxLength={100}
                placeholder="Cafe on Nguyen Hue, or a link"
                className="w-full input text-sm px-3 h-10"
              />
            )}
          </div>
        </fieldset>
        <div className="grid grid-cols-1 gap-3">
          <div>
            <label htmlFor="ev-start" className={label}>
              Starts
            </label>
            <DateTimePicker
              id="ev-start"
              ariaLabel="Starts"
              value={start ? new Date(start) : null}
              min={editing ? undefined : new Date()}
              onChange={(d) => setStart(d ? local(d) : '')}
            />
          </div>
          <div>
            <label htmlFor="ev-end" className={label}>
              Ends <span className="normal-case tracking-normal font-normal text-fg-4">(optional)</span>
            </label>
            <DateTimePicker
              id="ev-end"
              ariaLabel="End time"
              clearable
              emptyLabel="Add an end time"
              value={end ? new Date(end) : null}
              min={start ? new Date(start) : undefined}
              onChange={(d) => setEnd(d ? local(d) : '')}
            />
          </div>
        </div>
        <div>
          <label htmlFor="ev-desc" className={label}>
            Details <span className="normal-case tracking-normal font-normal text-fg-4">(optional)</span>
          </label>
          <textarea
            id="ev-desc"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={1000}
            rows={3}
            placeholder="What to bring, who it's for"
            className="w-full input text-sm px-3 py-2 resize-none"
          />
        </div>
      </div>
      <div className="mt-2 bg-surface-2 px-5 py-3.5 flex items-center justify-end gap-2 shrink-0">
        {problem && title && <span className="mr-auto text-xs text-fg-3">{problem}</span>}
        <button type="button" onClick={onDone} className="btn-secondary text-sm">
          Back
        </button>
        <button type="submit" disabled={!!problem || saving} className="btn-primary text-sm disabled:opacity-40">
          {saving ? 'Saving…' : editing ? 'Save' : 'Schedule'}
        </button>
      </div>
    </form>
  );
}

function EventCard({
  e,
  canEdit,
  onEdit,
  onChanged,
}: {
  e: ServerEvent;
  canEdit: boolean;
  onEdit: () => void;
  onChanged: () => void;
}) {
  const live = isLive(e);
  const ended = eventEnd(e) <= Date.now();
  const [interest, setInterest] = useState({ on: e.meInterested, n: e.interestedCount });
  const start = new Date(e.startsAt);

  const toggle = async () => {
    const on = !interest.on;
    setInterest((s) => ({ on, n: s.n + (on ? 1 : -1) }));
    try {
      const r = await eventApi.setInterest(e._id, on);
      setInterest({ on: r.meInterested, n: r.interestedCount });
    } catch {
      setInterest({ on: !on, n: interest.n });
      toast.error("Couldn't save that. Try again.");
    }
  };

  const cancel = async () => {
    try {
      await eventApi.cancel(e._id);
      toast.success('Event cancelled');
      onChanged();
    } catch (err) {
      toast.error(errorOf(err, "Couldn't cancel it. Try again."));
    }
  };

  return (
    <li
      className={`rounded-xl p-3.5 flex gap-3.5 ${live ? 'bg-[var(--online-tint,rgba(35,165,90,0.12))] ring-1 ring-online/40' : 'bg-surface-2/70'} ${ended ? 'opacity-60' : ''}`}
    >
      <div className="w-12 shrink-0 text-center rounded-lg bg-surface py-1.5 h-fit">
        <span className="block text-[11px] font-bold uppercase tracking-[0.06em] text-mention">
          {format(start, 'MMM')}
        </span>
        <span className="block text-xl font-bold text-fg leading-none mt-0.5 tabular-nums">{format(start, 'd')}</span>
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-xs font-semibold tabular-nums">
          {live ? (
            <span className="text-online uppercase tracking-[0.06em]">Happening now</span>
          ) : ended ? (
            <span className="text-fg-3">Ended</span>
          ) : (
            <span className="text-fg-2">{when(e)}</span>
          )}
        </p>
        <h3 className="mt-0.5 text-[15px] font-semibold text-fg break-words">{e.title}</h3>
        <p className="mt-1 flex items-center gap-1.5 text-[13px] text-fg-3 min-w-0">
          {e.channelId ? (
            <Volume2 aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <MapPin aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
          )}
          <span className="truncate">{e.channelId ? e.channelId.name : e.place}</span>
        </p>
        {e.description && (
          <p className="mt-1.5 text-[13px] text-fg-2 whitespace-pre-wrap break-words line-clamp-4">{e.description}</p>
        )}
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          {!ended && (
            <button
              type="button"
              onClick={toggle}
              aria-pressed={interest.on}
              className={`h-8 px-3 rounded-lg text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                interest.on ? 'bg-fg text-bg' : 'bg-surface text-fg-2 hover:text-fg hover:bg-raised'
              }`}
            >
              <Star weight={interest.on ? 'fill' : 'bold'} className="w-3.5 h-3.5" /> Interested
            </button>
          )}
          <span className="text-xs text-fg-3 tabular-nums">
            {interest.n} interested · by {e.createdBy?.displayName ?? 'someone'}
          </span>
          {canEdit && (
            <span className="ml-auto flex gap-1">
              {!ended && (
                <button
                  type="button"
                  onClick={onEdit}
                  aria-label={`Edit ${e.title}`}
                  title="Edit"
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-fg-3 hover:text-fg hover:bg-surface cursor-pointer"
                >
                  <Pencil className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={cancel}
                aria-label={`Cancel ${e.title}`}
                title={ended ? 'Remove' : 'Cancel event'}
                className="w-8 h-8 rounded-lg flex items-center justify-center text-fg-3 hover:text-mention hover:bg-surface cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </span>
          )}
        </div>
      </div>
    </li>
  );
}

/** A server's events: what's on now and next, interest toggles, and (with Manage Events) scheduling. */
export default function EventsDialog({
  serverId,
  events,
  onChanged,
  onClose,
}: {
  serverId: string;
  events: ServerEvent[] | null;
  onChanged: () => void;
  onClose: () => void;
}) {
  const perms = usePermissions();
  const me = useAuthStore((s) => s.user);
  const canManage = perms.can(Permissions.MANAGE_EVENTS);
  const [mode, setMode] = useState<{ kind: 'list' } | { kind: 'form'; editing: ServerEvent | null }>({ kind: 'list' });

  const now = Date.now();
  const list = events ?? [];
  const live = list.filter((e) => isLive(e, now));
  const upcoming = list.filter((e) => new Date(e.startsAt).getTime() > now);
  const ended = list.filter((e) => eventEnd(e) <= now);

  const section = (title: string, items: ServerEvent[]) =>
    items.length > 0 && (
      <section>
        <h3 className="px-1 mb-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-3">{title}</h3>
        <ul className="space-y-2">
          {items.map((e) => (
            <EventCard
              key={`${e._id}:${e.interestedCount}:${e.meInterested}`}
              e={e}
              canEdit={canManage || e.createdBy?._id === me?._id}
              onEdit={() => setMode({ kind: 'form', editing: e })}
              onChanged={onChanged}
            />
          ))}
        </ul>
      </section>
    );

  return createPortal(
    <div
      className="fixed inset-0 z-[110] bg-black/50 flex items-center justify-center px-4"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      onKeyDown={(e) => e.key === 'Escape' && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="events-title"
        className="w-full max-w-lg max-h-[88dvh] flex flex-col bg-surface rounded-2xl shadow-[var(--shadow-pop)] overflow-hidden"
      >
        <div className="px-5 pt-5 pb-4 flex items-center gap-3 shrink-0">
          <Calendar aria-hidden="true" className="w-5 h-5 text-fg-3" />
          <h2 id="events-title" className="text-fg font-bold text-lg">
            {mode.kind === 'form' ? (mode.editing ? 'Edit event' : 'Schedule an event') : 'Events'}
          </h2>
          {mode.kind === 'list' && canManage && (
            <button
              type="button"
              onClick={() => setMode({ kind: 'form', editing: null })}
              className="ml-auto btn-primary text-sm inline-flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" /> Schedule
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className={`${mode.kind === 'list' && canManage ? '' : 'ml-auto'} -mr-1.5 w-8 h-8 rounded-lg flex items-center justify-center text-fg-3 hover:text-fg hover:bg-surface-2 cursor-pointer shrink-0`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        {mode.kind === 'form' ? (
          <EventForm
            serverId={serverId}
            editing={mode.editing}
            onDone={() => {
              setMode({ kind: 'list' });
              onChanged();
            }}
          />
        ) : (
          <div className="px-5 pb-5 overflow-y-auto space-y-5">
            {!events ? (
              <div className="h-24 rounded-xl bg-surface-2 animate-pulse motion-reduce:animate-none" />
            ) : list.length === 0 ? (
              <div className="py-8 text-center">
                <p className="text-fg font-semibold">Nothing scheduled</p>
                <p className="mt-1 text-sm text-fg-3">
                  {canManage
                    ? 'Schedule a game night, a study session or a watch party, and people can mark that they’re in.'
                    : 'When someone schedules an event here, it shows up in this list.'}
                </p>
              </div>
            ) : (
              <>
                {section('Happening now', live)}
                {section('Coming up', upcoming)}
                {section('Ended', ended)}
              </>
            )}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}
