import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import { Check, Folder, Hash, Lock, Minus, Volume2, X } from '../ui/icons';
import { useServerStore } from '../../stores/useServerStore';
import { Switch } from '../settings/kit';
import { rolesFor } from '../../hooks/usePermissions';
import { serverApi } from '../../services/api/server.api';
import {
  Permissions,
  PERMISSION_LABELS,
  type Category,
  type Channel,
  type PermissionOverride,
  type Role,
} from '../../types';

const VIEW = Permissions.READ_MESSAGES;

/** The permissions a channel can override, by channel type. */
const CHANNEL_PERMS: Record<'text' | 'voice' | 'category', { bit: number; hint: string }[]> = {
  text: [
    { bit: Permissions.READ_MESSAGES, hint: 'See the channel and read its messages.' },
    { bit: Permissions.SEND_MESSAGES, hint: 'Post messages here.' },
    { bit: Permissions.ATTACH_FILES, hint: 'Upload files and images here.' },
    { bit: Permissions.ADD_REACTIONS, hint: 'React to messages here.' },
    { bit: Permissions.MENTION_EVERYONE, hint: 'Notify everyone with @everyone or @here.' },
    { bit: Permissions.MANAGE_MESSAGES, hint: "Delete and pin other people's messages here." },
  ],
  voice: [
    { bit: Permissions.READ_MESSAGES, hint: 'See the channel in the list.' },
    { bit: Permissions.CONNECT_VOICE, hint: 'Join the call.' },
    { bit: Permissions.SPEAK_VOICE, hint: 'Talk once joined.' },
    { bit: Permissions.VIDEO_VOICE, hint: 'Turn on camera or share screen.' },
    { bit: Permissions.MUTE_MEMBERS, hint: 'Server-mute people in the call.' },
    { bit: Permissions.DEAFEN_MEMBERS, hint: 'Server-deafen people in the call.' },
    { bit: Permissions.MOVE_MEMBERS, hint: 'Disconnect or move people, and join when it is full.' },
  ],
  // A category can set anything its text and voice channels can
  category: [
    { bit: Permissions.READ_MESSAGES, hint: 'See the category and its channels.' },
    { bit: Permissions.SEND_MESSAGES, hint: 'Post in its text channels.' },
    { bit: Permissions.ATTACH_FILES, hint: 'Upload files in its text channels.' },
    { bit: Permissions.ADD_REACTIONS, hint: 'React in its text channels.' },
    { bit: Permissions.MENTION_EVERYONE, hint: 'Use @everyone and @here in it.' },
    { bit: Permissions.MANAGE_MESSAGES, hint: "Delete and pin other people's messages in it." },
    { bit: Permissions.CONNECT_VOICE, hint: 'Join its voice rooms.' },
    { bit: Permissions.SPEAK_VOICE, hint: 'Talk in its voice rooms.' },
    { bit: Permissions.VIDEO_VOICE, hint: 'Use camera or screen share in its voice rooms.' },
    { bit: Permissions.MUTE_MEMBERS, hint: 'Server-mute people in the call.' },
    { bit: Permissions.DEAFEN_MEMBERS, hint: 'Server-deafen people in the call.' },
    { bit: Permissions.MOVE_MEMBERS, hint: 'Disconnect or move people, and join when it is full.' },
  ],
};

/** Same overrides regardless of order: a channel "synced" with its category. */
export function sameOverrides(a: PermissionOverride[] = [], b: PermissionOverride[] = []): boolean {
  if (a.length !== b.length) return false;
  const key = (o: PermissionOverride) => `${o.member ? 'm' : 'r'}:${String(o.roleId)}:${o.allow}:${o.deny}`;
  const set = new Set(a.map(key));
  return b.every((o) => set.has(key(o)));
}

type State = 'deny' | 'inherit' | 'allow';
/** Keyed by role id, or "m:<userId>" for one person (a member override, which beats role ones) */
type Draft = Record<string, { allow: number; deny: number }>;
const MEMBER = 'm:';
const isMemberKey = (k: string) => k.startsWith(MEMBER);

