import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { formatDistanceToNowStrict } from 'date-fns';
import { Card, Page, Tile } from './kit';
import { Search, X, UserX, Tag } from '../ui/icons';
import Select from '../ui/controls/Select';
import { CheckMark } from '../ui/controls/Checkbox';
import { staffApi, type ManagedMember, type MemberSort } from '../../services/api/community.api';
import { roleApi, moderationApi } from '../../services/api/moderation.api';
import { rolesFor, type usePermissions } from '../../hooks/usePermissions';
import { avatarStyle, nameStyle } from '../../utils/identity';
import { Permissions, type Role } from '../../types';

const RANK: Record<string, number> = { member: 1, moderator: 2, admin: 3 };
const ROLE_LABEL: Record<string, string> = { admin: 'Admin', moderator: 'Moderator', member: 'Member' };
const ago = (d: string) => formatDistanceToNowStrict(new Date(d), { addSuffix: true });
const errorOf = (e: unknown) =>
  (e as { response?: { data?: { error?: string } } })?.response?.data?.error ?? "Couldn't do that. Try again.";

/**
 * Members for moderators: searched, filtered and paged on the server (a big server never sends
 * everyone here), how each person got in and when they last wrote, multi-select for bulk role
 * changes or kicks, and a clean-up for long-quiet members.
 */
