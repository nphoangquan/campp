import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import SidebarResizer, { useSidebarWidth } from '../layout/SidebarResizer';
import {
  PlusFlame,
  Users,
  X,
  Search,
  ChevronRight,
  MessageSquare,
  CheckCheck,
  Copy,
  Ban,
  Fingerprint,
} from '../ui/icons';
import { useDMStore } from '../../stores/useDMStore';
import { useAuthStore } from '../../stores/useAuthStore';
import { useUIStore } from '../../stores/useUIStore';
import { dmApi } from '../../services/api/dm.api';
import { friendApi } from '../../services/api/friend.api';
import InboxButton from '../ui/InboxButton';
import { formatDistanceToNowStrict } from 'date-fns';
import UserBar from '../layout/UserBar';
import StatusDot from '../ui/StatusDot';
import { avatarStyle } from '../../utils/identity';
import { copyText, openContextMenu, type MenuSpec } from '../ui/CampMenu';
import { safetyApi } from '../../services/api/safety.api';
import { getSocket } from '../../services/socket/socketService';
import { toast } from 'sonner';

// settings open rarely: loaded on first use
const UserSettings = lazy(() => import('../layout/UserSettings'));

interface Props {
  view: 'friends' | 'plus' | 'dm' | 'conversation';
  currentConversationId: string | null;
  onSelectFriends: () => void;
  onSelectPlus: () => void;
  onSelectConversation: (conversationId: string) => void;
  onLogout: () => void;
  onClose?: () => void;
  /** Phone home screen: fills the width next to the server rail, with a title, online friends and roomier rows. */
  fill?: boolean;
}

