import { useState } from 'react';
import { toast } from 'sonner';
import { Card, SettingRow, Switch, Tile, labelCls } from './kit';
import { X } from '../ui/icons';
import Segmented from '../ui/controls/Segmented';
import Select from '../ui/controls/Select';
import { Checkbox } from '../ui/controls/Checkbox';
import { userApi } from '../../services/api/user.api';
import { useServerStore } from '../../stores/useServerStore';
import { inQuietHours } from '../../utils/quietHours';
import type { NotificationPrefs, NotifyLevel, User } from '../../types';

const EMPTY: NotificationPrefs = {
  servers: [],
  channels: [],
  keywords: [],
  quietHours: { enabled: false, start: '23:00', end: '07:00', timeZone: 'UTC' },
};
export const prefsOf = (u: User): NotificationPrefs => ({ ...EMPTY, ...(u.notificationPrefs ?? {}) });

type Patch = Parameters<typeof userApi.updateNotificationPrefs>[0];
/** Save one change and put the answer back on the signed-in user. */
async function save(user: User, onUpdate: (u: User) => void, patch: Patch, done?: string) {
  try {
    const r = await userApi.updateNotificationPrefs(patch);
    onUpdate({ ...user, notificationPrefs: r.notificationPrefs, mutedServers: r.mutedServers });
    if (done) toast.success(done);
    return true;
  } catch (e) {
    toast.error(
      (e as { response?: { data?: { error?: string } } })?.response?.data?.error ?? "Couldn't save that. Try again."
    );
    return false;
  }
}

export const LEVEL_OPTIONS: { value: NotifyLevel; label: string }[] = [
  { value: 'all', label: 'All messages' },
  { value: 'mentions', label: 'Mentions' },
  { value: 'nothing', label: 'Nothing' },
];

/** One row per server: how much it may reach you, and whether @everyone counts. */
export function ServerLevelsCard({ user, onUpdate }: { user: User; onUpdate: (u: User) => void }) {
  const servers = useServerStore((s) => s.servers);
  const prefs = prefsOf(user);
  const levelOf = (id: string): NotifyLevel =>
    (user.mutedServers ?? []).includes(id)
      ? 'nothing'
      : (prefs.servers.find((s) => s.serverId === id)?.level ?? 'mentions');
  const suppressed = (id: string) => !!prefs.servers.find((s) => s.serverId === id)?.suppressEveryone;
  return (
    <Card
      title="Per server"
      description="“Mentions” covers @you, your roles, @everyone and your keywords. “Nothing” mutes the server. A channel can differ: right-click it › Notifications."
    >
      {servers.length === 0 ? (
        <p className="text-fg-3 text-sm">Join a server to set this.</p>
      ) : (
        <ul className="divide-y divide-line">
          {servers.map((s) => {
            const level = levelOf(s._id);
            return (
              <li key={s._id} className="py-3 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span className="flex items-center gap-3 min-w-0">
                    <Tile
                      src={s.icon}
                      letter={s.name.charAt(0).toUpperCase()}
                      style={{ background: 'var(--surface-2)', color: 'var(--fg)' }}
                      size={32}
                    />
                    <span className="text-fg text-sm font-medium truncate">{s.name}</span>
                  </span>
                  <Segmented
                    size="sm"
                    ariaLabel={`Notifications for ${s.name}`}
                    value={level}
                    onChange={(v) => void save(user, onUpdate, { server: { serverId: s._id, level: v } })}
                    options={LEVEL_OPTIONS}
                  />
                </div>
                {level !== 'nothing' && (
                  <Checkbox
                    className="mt-2 ml-11 text-[13px]"
                    checked={suppressed(s._id)}
                    onChange={(on) => void save(user, onUpdate, { server: { serverId: s._id, suppressEveryone: on } })}
                    label="Ignore @everyone and @here"
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

/** Words that notify you like a mention, in any channel you can read. */
export function KeywordsCard({ user, onUpdate }: { user: User; onUpdate: (u: User) => void }) {
  const prefs = prefsOf(user);
  const [draft, setDraft] = useState('');
  const add = async () => {
    const k = draft.trim();
    if (k.length < 2) return;
    if (await save(user, onUpdate, { keywords: [...prefs.keywords, k] })) setDraft('');
  };
  return (
    <Card
      title="Keywords"
      description="Get notified when someone writes one of these, like your nickname or a game you play. Case and accents don’t matter."
    >
      <div className="flex flex-wrap gap-1.5 mb-3">
        {prefs.keywords.length === 0 && <span className="text-sm text-fg-3">No keywords yet.</span>}
        {prefs.keywords.map((k) => (
          <span
            key={k}
            className="inline-flex items-center gap-1 h-8 pl-3 pr-1 rounded-full bg-surface-2 text-sm text-fg"
          >
            {k}
            <button
              type="button"
              aria-label={`Remove ${k}`}
              onClick={() => void save(user, onUpdate, { keywords: prefs.keywords.filter((x) => x !== k) })}
              className="w-6 h-6 rounded-full flex items-center justify-center text-fg-3 hover:text-fg hover:bg-raised cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </span>
        ))}
      </div>
      {prefs.keywords.length < 10 ? (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
        >
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value.slice(0, 40))}
            placeholder="Add a keyword"
            aria-label="New keyword"
            className="flex-1 min-w-0 input text-sm px-3 h-10"
          />
          <button
            type="submit"
            disabled={draft.trim().length < 2}
            className="btn-secondary text-sm h-10 py-0 disabled:opacity-40"
          >
            Add
          </button>
        </form>
      ) : (
        <p className="text-xs text-fg-3">That’s the limit of 10. Remove one to add another.</p>
      )}
    </Card>
  );
}

const HALF_HOURS = Array.from({ length: 48 }, (_, i) => {
  const v = `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`;
  return { value: v, label: v };
});

/** A daily window with no pop-ups, pings or pushes. The inbox still fills. */
export function QuietHoursCard({ user, onUpdate }: { user: User; onUpdate: (u: User) => void }) {
  const q = prefsOf(user).quietHours;
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const update = (patch: Partial<typeof q>) =>
    void save(user, onUpdate, { quietHours: { ...q, timeZone: tz, ...patch } });
  const now = inQuietHours(prefsOf(user));
  return (
    <Card
      title="Quiet hours"
      description="No sounds, pop-ups or phone notifications during these hours. You’ll find everything in your inbox after."
    >
      <SettingRow
        title="Turn on quiet hours"
        description={q.enabled ? (now ? 'Quiet right now.' : `Every day, ${q.start}–${q.end} (${tz}).`) : undefined}
        control={<Switch checked={q.enabled} onChange={(enabled) => update({ enabled })} label="Quiet hours" />}
      />
      {q.enabled && (
        <div className="mt-4 flex flex-wrap gap-3">
          <div className="w-[120px]">
            <span className={labelCls}>From</span>
            <Select
              ariaLabel="Quiet from"
              value={q.start}
              onChange={(start) => update({ start })}
              options={HALF_HOURS}
            />
          </div>
          <div className="w-[120px]">
            <span className={labelCls}>Until</span>
            <Select ariaLabel="Quiet until" value={q.end} onChange={(end) => update({ end })} options={HALF_HOURS} />
          </div>
        </div>
      )}
    </Card>
  );
}