const isEveryone = (r: Role) => r.isSystemRole && r.type === 'member';
const roleLabel = (r: Role) => (isEveryone(r) ? 'Everyone' : r.name);

/** A private channel denies View channel to the Member role, which everyone holds. */
export function isPrivateChannel(
  channel: Pick<Channel, 'permissionOverrides'>,
  everyoneRoleId: string | null | undefined
): boolean {
  if (!everyoneRoleId) return false;
  return !!channel.permissionOverrides?.some(
    (o) => !o.member && String(o.roleId) === everyoneRoleId && (o.deny & VIEW) !== 0
  );
}

/** The server's Member role id (Discord's @everyone), for lock icons. */
export function useEveryoneRoleId(serverId: string | undefined): string | null {
  const [id, setId] = useState<string | null>(null);
  useEffect(() => {
    if (!serverId) return;
    let alive = true;
    rolesFor(serverId)
      .then((roles) => alive && setId(roles.find(isEveryone)?._id ?? null))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [serverId]);
  return id;
}

function toDraft(channel: { permissionOverrides?: PermissionOverride[] }): Draft {
  const d: Draft = {};
  for (const o of channel.permissionOverrides ?? [])
    d[(o.member ? MEMBER : '') + String(o.roleId)] = { allow: o.allow, deny: o.deny };
  return d;
}

function stateOf(d: Draft, roleId: string, bit: number): State {
  const o = d[roleId];
  if (o && o.deny & bit) return 'deny';
  if (o && o.allow & bit) return 'allow';
  return 'inherit';
}

function setState(d: Draft, roleId: string, bit: number, s: State): Draft {
  const o = d[roleId] ?? { allow: 0, deny: 0 };
  const next = { allow: o.allow & ~bit, deny: o.deny & ~bit };
  if (s === 'allow') next.allow |= bit;
  if (s === 'deny') next.deny |= bit;
  return { ...d, [roleId]: next };
}

const same = (a: Draft, b: Draft) => {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    const x = a[k] ?? { allow: 0, deny: 0 };
    const y = b[k] ?? { allow: 0, deny: 0 };
    if (x.allow !== y.allow || x.deny !== y.deny) return false;
  }
  return true;
};

/**
 * Channel permissions, Discord-style: a "Private channel" switch with the roles that may still
 * see it, and per-role deny / default / allow for what the channel can override.
 * Administrators and the owner always see every channel.
 */