export default function MembersManager({
  serverId,
  meId,
  myRank,
  perms,
}: {
  serverId: string;
  meId: string;
  /** my rank (owner = Infinity) to know whom I may act on */
  myRank: number;
  perms: ReturnType<typeof usePermissions>;
}) {
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [role, setRole] = useState('all');
  const [sort, setSort] = useState<MemberSort>('role');
  const [rows, setRows] = useState<ManagedMember[]>([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [customRoles, setCustomRoles] = useState<Role[]>([]);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<{ kind: 'kick' | 'ban'; ids: string[]; label: string } | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    void rolesFor(serverId).then((r) => setCustomRoles(r.filter((x) => !x.isSystemRole)));
  }, [serverId]);
  // search after a short pause in typing
  useEffect(() => {
    const t = setTimeout(() => setQuery(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);

  const load = useCallback(
    async (offset = 0) => {
      const mine = ++seq.current;
      setLoading(true);
      try {
        const r = await staffApi.listMembers(serverId, { q: query || undefined, role, sort, offset });
        if (mine !== seq.current) return;
        setRows((prev) => (offset ? [...prev, ...r.members] : r.members));
        setTotal(r.total);
        setHasMore(r.hasMore);
        if (!offset) setSelected(new Set());
      } catch (e) {
        if (mine === seq.current) toast.error(errorOf(e));
      } finally {
        if (mine === seq.current) setLoading(false);
      }
    },
    [serverId, query, role, sort]
  );
  useEffect(() => {
    void load(0);
  }, [load]);

  const canTouch = (m: ManagedMember) => !m.isOwner && m.userId !== meId && myRank > (RANK[m.role] ?? 1);
  const touchable = rows.filter(canTouch);
  const allOn = touchable.length > 0 && touchable.every((m) => selected.has(m.userId));
  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const roleName = useMemo(() => new Map(customRoles.map((r) => [r._id, r])), [customRoles]);

  const bulk = async (action: 'kick' | 'add_role' | 'remove_role', ids: string[], roleId?: string) => {
    setBusy(true);
    try {
      const r = await staffApi.bulk(serverId, { action, userIds: ids, roleId });
      const what =
        action === 'kick'
          ? `Removed ${r.done}`
          : `${action === 'add_role' ? 'Gave' : 'Took'} ${roleName.get(roleId!)?.name ?? 'the role'} ${action === 'add_role' ? 'to' : 'from'} ${r.done}`;
      toast.success(
        `${what} ${r.done === 1 ? 'person' : 'people'}${r.skipped ? ` · skipped ${r.skipped} you can't change` : ''}`
      );
      await load(0);
    } catch (e) {
      toast.error(errorOf(e));
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  };

  const changeRole = async (m: ManagedMember, next: string) => {
    if (next === m.role) return;
    try {
      await roleApi.assignRole(serverId, m.userId, next);
      toast.success(`${m.displayName} is now ${ROLE_LABEL[next]}`);
      setRows((r) => r.map((x) => (x.userId === m.userId ? { ...x, role: next as ManagedMember['role'] } : x)));
    } catch (e) {
      toast.error(errorOf(e));
    }
  };

  const ban = async (ids: string[]) => {
    setBusy(true);
    try {
      for (const id of ids) await moderationApi.ban(serverId, id);
      toast.success(
        `Banned ${ids.length === 1 ? rows.find((r) => r.userId === ids[0])?.displayName : `${ids.length} people`}`
      );
      await load(0);
    } catch (e) {
      toast.error(errorOf(e));
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  };

  const roleOptions = [
    { value: 'all', label: 'Everyone' },
    { value: 'staff', label: 'Staff' },
    { value: 'admin', label: 'Admins' },
    { value: 'moderator', label: 'Moderators' },
    { value: 'member', label: 'Members' },
    ...customRoles.map((r) => ({ value: r._id, label: r.name, dot: r.color })),
  ];
  const sel = [...selected];

  return (
    <Page title="Members" description="Find people, see how they got here, and change many at once." wide>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 h-10 px-3 rounded-lg bg-surface-2 focus-within:ring-4 focus-within:ring-link/15 flex-1 min-w-[200px] max-w-sm">
          <Search className="w-4 h-4 text-fg-4" />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search by name or username"
            aria-label="Search members"
            className="flex-1 min-w-0 bg-transparent text-sm text-fg placeholder-fg-4 focus:outline-none"
          />
        </label>
        <div className="w-[170px]">
          <Select ariaLabel="Filter by role" value={role} onChange={setRole} options={roleOptions} />
        </div>
        <div className="w-[170px]">
          <Select
            ariaLabel="Sort"
            value={sort}
            onChange={setSort}
            options={[
              { value: 'role', label: 'Highest role' },
              { value: 'newest', label: 'Newest first' },
              { value: 'oldest', label: 'Oldest first' },
              { value: 'name', label: 'Name A–Z' },
            ]}
          />
        </div>
      </div>

      <Card>
        <div className="flex items-center gap-3 -mt-1 mb-2 px-2 h-9">
          {touchable.length > 0 && (
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                className="peer sr-only"
                checked={allOn}
                onChange={() => setSelected(allOn ? new Set() : new Set(touchable.map((m) => m.userId)))}
                aria-label="Select everyone shown"
              />
              <CheckMark checked={allOn} />
            </label>
          )}
          <span className="text-sm font-semibold text-fg tabular-nums" aria-live="polite">
            {loading && !rows.length ? 'Loading…' : `${total} ${total === 1 ? 'member' : 'members'}`}
          </span>
        </div>
        <ul className="-mx-2">
          {rows.map((m) => {
            const touch = canTouch(m);
            const on = selected.has(m.userId);
            const muted = m.mutedUntil && new Date(m.mutedUntil) > new Date();
            return (
              <li
                key={m.userId}
                className={`flex items-center gap-3 px-2 min-h-[60px] py-2 rounded-lg transition-colors ${on ? 'bg-surface-2' : 'hover:bg-surface-2/70'}`}
              >
                <label className={`flex items-center ${touch ? 'cursor-pointer' : 'invisible'}`}>
                  <input
                    type="checkbox"
                    className="peer sr-only"
                    checked={on}
                    disabled={!touch}
                    onChange={() => toggle(m.userId)}
                    aria-label={`Select ${m.displayName}`}
                  />
                  <CheckMark checked={on} />
                </label>
                <Tile
                  src={m.avatar}
                  letter={m.displayName.charAt(0).toUpperCase()}
                  style={avatarStyle(m.userId)}
                  size={36}
                  round
                />
                <span className="flex-1 min-w-0">
                  <span className="flex items-center gap-1.5 min-w-0 flex-wrap">
                    <span style={nameStyle(m.userId)} className="text-sm font-semibold truncate">
                      {m.displayName}
                    </span>
                    <span className="text-xs text-fg-4 truncate">@{m.username}</span>
                    {muted && (
                      <span className="text-[11px] font-semibold text-mention bg-[var(--mention-tint)] rounded px-1.5 py-0.5">
                        Muted
                      </span>
                    )}
                    {m.customRoleIds.map((id) => {
                      const r = roleName.get(id);
                      return r ? (
                        <span
                          key={id}
                          className="inline-flex items-center gap-1 text-[11px] text-fg-2 bg-surface-2 rounded px-1.5 py-0.5"
                        >
                          <span
                            className="w-1.5 h-1.5 rounded-full"
                            style={{ background: r.color }}
                            aria-hidden="true"
                          />
                          {r.name}
                        </span>
                      ) : null;
                    })}
                  </span>
                  <span className="block text-fg-3 text-xs mt-0.5 truncate">
                    Joined {ago(m.joinedAt)}
                    {m.joinedVia?.kind === 'invite' &&
                      ` · invite ${m.joinedVia.code ?? ''}${m.joinedVia.inviterName ? ` from ${m.joinedVia.inviterName}` : ''}`}
                    {m.joinedVia?.kind === 'discover' && ' · from Discover'}
                    {' · '}
                    {m.lastMessageAt ? `wrote ${ago(m.lastMessageAt)}` : 'never wrote'}
                  </span>
                </span>
                {perms.canManageRoles && touch ? (
                  <div className="w-[128px] shrink-0">
                    <Select
                      size="sm"
                      ariaLabel={`Role for ${m.displayName}`}
                      value={m.role}
                      onChange={(r) => void changeRole(m, r)}
                      options={[
                        { value: 'member', label: 'Member' },
                        { value: 'moderator', label: 'Moderator' },
                        ...(myRank > 3 ? [{ value: 'admin', label: 'Admin' }] : []),
                      ]}
                    />
                  </div>
                ) : (
                  <span className="h-8 px-2.5 inline-flex items-center rounded-lg bg-surface-2 text-[13px] text-fg-2 shrink-0">
                    {m.isOwner ? 'Owner' : ROLE_LABEL[m.role]}
                  </span>
                )}
                {touch && perms.canBan && (
                  <button
                    type="button"
                    onClick={() => setConfirm({ kind: 'ban', ids: [m.userId], label: m.displayName })}
                    aria-label={`Ban ${m.displayName}`}
                    title="Ban"
                    className="w-8 h-8 rounded-lg flex items-center justify-center text-fg-3 hover:text-mention hover:bg-[var(--mention-tint)] cursor-pointer shrink-0"
                  >
                    <UserX className="w-4 h-4" />
                  </button>
                )}
              </li>
            );
          })}
          {!loading && rows.length === 0 && (
            <li className="text-fg-3 text-sm py-8 text-center">
              {query ? `No one matches “${query}”.` : 'No members here.'}
            </li>
          )}
        </ul>
        {hasMore && (
          <button
            type="button"
            disabled={loading}
            onClick={() => void load(rows.length)}
            className="mt-2 w-full h-9 rounded-lg text-[13px] font-semibold text-fg-2 hover:text-fg hover:bg-surface-2 cursor-pointer disabled:opacity-60"
          >
            {loading ? 'Loading…' : `Show more (${total - rows.length} left)`}
          </button>
        )}
      </Card>

      {perms.can(Permissions.KICK_MEMBERS) && <PruneCard serverId={serverId} onDone={() => void load(0)} />}

      {/* bulk bar */}
      {sel.length > 0 && (
        <div
          role="region"
          aria-label="Selected members"
          className="pop sticky bottom-4 z-10 mt-4 flex flex-wrap items-center gap-2 rounded-xl px-3 py-2.5"
        >
          <span className="text-sm font-semibold text-fg mr-1 tabular-nums">{sel.length} selected</span>
          {perms.canManageRoles && customRoles.length > 0 && (
            <>
              <div className="w-[150px]">
                <Select
                  size="sm"
                  ariaLabel="Add a role to selected"
                  value={null}
                  placeholder="Add role…"
                  disabled={busy}
                  onChange={(id) => void bulk('add_role', sel, id)}
                  options={customRoles.map((r) => ({ value: r._id, label: r.name, dot: r.color, icon: undefined }))}
                />
              </div>
              <div className="w-[150px]">
                <Select
                  size="sm"
                  ariaLabel="Remove a role from selected"
                  value={null}
                  placeholder="Remove role…"
                  disabled={busy}
                  onChange={(id) => void bulk('remove_role', sel, id)}
                  options={customRoles.map((r) => ({ value: r._id, label: r.name, dot: r.color }))}
                />
              </div>
            </>
          )}
          {perms.can(Permissions.KICK_MEMBERS) && (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                setConfirm({ kind: 'kick', ids: sel, label: `${sel.length} ${sel.length === 1 ? 'person' : 'people'}` })
              }
              className="h-8 px-3 rounded-lg bg-[var(--mention-tint)] text-mention text-[13px] font-semibold cursor-pointer disabled:opacity-50"
            >
              Kick
            </button>
          )}
          <button
            type="button"
            onClick={() => setSelected(new Set())}
            aria-label="Clear selection"
            className="ml-auto w-8 h-8 rounded-lg flex items-center justify-center text-fg-3 hover:text-fg hover:bg-surface-2 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {confirm && (
        <div
          role="alertdialog"
          aria-label="Confirm"
          className="pop fixed bottom-6 left-1/2 -translate-x-1/2 z-[120] rounded-xl px-4 py-3 flex items-center gap-3 max-w-[92vw]"
        >
          <Tag className="w-4 h-4 text-mention shrink-0" />
          <span className="text-sm text-fg">
            {confirm.kind === 'kick' ? 'Kick' : 'Ban'} {confirm.label}?{' '}
            <span className="text-fg-3">
              {confirm.kind === 'kick' ? 'They can rejoin with an invite.' : 'They can’t come back until unbanned.'}
            </span>
          </span>
          <button type="button" onClick={() => setConfirm(null)} className="btn-secondary text-sm h-8 py-0">
            Cancel
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => (confirm.kind === 'kick' ? void bulk('kick', confirm.ids) : void ban(confirm.ids))}
            className="btn-danger text-sm h-8 py-0 disabled:opacity-50"
          >
            {confirm.kind === 'kick' ? 'Kick' : 'Ban'}
          </button>
        </div>
      )}
    </Page>
  );
}

/** Remove members who never got a role and haven't written in a while (counted first). */
function PruneCard({ serverId, onDone }: { serverId: string; onDone: () => void }) {
  const [days, setDays] = useState(30);
  const [preview, setPreview] = useState<{ count: number; sample: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => setPreview(null), [days]);
  const check = async () => {
    setBusy(true);
    try {
      const r = await staffApi.prune(serverId, days, true);
      setPreview({ count: r.count ?? 0, sample: r.sample ?? [] });
    } catch (e) {
      toast.error(errorOf(e));
    } finally {
      setBusy(false);
    }
  };
  const run = async () => {
    setBusy(true);
    try {
      const r = await staffApi.prune(serverId, days, false);
      toast.success(`Removed ${r.removed} inactive ${r.removed === 1 ? 'member' : 'members'}`);
      setPreview(null);
      onDone();
    } catch (e) {
      toast.error(errorOf(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card
      title="Clean up inactive members"
      description="People with no role who joined a while ago and haven’t written since. They can come back with an invite."
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-fg-2">Quiet for</span>
        <div className="w-[130px]">
          <Select
            size="sm"
            ariaLabel="Quiet for"
            value={days}
            onChange={setDays}
            options={[7, 30, 90, 180].map((d) => ({ value: d, label: `${d} days` }))}
          />
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => void check()}
          className="btn-secondary text-sm h-8 py-0 disabled:opacity-50"
        >
          Check
        </button>
      </div>
      {preview && (
        <div className="mt-3 flex flex-wrap items-center gap-3 rounded-lg bg-surface-2 px-3 py-2.5">
          <span className="text-sm text-fg flex-1 min-w-0">
            {preview.count === 0
              ? 'No one to remove. Everyone has written or has a role.'
              : `${preview.count} ${preview.count === 1 ? 'member' : 'members'}: ${preview.sample.join(', ')}${preview.count > preview.sample.length ? '…' : ''}`}
          </span>
          {preview.count > 0 && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void run()}
              className="btn-danger text-sm h-8 py-0 disabled:opacity-50"
            >
              Remove {preview.count}
            </button>
          )}
        </div>
      )}
    </Card>
  );
}