export default function DMSidebar({
  view,
  currentConversationId,
  onSelectFriends,
  onSelectPlus,
  onSelectConversation,
  onLogout,
  onClose,
  fill,
}: Props) {
  const { conversations, setConversations, incoming, friends, setFriends } = useDMStore();
  const user = useAuthStore((s) => s.user);
  const showUserSettings = useUIStore((s) => s.showUserSettings);
  const sidebarWidth = useSidebarWidth((s) => s.width);
  const setShowUserSettings = useUIStore((s) => s.setShowUserSettings);
  const [query, setQuery] = useState('');
  const [loaded, setLoaded] = useState(false);

  const [failed, setFailed] = useState(false);
  const loadConversations = useCallback(() => {
    setFailed(false);
    dmApi
      .getConversations()
      .then(({ conversations: c }) => setConversations(c))
      .catch(() => setFailed(true))
      .finally(() => setLoaded(true));
  }, [setConversations]);
  useEffect(() => loadConversations(), [loadConversations]);

  // "3 minutes ago" keeps counting while the list sits open
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);

  // The home screen shows who's around; friends are otherwise loaded by the Friends page.
  useEffect(() => {
    if (!fill) return;
    friendApi
      .getFriends()
      .then((d) => setFriends(d.friends, d.incoming, d.outgoing))
      .catch(() => {
        /* the strip just stays hidden */
      });
  }, [fill, setFriends]);
  const online = fill ? friends.filter((f) => f.status && f.status !== 'offline' && f.status !== 'invisible') : [];
  const openWith = async (userId: string) => {
    const existing = conversations.find((c) => c.participants.some((p) => p._id === userId));
    if (existing) return onSelectConversation(existing._id);
    try {
      const { conversation } = await dmApi.getOrCreateConversation(userId);
      onSelectConversation(conversation._id);
    } catch {
      /* stays on the list */
    }
  };

  const otherOf = (conv: (typeof conversations)[0]) =>
    conv.participants.find((p) => p._id !== user?._id) || conv.participants[0];

  // Right-click a conversation
  const conversationMenu = (
    id: string,
    other: { _id: string; username: string; displayName: string; avatar?: string },
    unread: number
  ): MenuSpec => {
    const blocked = !!user?.blockedUsers?.includes(other._id);
    const markRead = () => {
      getSocket()?.emit('markDMRead', id);
      useDMStore.getState().setUnread(id, 0);
    };
    return {
      target: {
        title: other.displayName,
        subtitle: `@${other.username}`,
        visual: (
          <span
            style={avatarStyle(other._id)}
            className="w-8 h-8 rounded-full overflow-hidden flex items-center justify-center text-xs font-semibold"
          >
            {other.avatar ? (
              <img src={other.avatar} alt="" className="w-full h-full object-cover" />
            ) : (
              other.displayName.charAt(0).toUpperCase()
            )}
          </span>
        ),
      },
      items: [
        { label: 'Open conversation', icon: MessageSquare, onSelect: () => onSelectConversation(id) },
        { label: 'Mark as read', icon: CheckCheck, disabled: !unread, onSelect: markRead },
        { label: 'Copy username', icon: Copy, onSelect: () => copyText(other.username, 'Username') },
        'separator',
        {
          label: blocked ? 'Unblock' : 'Block',
          icon: Ban,
          danger: !blocked,
          onSelect: () =>
            (blocked ? safetyApi.unblock(other._id) : safetyApi.block(other._id))
              .then(() => toast.success(blocked ? `Unblocked ${other.displayName}` : `Blocked ${other.displayName}`))
              .catch(() => toast.error("Couldn't change that. Try again.")),
        },
        { label: 'Copy user ID', icon: Fingerprint, dev: true, onSelect: () => copyText(other._id, 'User ID') },
        {
          label: 'Copy conversation ID',
          icon: Fingerprint,
          dev: true,
          onSelect: () => copyText(id, 'Conversation ID'),
        },
      ],
    };
  };

  const q = query.trim().toLowerCase();
  const shown = q
    ? conversations.filter((c) => {
        const o = otherOf(c);
        return o.displayName.toLowerCase().includes(q) || o.username.toLowerCase().includes(q);
      })
    : conversations;

  return (
    <div
      className={`${fill ? 'flex-1 min-w-0 rounded-tl-2xl' : 'shrink-0'} relative h-full bg-surface flex flex-col`}
      style={fill ? undefined : { width: sidebarWidth }}
    >
      {!fill && <SidebarResizer />}
      {fill && (
        <div className="h-14 pl-4 pr-2 flex items-center gap-2 shrink-0">
          <h1 className="text-fg text-[20px] font-bold tracking-[-0.02em]">Messages</h1>
          <div className="ml-auto">
            <InboxButton />
          </div>
        </div>
      )}
      <div
        className={`${fill ? 'px-3 pb-2' : 'h-12 px-2 shadow-[0_1px_0_var(--line)]'} flex items-center gap-1 shrink-0`}
      >
        {onClose && (
          <button
            onClick={onClose}
            className="md:hidden shrink-0 w-10 h-10 flex items-center justify-center rounded-lg text-fg-3 hover:text-fg hover:bg-surface-2 transition-colors"
            aria-label="Close direct messages"
          >
            <X className="w-5 h-5" />
          </button>
        )}
        <label
          className={`${fill ? 'h-10 px-3 rounded-xl' : 'h-8 px-2.5 rounded-lg'} flex-1 min-w-0 flex items-center gap-2 bg-surface-2 hover:bg-raised focus-within:bg-surface focus-within:ring-4 focus-within:ring-link/15 focus-within:shadow-[inset_0_0_0_1px_var(--line-strong)] transition-colors cursor-text`}
        >
          <Search className="w-3.5 h-3.5 text-fg-4 shrink-0" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setQuery('');
              if (e.key === 'Enter' && shown[0]) onSelectConversation(shown[0]._id);
            }}
            placeholder="Find a conversation"
            aria-label="Find a conversation"
            className="flex-1 min-w-0 bg-transparent text-[14px] md:text-[13px] text-fg placeholder-fg-4 focus:outline-none focus-visible:outline-none"
          />
        </label>
      </div>

      <div className="flex-1 overflow-y-auto p-2">
        {online.length > 0 && !q && (
          <section aria-label="Friends online now" className="-mx-2 mb-2">
            <ul className="flex gap-1 overflow-x-auto px-2 pb-1 [scrollbar-width:none]">
              {online.map((f) => (
                <li key={f._id} className="shrink-0">
                  <button
                    type="button"
                    onClick={() => openWith(f._id)}
                    aria-label={`Message ${f.displayName}`}
                    className="w-[64px] flex flex-col items-center gap-1.5 py-1.5 rounded-xl hover:bg-surface-2 active:scale-95 transition cursor-pointer"
                  >
                    <span className="relative">
                      <span
                        style={avatarStyle(f._id)}
                        className="w-12 h-12 rounded-full flex items-center justify-center overflow-hidden"
                      >
                        {f.avatar ? (
                          <img src={f.avatar} alt="" className="w-full h-full object-cover" />
                        ) : (
                          <span className="text-base font-semibold">{f.displayName.charAt(0).toUpperCase()}</span>
                        )}
                      </span>
                      <StatusDot status={f.status} ringClass="ring-surface" className="absolute bottom-0 right-0" />
                    </span>
                    <span className="max-w-full px-1 text-[11px] text-fg-2 font-medium truncate">{f.displayName}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
        <button
          onClick={onSelectPlus}
          aria-current={view === 'plus' ? 'page' : undefined}
          className={`w-full flex items-center gap-3 ${fill ? 'mb-2 px-3 h-12 rounded-xl bg-surface-2 text-fg font-semibold' : 'mb-0.5 px-2.5 h-10 rounded-lg'} cursor-pointer transition-colors ${
            fill
              ? 'hover:bg-raised'
              : view === 'plus'
                ? 'bg-surface-2 text-fg font-semibold'
                : 'text-fg-2 hover:text-fg hover:bg-surface-2'
          }`}
        >
          <PlusFlame className="w-[18px] h-[18px]" aria-hidden="true" />
          <span className="text-sm">Camp Plus</span>
          {fill && <ChevronRight className="w-4 h-4 text-fg-4 ml-auto" />}
        </button>
        <button
          onClick={onSelectFriends}
          aria-current={view === 'friends' ? 'page' : undefined}
          className={`w-full flex items-center gap-3 ${fill ? 'px-3 h-12 rounded-xl bg-surface-2 text-fg font-semibold' : 'px-2.5 h-10 rounded-lg'} cursor-pointer transition-colors ${
            fill
              ? 'hover:bg-raised'
              : view === 'friends'
                ? 'bg-surface-2 text-fg font-semibold'
                : 'text-fg-2 hover:text-fg hover:bg-surface-2'
          }`}
        >
          <Users className="w-[18px] h-[18px]" />
          <span className="text-sm">Friends</span>
          {incoming.length > 0 && (
            <span
              aria-label={`${incoming.length} pending requests`}
              className="ml-auto min-w-5 h-5 px-1.5 rounded-full bg-chip-red text-white text-[11px] font-bold flex items-center justify-center tabular-nums"
            >
              {incoming.length}
            </span>
          )}
          {fill && <ChevronRight className={`w-4 h-4 text-fg-4 ${incoming.length ? '' : 'ml-auto'}`} />}
        </button>

        <p className="text-fg-3 text-[11px] font-semibold uppercase tracking-[0.08em] px-2.5 mt-5 mb-1.5">
          Direct messages
        </p>

        <ul className="space-y-px">
          {shown.map((conv) => {
            const other = otherOf(conv);
            const isActive = currentConversationId === conv._id && view !== 'friends';
            const last = conv.lastMessage && !conv.lastMessage.deleted ? conv.lastMessage : null;
            const unread = isActive ? 0 : (conv.unreadCount ?? 0);
            return (
              <li key={conv._id}>
                <button
                  onClick={() => onSelectConversation(conv._id)}
                  onContextMenu={(e) => openContextMenu(e, conversationMenu(conv._id, other, unread))}
                  aria-current={isActive ? 'page' : undefined}
                  className={`w-full flex items-center gap-2.5 px-2 ${fill ? 'h-[60px] gap-3 rounded-xl' : 'h-[46px] rounded-lg'} cursor-pointer transition-colors ${
                    isActive ? 'bg-surface-2' : 'hover:bg-surface-2'
                  }`}
                >
                  <span className="relative shrink-0">
                    <span
                      style={avatarStyle(other._id)}
                      className={`${fill ? 'w-10 h-10' : 'w-8 h-8'} rounded-full flex items-center justify-center overflow-hidden`}
                    >
                      {other.avatar ? (
                        <img src={other.avatar} alt="" className="w-full h-full object-cover" />
                      ) : (
                        <span className="text-xs font-semibold">{other.displayName.charAt(0).toUpperCase()}</span>
                      )}
                    </span>
                    <StatusDot
                      status={other.status}
                      ringClass={isActive ? 'ring-surface-2' : 'ring-surface'}
                      className="absolute -bottom-0.5 -right-0.5"
                    />
                  </span>
                  <span className="flex-1 min-w-0 text-left">
                    <span className="flex items-baseline gap-2">
                      <span
                        className={`${fill ? 'text-[15px]' : 'text-sm'} truncate ${isActive || unread ? 'text-fg font-semibold' : 'text-fg-2 font-medium'}`}
                      >
                        {other.displayName}
                      </span>
                      {last && (
                        <span className="ml-auto text-fg-4 text-[11px] shrink-0 tabular-nums">
                          {now - new Date(last.createdAt).getTime() < 60_000
                            ? 'now'
                            : formatDistanceToNowStrict(new Date(last.createdAt), { addSuffix: true })}
                        </span>
                      )}
                    </span>
                    <span
                      className={`block ${fill ? 'text-[13px] mt-0.5' : 'text-xs'} truncate ${unread ? 'text-fg-2 font-medium' : 'text-fg-3'}`}
                    >
                      {last ? last.content || 'Sent an attachment' : 'No messages yet'}
                    </span>
                  </span>
                  {unread > 0 && (
                    <span
                      aria-label={`${unread} unread`}
                      className="shrink-0 min-w-[20px] h-5 px-1.5 rounded-full bg-mention text-white text-[11px] font-bold tabular-nums flex items-center justify-center"
                    >
                      {unread > 99 ? '99+' : unread}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>

        {failed && (
          <div className="mx-1 mt-2 rounded-lg bg-surface-2 px-3 py-2.5">
            <p className="text-fg-2 text-[13px]">Couldn't load your conversations.</p>
            <button
              onClick={loadConversations}
              className="mt-1.5 h-7 px-2.5 rounded-md bg-fg text-bg text-xs font-semibold cursor-pointer"
            >
              Try again
            </button>
          </div>
        )}
        {loaded && !failed && shown.length === 0 && (
          <div className="text-center pt-8 px-4">
            <p className="text-fg-2 text-[13px] font-semibold">{q ? 'No one by that name' : 'No conversations yet'}</p>
            <p className="text-fg-3 text-xs mt-1 leading-relaxed">
              {q ? 'Only people you have a DM with show up here.' : 'Open Friends and message someone to start one.'}
            </p>
          </div>
        )}
      </div>

      <UserBar onLogout={onLogout} overRail={!fill} />
      {showUserSettings && (
        <Suspense fallback={null}>
          <UserSettings onClose={() => setShowUserSettings(false)} />
        </Suspense>
      )}
    </div>
  );
}
