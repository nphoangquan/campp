import { useCallback, useEffect, useState } from 'react';
import { Users, X, Search } from '../ui/icons';
import { useDMStore } from '../../stores/useDMStore';
import { useAuthStore } from '../../stores/useAuthStore';
import { useUIStore } from '../../stores/useUIStore';
import { dmApi } from '../../services/api/dm.api';
import { formatDistanceToNowStrict } from 'date-fns';
import UserSettings from '../layout/UserSettings';
import UserBar from '../layout/UserBar';
import StatusDot from '../ui/StatusDot';
import { avatarStyle } from '../../utils/identity';

interface Props {
  view: 'friends' | 'dm' | 'conversation';
  currentConversationId: string | null;
  onSelectFriends: () => void;
  onSelectConversation: (conversationId: string) => void;
  onLogout: () => void;
  onClose?: () => void;
}

export default function DMSidebar({
  view,
  currentConversationId,
  onSelectFriends,
  onSelectConversation,
  onLogout,
  onClose,
}: Props) {
  const { conversations, setConversations, incoming } = useDMStore();
  const user = useAuthStore((s) => s.user);
  const showUserSettings = useUIStore((s) => s.showUserSettings);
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

  const otherOf = (conv: (typeof conversations)[0]) =>
    conv.participants.find((p) => p._id !== user?._id) || conv.participants[0];

  const q = query.trim().toLowerCase();
  const shown = q
    ? conversations.filter((c) => {
        const o = otherOf(c);
        return o.displayName.toLowerCase().includes(q) || o.username.toLowerCase().includes(q);
      })
    : conversations;

  return (
    <div className="w-60 shrink-0 h-full bg-surface flex flex-col">
      <div className="h-12 px-2 flex items-center gap-1 shadow-[0_1px_0_var(--line)] shrink-0">
        {onClose && (
          <button
            onClick={onClose}
            className="md:hidden shrink-0 w-10 h-10 flex items-center justify-center rounded-lg text-fg-3 hover:text-fg hover:bg-surface-2 transition-colors"
            aria-label="Close direct messages"
          >
            <X className="w-5 h-5" />
          </button>
        )}
        <label className="flex-1 min-w-0 flex items-center gap-2 h-8 px-2.5 rounded-lg bg-surface-2 hover:bg-raised focus-within:bg-surface focus-within:ring-4 focus-within:ring-link/15 focus-within:shadow-[inset_0_0_0_1px_var(--line-strong)] transition-colors cursor-text">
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
            className="flex-1 min-w-0 bg-transparent text-[13px] text-fg placeholder-fg-4 focus:outline-none focus-visible:outline-none"
          />
        </label>
      </div>

      <div className="flex-1 overflow-y-auto p-2">
        <button
          onClick={onSelectFriends}
          aria-current={view === 'friends' ? 'page' : undefined}
          className={`w-full flex items-center gap-3 px-2.5 h-10 rounded-lg cursor-pointer transition-colors ${
            view === 'friends' ? 'bg-surface-2 text-fg font-semibold' : 'text-fg-2 hover:text-fg hover:bg-surface-2'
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
        </button>

        <p className="text-fg-3 text-[11px] font-semibold uppercase tracking-[0.08em] px-2.5 mt-5 mb-1.5">
          Direct messages
        </p>

        <ul className="space-y-px">
          {shown.map((conv) => {
            const other = otherOf(conv);
            const isActive = currentConversationId === conv._id && view !== 'friends';
            const last = conv.lastMessage && !conv.lastMessage.deleted ? conv.lastMessage : null;
            return (
              <li key={conv._id}>
                <button
                  onClick={() => onSelectConversation(conv._id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`w-full flex items-center gap-2.5 px-2 h-[46px] rounded-lg cursor-pointer transition-colors ${
                    isActive ? 'bg-surface-2' : 'hover:bg-surface-2'
                  }`}
                >
                  <span className="relative shrink-0">
                    <span
                      style={avatarStyle(other._id)}
                      className="w-8 h-8 rounded-full flex items-center justify-center overflow-hidden"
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
                        className={`text-sm truncate ${isActive ? 'text-fg font-semibold' : 'text-fg-2 font-medium'}`}
                      >
                        {other.displayName}
                      </span>
                      {last && (
                        <span className="ml-auto text-fg-4 text-[11px] shrink-0 tabular-nums">
                          {formatDistanceToNowStrict(new Date(last.createdAt), { addSuffix: true })}
                        </span>
                      )}
                    </span>
                    <span className="block text-fg-3 text-xs truncate">
                      {last ? last.content || 'Sent an attachment' : 'No messages yet'}
                    </span>
                  </span>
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

      <UserBar onLogout={onLogout} />
      {showUserSettings && <UserSettings onClose={() => setShowUserSettings(false)} />}
    </div>
  );
}