export default function ChannelPermissionsDialog({
  channel: channelProp,
  category,
  parentCategory,
  onClose,
}: {
  channel?: Channel;
  /** Edit a category's permissions instead of a channel's */
  category?: Category;
  /** The channel's category, for the "synced" note */
  parentCategory?: Category | null;
  onClose: () => void;
}) {
  // One shape for both: a category acts like a channel of type 'category'
  const channel = (channelProp ?? {
    _id: category!._id,
    name: category!.name,
    serverId: category!.serverId,
    type: 'category',
    permissionOverrides: category!.permissionOverrides ?? [],
  }) as Channel & { type: Channel['type'] | 'category' };
  const isCategory = !channelProp;
  const [roles, setRoles] = useState<Role[] | null>(null);
  const [draft, setDraft] = useState<Draft>(() => toDraft(channel));
  const [selected, setSelected] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const members = useServerStore((s) => s.members);
  const ownerId = useServerStore((s) => s.currentServer?.ownerId);
  const initial = useMemo(() => toDraft(channel), [channel]);
  const kind = isCategory ? 'category' : channel.type === 'voice' ? 'voice' : 'text';
  const synced =
    !isCategory && parentCategory
      ? sameOverrides(channel.permissionOverrides, parentCategory.permissionOverrides)
      : null;
  const syncNow = async () => {
    try {
      await serverApi.syncChannelPermissions(channel._id);
      toast.success(`#${channel.name} now follows ${parentCategory?.name}`);
      onClose();
    } catch {
      toast.error("Couldn't sync. Try again.");
    }
  };

  useEffect(() => {
    rolesFor(channel.serverId)
      .then((r) => {
        // Everyone first, then highest role down
        const sorted = [...r].sort((a, b) => (isEveryone(a) ? -1 : isEveryone(b) ? 1 : b.position - a.position));
        setRoles(sorted);
        setSelected((s) => s ?? sorted[0]?._id ?? null);
      })
      .catch(() => toast.error("Couldn't load roles. Close and try again."));
  }, [channel.serverId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const everyone = roles?.find(isEveryone) ?? null;
  const isAdminRole = (r: Role) => (r.permissions & Permissions.ADMINISTRATOR) !== 0;
  const isPrivate = !!everyone && stateOf(draft, everyone._id, VIEW) === 'deny';
  const dirty = !same(draft, initial);

  const setPrivate = (on: boolean) => {
    if (!everyone) return;
    setDraft((d) => setState(d, everyone._id, VIEW, on ? 'deny' : 'inherit'));
  };
  const toggleRoleAccess = (r: Role, on: boolean) =>
    setDraft((d) => setState(d, r._id, VIEW, on ? 'allow' : 'inherit'));

  const save = async () => {
    setSaving(true);
    try {
      const overrides: PermissionOverride[] = Object.entries(draft)
        .filter(([, o]) => o.allow || o.deny)
        .map(([k, o]) =>
          isMemberKey(k)
            ? { roleId: k.slice(MEMBER.length), member: true, allow: o.allow, deny: o.deny }
            : { roleId: k, allow: o.allow, deny: o.deny }
        );
      if (isCategory) {
        const r = await serverApi.updateCategoryPermissions(channel._id, overrides);
        toast.success(
          `Saved permissions for ${channel.name}${r.syncedChannels ? `; ${r.syncedChannels} synced channel${r.syncedChannels === 1 ? '' : 's'} followed` : ''}`
        );
      } else {
        await serverApi.updateChannelPermissions(channel._id, overrides);
        toast.success(`Saved permissions for ${channel.type === 'voice' ? '' : '#'}${channel.name}`);
      }
      onClose();
    } catch (err) {
      toast.error(
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error || "Couldn't save. Try again."
      );
    } finally {
      setSaving(false);
    }
  };

  const ChannelIcon = isCategory ? Folder : channel.type === 'voice' ? Volume2 : Hash;
  const sel = roles?.find((r) => r._id === selected) ?? null;
  // people with their own entry here, plus anyone just added
  const nameOf = (id: string) => {
    const m = members.find((x) => x._id === id);
    return m ? m.nickname || m.displayName : 'Someone who left';
  };
  const people = Object.keys(draft)
    .filter(isMemberKey)
    .map((k) => k.slice(MEMBER.length));
  const addable = members.filter((m) => !people.includes(m._id) && m._id !== ownerId);
  const addPerson = (id: string, bit?: number) => {
    setDraft((d) =>
      bit ? setState(d, MEMBER + id, bit, 'allow') : { ...d, [MEMBER + id]: d[MEMBER + id] ?? { allow: 0, deny: 0 } }
    );
    setSelected(MEMBER + id);
  };
  const selPerson = selected && isMemberKey(selected) ? selected : null;

  return createPortal(
    <div
      data-settings-modal
      className="fixed inset-0 z-[80] bg-black/50 flex items-center justify-center px-4"
      onMouseDown={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="chperm-title"
        onMouseDown={(e) => e.stopPropagation()}
        className="bg-surface rounded-xl shadow-[var(--shadow-pop)] w-full max-w-[560px] max-h-[88vh] flex flex-col overflow-hidden animate-[pop-in_160ms_ease-out] motion-reduce:animate-none"
      >
        <div className="flex items-start justify-between gap-3 pl-6 pr-4 pt-5 pb-3 shrink-0">
          <div className="min-w-0">
            <h2 id="chperm-title" className="text-fg font-bold text-[18px] tracking-[-0.01em]">
              {isCategory ? 'Category permissions' : 'Channel permissions'}
            </h2>
            <p className="text-fg-3 text-sm flex items-center gap-1 min-w-0">
              <ChannelIcon className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{channel.name}</span>
            </p>
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-fg-3 hover:text-fg hover:bg-surface-2 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 pb-6 space-y-5">
          {!roles ? (
            <div className="space-y-3" aria-label="Loading roles">
              <div className="h-20 rounded-xl bg-surface-2 animate-pulse motion-reduce:animate-none" />
              <div className="h-40 rounded-xl bg-surface-2 animate-pulse motion-reduce:animate-none" />
            </div>
          ) : (
            <>
              {synced !== null && parentCategory && (
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-surface-2 px-3 py-2 text-[13px] text-fg-2">
                  {synced ? (
                    <>
                      <Check className="w-4 h-4 text-online shrink-0" />
                      Synced with <strong className="text-fg">{parentCategory.name}</strong>: changes there apply here.
                    </>
                  ) : (
                    <>
                      Not synced with <strong className="text-fg">{parentCategory.name}</strong>.
                      <button
                        type="button"
                        onClick={syncNow}
                        className="ml-auto font-semibold text-fg hover:underline cursor-pointer"
                      >
                        Sync now
                      </button>
                    </>
                  )}
                </p>
              )}
              {isCategory && (
                <p className="text-[13px] text-fg-3">
                  Channels that match the category (synced) follow these changes; channels with their own permissions
                  keep them.
                </p>
              )}
              {/* Private channel */}
              <section className="rounded-xl bg-surface-2 p-4">
                <div className="flex items-start gap-3">
                  <span className="w-9 h-9 rounded-lg bg-surface flex items-center justify-center text-fg-2 shrink-0">
                    <Lock className="w-4 h-4" />
                  </span>
                  <div className="flex-1 min-w-0">
                    <p className="text-fg font-semibold text-sm">
                      {isCategory ? 'Private category' : 'Private channel'}
                    </p>
                    <p className="text-fg-3 text-[13px]">
                      Only the roles and people you pick can see it. Admins and the owner always can.
                    </p>
                  </div>
                  <Switch checked={isPrivate} onChange={setPrivate} label="Private channel" disabled={!everyone} />
                </div>
                {isPrivate && (
                  <div className="mt-3 pt-3 shadow-[0_-1px_0_var(--line)]">
                    <p className="text-[11px] font-semibold text-fg-3 uppercase tracking-[0.08em] mb-1.5">
                      Who can see it
                    </p>
                    <ul className="space-y-0.5">
                      {roles
                        .filter((r) => !isEveryone(r))
                        .map((r) => {
                          const admin = isAdminRole(r);
                          const on = admin || stateOf(draft, r._id, VIEW) === 'allow';
                          return (
                            <li key={r._id}>
                              <label
                                className={`flex items-center gap-3 h-10 px-2 rounded-lg ${admin ? 'opacity-70' : 'cursor-pointer hover:bg-surface'}`}
                              >
                                <input
                                  type="checkbox"
                                  checked={on}
                                  disabled={admin}
                                  onChange={(e) => toggleRoleAccess(r, e.target.checked)}
                                  className="peer sr-only"
                                />
                                <span
                                  aria-hidden="true"
                                  className={`w-[18px] h-[18px] rounded-md flex items-center justify-center shrink-0 peer-focus-visible:ring-2 peer-focus-visible:ring-link ${on ? 'bg-fg text-bg' : 'bg-surface shadow-[inset_0_0_0_1.5px_var(--line-strong)]'}`}
                                >
                                  {on && <Check className="w-3 h-3" />}
                                </span>
                                <span
                                  className="w-2.5 h-2.5 rounded-full shrink-0"
                                  style={{ backgroundColor: r.color }}
                                />
                                <span className="flex-1 min-w-0 text-sm text-fg truncate">{r.name}</span>
                                {admin && <span className="text-xs text-fg-3">Administrator</span>}
                              </label>
                            </li>
                          );
                        })}
                      {people
                        .filter((id) => stateOf(draft, MEMBER + id, VIEW) === 'allow')
                        .map((id) => (
                          <li key={id}>
                            <label className="flex items-center gap-3 h-10 px-2 rounded-lg cursor-pointer hover:bg-surface">
                              <input
                                type="checkbox"
                                checked
                                onChange={() => setDraft((d) => setState(d, MEMBER + id, VIEW, 'inherit'))}
                                className="peer sr-only"
                              />
                              <span
                                aria-hidden="true"
                                className="w-[18px] h-[18px] rounded-md flex items-center justify-center shrink-0 bg-fg text-bg peer-focus-visible:ring-2 peer-focus-visible:ring-link"
                              >
                                <Check className="w-3 h-3" />
                              </span>
                              <span className="flex-1 min-w-0 text-sm text-fg truncate">{nameOf(id)}</span>
                              <span className="text-xs text-fg-3">Person</span>
                            </label>
                          </li>
                        ))}
                    </ul>
                    {addable.length > 0 && (
                      <PersonPicker
                        people={addable}
                        label="Add a person who can see it"
                        onPick={(id) => addPerson(id, VIEW)}
                      />
                    )}
                  </div>
                )}
              </section>

              {/* Advanced */}
              <section>
                <h3 className="text-[11px] font-semibold text-fg-3 uppercase tracking-[0.08em] mb-2">Advanced</h3>
                <div
                  role="tablist"
                  aria-label="Role"
                  className="flex gap-1.5 overflow-x-auto pb-2 -mx-1 px-1 [scrollbar-width:none]"
                >
                  {roles.map((r) => {
                    const changed = !!draft[r._id] && (draft[r._id].allow || draft[r._id].deny);
                    return (
                      <button
                        key={r._id}
                        role="tab"
                        aria-selected={selected === r._id}
                        onClick={() => setSelected(r._id)}
                        className={`h-8 px-3 rounded-full text-[13px] font-medium inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors ${
                          selected === r._id ? 'bg-fg text-bg' : 'bg-surface-2 text-fg-2 hover:text-fg hover:bg-raised'
                        }`}
                      >
                        <span
                          className="w-2 h-2 rounded-full"
                          style={{ backgroundColor: isEveryone(r) ? 'var(--fg-4)' : r.color }}
                        />
                        {roleLabel(r)}
                        {changed ? (
                          <span
                            aria-label="has overrides"
                            className="w-1.5 h-1.5 rounded-full bg-[var(--color-unread)]"
                          />
                        ) : null}
                      </button>
                    );
                  })}
                  {people.map((id) => (
                    <button
                      key={id}
                      role="tab"
                      aria-selected={selected === MEMBER + id}
                      onClick={() => setSelected(MEMBER + id)}
                      className={`h-8 px-3 rounded-full text-[13px] font-medium inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors ${
                        selected === MEMBER + id
                          ? 'bg-fg text-bg'
                          : 'bg-surface-2 text-fg-2 hover:text-fg hover:bg-raised'
                      }`}
                    >
                      @{nameOf(id)}
                    </button>
                  ))}
                </div>
                {addable.length > 0 && (
                  <PersonPicker people={addable} label="Add a person" onPick={(id) => addPerson(id)} />
                )}

                {selPerson && (
                  <ul className="rounded-xl bg-surface-2 divide-y divide-line mt-2">
                    {CHANNEL_PERMS[kind].map(({ bit, hint }) => (
                      <li key={bit} className="flex items-center gap-3 px-4 py-2.5">
                        <div className="flex-1 min-w-0">
                          <p className="text-sm text-fg font-medium">{PERMISSION_LABELS[bit]}</p>
                          <p className="text-xs text-fg-3">{hint}</p>
                        </div>
                        <TriState
                          value={stateOf(draft, selPerson, bit)}
                          label={`${PERMISSION_LABELS[bit]} for ${nameOf(selPerson.slice(MEMBER.length))}`}
                          onChange={(s) => setDraft((d) => setState(d, selPerson, bit, s))}
                        />
                      </li>
                    ))}
                  </ul>
                )}

                {sel &&
                  (isAdminRole(sel) ? (
                    <p className="text-sm text-fg-3 rounded-xl bg-surface-2 px-4 py-3">
                      {roleLabel(sel)} has Administrator, so it can do everything in every channel. Overrides don't
                      apply.
                    </p>
                  ) : (
                    <ul className="rounded-xl bg-surface-2 divide-y divide-line">
                      {CHANNEL_PERMS[kind].map(({ bit, hint }) => {
                        const st = stateOf(draft, sel._id, bit);
                        return (
                          <li key={bit} className="flex items-center gap-3 px-4 py-2.5">
                            <div className="flex-1 min-w-0">
                              <p className="text-sm text-fg font-medium">{PERMISSION_LABELS[bit]}</p>
                              <p className="text-xs text-fg-3">{hint}</p>
                            </div>
                            <TriState
                              value={st}
                              label={`${PERMISSION_LABELS[bit]} for ${roleLabel(sel)}`}
                              onChange={(s) => setDraft((d) => setState(d, sel._id, bit, s))}
                            />
                          </li>
                        );
                      })}
                    </ul>
                  ))}
                <p className="text-xs text-fg-3 mt-2">
                  Deny, Default (follows the server settings) or Allow. Everyone is applied first, then roles (allow
                  wins between roles), then a person's own entry, which beats their roles.
                </p>
              </section>
            </>
          )}
        </div>

        <div className="bg-surface-2 px-6 py-3.5 flex items-center gap-3 justify-end shrink-0">
          {dirty && <span className="mr-auto text-[13px] text-fg-3">Unsaved changes</span>}
          <button
            onClick={onClose}
            className="h-9 px-4 rounded-lg text-sm font-medium text-fg-2 hover:text-fg hover:bg-raised cursor-pointer transition-colors"
          >
            Cancel
          </button>
          <button
            onClick={save}
            disabled={!dirty || saving}
            className="btn-primary text-sm h-9 py-0 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {saving ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

/** Deny / default / allow, as one segmented control. */
function TriState({ value, onChange, label }: { value: State; onChange: (s: State) => void; label: string }) {
  const opts: { v: State; Icon: typeof X; name: string; on: string }[] = [
    { v: 'deny', Icon: X, name: 'Deny', on: 'bg-danger-500 text-white' },
    { v: 'inherit', Icon: Minus, name: 'Default', on: 'bg-surface text-fg shadow-[var(--shadow-soft)]' },
    { v: 'allow', Icon: Check, name: 'Allow', on: 'bg-online text-white' },
  ];
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="flex items-center gap-0.5 p-0.5 rounded-lg bg-[var(--raised)] shrink-0"
    >
      {opts.map((o) => (
        <button
          key={o.v}
          type="button"
          role="radio"
          aria-checked={value === o.v}
          aria-label={o.name}
          title={o.name}
          onClick={() => onChange(o.v)}
          className={`w-8 h-7 rounded-md text-[13px] font-bold flex items-center justify-center cursor-pointer transition-colors ${
            value === o.v ? o.on : 'text-fg-3 hover:text-fg'
          }`}
        >
          <o.Icon className="w-3.5 h-3.5" />
        </button>
      ))}
    </div>
  );
}

/** Pick someone in the server to give their own entry (Discord's member overrides). */
function PersonPicker({
  people,
  label,
  onPick,
}: {
  people: { _id: string; displayName: string; nickname?: string }[];
  label: string;
  onPick: (id: string) => void;
}) {
  return (
    <select
      aria-label={label}
      value=""
      onChange={(e) => e.target.value && onPick(e.target.value)}
      className="input h-9 mt-2 text-sm w-full cursor-pointer"
    >
      <option value="">{label}…</option>
      {[...people]
        .sort((a, b) => (a.nickname || a.displayName).localeCompare(b.nickname || b.displayName))
        .map((m) => (
          <option key={m._id} value={m._id}>
            {m.nickname || m.displayName}
          </option>
        ))}
    </select>
  );
}
