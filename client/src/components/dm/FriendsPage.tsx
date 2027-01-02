import AmbientField from '../firstrun/AmbientField';
import { useState, useEffect, useCallback, useRef } from 'react';
import { UserPlus, Check, X, UserMinus, MessageSquare, Search, Users, ChevronLeft } from '../ui/icons';
import StatusDot from '../ui/StatusDot';
import { avatarStyle, nameStyle } from '../../utils/identity';
import InboxButton from '../ui/InboxButton';
import { useDMStore } from '../../stores/useDMStore';
import { friendApi } from '../../services/api/friend.api';
import { dmApi } from '../../services/api/dm.api';
import { toast } from 'sonner';
import type { User } from '../../types';

type Tab = 'online' | 'all' | 'pending' | 'add';

const DEBOUNCE_MS = 400;

interface Props {
  onOpenDM: (conversationId: string) => void;
  /** Phones: Friends is its own screen, with a way back to Messages. */
  onBack?: () => void;
}

export default function FriendsPage({ onOpenDM, onBack }: Props) {
  const { friends, incoming, outgoing, setFriends } = useDMStore();
  const [tab, setTab] = useState<Tab>('online');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<User[]>([]);
  const [addUsername, setAddUsername] = useState('');
  const [searching, setSearching] = useState(false);
  const [sendingUsername, setSendingUsername] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const accepting = useRef(new Set<string>());

  const loadFriends = useCallback(async () => {
    try {
      const data = await friendApi.getFriends();
      setFriends(data.friends, data.incoming, data.outgoing);
    } catch {
      toast.error("Couldn't load your friends. Try again.");
    }
  }, [setFriends]);

  useEffect(() => {
    loadFriends();
  }, [loadFriends]);

  // Debounced search when typing in Add Friend tab
  useEffect(() => {
    if (tab !== 'add') return;
    const q = addUsername.trim();
    if (q.length < 1) {
      setSearchResults([]);
      return;
    }
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(async () => {
      debounceRef.current = null;
      setSearching(true);
      try {
        const { users } = await friendApi.searchUsers(q);
        setSearchResults(users);
      } catch {
        toast.error("Search didn't go through. Try again.");
        setSearchResults([]);
      } finally {
        setSearching(false);
      }
    }, DEBOUNCE_MS);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [tab, addUsername]);

  const handleSendByUsername = async () => {
    const q = addUsername.trim();
    if (!q || sendingUsername) return;
    setSendingUsername(true);
    try {
      await friendApi.sendRequestByUsername(q);
      toast.success('Friend request sent');
      loadFriends();
      setAddUsername('');
      setSearchResults([]);
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error || "Couldn't send the request.";
      toast.error(msg);
    } finally {
      setSendingUsername(false);
    }
  };

  const handleSendRequest = async (targetId: string) => {
    try {
      await friendApi.sendRequest(targetId);
      toast.success('Friend request sent');
      loadFriends();
      setSearchResults((prev) => prev.filter((u) => u._id !== targetId));
    } catch {
      toast.error("Couldn't send the request. Try again.");
    }
  };

  const handleAccept = async (targetId: string) => {
    // the second half of a double press would fail and report an error
    if (accepting.current.has(targetId)) return;
    accepting.current.add(targetId);
    try {
      await friendApi.acceptRequest(targetId);
      toast.success('Friend request accepted');
      await loadFriends();
    } catch {
      toast.error("Couldn't accept the request. Try again.");
    } finally {
      accepting.current.delete(targetId);
    }
  };

  const handleDecline = async (targetId: string) => {
    try {
      await friendApi.declineRequest(targetId);
      loadFriends();
    } catch {
      toast.error("Couldn't decline the request. Try again.");
    }
  };

  const handleCancel = async (targetId: string) => {
    try {
      await friendApi.cancelRequest(targetId);
      loadFriends();
    } catch {
      toast.error("Couldn't cancel the request. Try again.");
    }
  };

  const handleRemove = async (targetId: string) => {
    try {
      await friendApi.removeFriend(targetId);
      toast.success('Friend removed');
      loadFriends();
    } catch {
      toast.error("Couldn't remove this friend. Try again.");
    }
  };

  const handleOpenDM = async (targetId: string) => {
    try {
      const { conversation } = await dmApi.getOrCreateConversation(targetId);
      onOpenDM(conversation._id);
    } catch {
      toast.error("Couldn't open the conversation. Try again.");
    }
  };

  const onlineFriends = friends.filter((f) => f.status !== 'offline' && f.status !== 'invisible');
  const filteredFriends = tab === 'online' ? onlineFriends : friends;
  const q = searchQuery.trim().toLowerCase();
  const displayFriends = q
    ? filteredFriends.filter((f) => f.displayName.toLowerCase().includes(q) || f.username.toLowerCase().includes(q))
    : filteredFriends;

  const tabs: { key: Tab; label: string; count?: number }[] = [
    { key: 'online', label: 'Online', count: onlineFriends.length },
    { key: 'all', label: 'All', count: friends.length },
    { key: 'pending', label: 'Pending', count: incoming.length },
  ];

  const roundBtn =
    'w-9 h-9 rounded-full bg-surface-2 flex items-center justify-center cursor-pointer transition-colors text-fg-2 hover:text-fg hover:bg-raised';

  const Person = ({ u, sub, children }: { u: User; sub: React.ReactNode; children?: React.ReactNode }) => {
    const status = u.status === 'invisible' ? 'offline' : u.status;
    return (
      <li className="group/row flex items-center gap-3 px-3 h-[60px] rounded-xl hover:bg-surface transition-colors">
        <span className="relative shrink-0">
          <span
            style={avatarStyle(u._id)}
            className="w-10 h-10 rounded-full flex items-center justify-center overflow-hidden"
          >
            {u.avatar ? (
              <img src={u.avatar} alt="" className="w-full h-full object-cover" />
            ) : (
              <span className="text-sm font-semibold">{u.displayName.charAt(0).toUpperCase()}</span>
            )}
          </span>
          <StatusDot
            status={status}
            ringClass="ring-bg group-hover/row:ring-surface"
            className="absolute -bottom-0.5 -right-0.5"
          />
        </span>
        <span className="flex-1 min-w-0">
          <span className="flex items-baseline gap-1.5 min-w-0">
            <span style={nameStyle(u._id)} className="text-[15px] font-semibold truncate">
              {u.displayName}
            </span>
            <span className="text-fg-4 text-[13px] truncate hidden sm:inline">@{u.username}</span>
          </span>
          <span className="block text-fg-3 text-[13px] truncate">{sub}</span>
        </span>
        <span className="flex items-center gap-1.5 shrink-0">{children}</span>
      </li>
    );
  };

  const Section = ({ label, count }: { label: string; count: number }) => (
    <p className="text-fg-3 text-[11px] font-semibold uppercase tracking-[0.08em] px-3 mt-2 mb-1.5">
      {label} <span className="tabular-nums text-fg-4">{count}</span>
    </p>
  );

  const Empty = ({ title, body, action }: { title: string; body: string; action?: React.ReactNode }) => (
    <div className="relative overflow-hidden min-h-[360px] flex items-center justify-center rounded-xl">
      <AmbientField contained />
      <div className="relative text-center px-6">
        <h2 className="text-[26px] leading-tight font-bold tracking-[-0.02em] text-fg">{title}</h2>
        <p className="mt-3 text-fg-3 text-[15px] max-w-[38ch] mx-auto">{body}</p>
        {action}
      </div>
    </div>
  );

  const STATUS_LABEL: Record<string, string> = {
    online: 'Online',
    idle: 'Idle',
    dnd: 'Do not disturb',
    offline: 'Offline',
    invisible: 'Offline',
  };

  const tabList = (cls: string, tabCls: string) => (
    <div role="tablist" aria-label="Friends filter" className={cls}>
      {tabs.map((t) => (
        <button
          key={t.key}
          role="tab"
          aria-selected={tab === t.key}
          onClick={() => setTab(t.key)}
          className={`${tabCls} rounded-md text-[13px] font-semibold cursor-pointer transition-all whitespace-nowrap inline-flex items-center gap-1.5 ${
            tab === t.key ? 'bg-surface text-fg shadow-[var(--shadow-soft)]' : 'text-fg-3 hover:text-fg'
          }`}
        >
          {t.label}
          {t.count !== undefined && t.count > 0 && (
            <span
              className={`min-w-[18px] h-[18px] px-1 rounded-full text-[11px] font-bold tabular-nums flex items-center justify-center ${
                t.key === 'pending' ? 'bg-chip-red text-white' : 'bg-raised text-fg-2'
              }`}
            >
              {t.count}
            </span>
          )}
        </button>
      ))}
    </div>
  );

  return (
    <div className="flex-1 flex flex-col bg-bg min-w-0 overflow-hidden">
      {/* Header */}
      <div className="h-12 px-4 flex items-center gap-3 bg-surface shadow-[0_1px_0_var(--line)] relative z-[1] shrink-0">
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to messages"
            className="-ml-2 w-10 h-10 flex items-center justify-center rounded-lg text-fg-3 hover:text-fg hover:bg-surface-2 transition-colors cursor-pointer"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
        )}
        <span
          className={`${onBack ? 'flex mr-auto' : 'hidden md:flex'} items-center gap-2 text-fg font-semibold text-[15px] shrink-0`}
        >
          <Users className="w-[18px] h-[18px] text-fg-3" />
          Friends
        </span>
        {onBack
          ? null
          : tabList(
              'flex items-center gap-0.5 p-0.5 rounded-lg bg-surface-2 overflow-x-auto min-w-0 [scrollbar-width:none]',
              'h-7 px-3'
            )}
        <button
          onClick={() => setTab('add')}
          aria-pressed={tab === 'add'}
          className={`h-8 px-3 rounded-lg text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition shrink-0 ${
            tab === 'add' ? 'bg-surface-2 text-fg' : 'bg-fg text-bg hover:opacity-90'
          }`}
        >
          <UserPlus className="w-4 h-4" />
          <span className="hidden sm:inline">Add friend</span>
        </button>
        <div className={onBack ? '' : 'ml-auto'}>
          <InboxButton />
        </div>
      </div>

      {onBack && tab !== 'add' && (
        <div className="px-3 pt-3 shrink-0">
          {tabList('flex items-center gap-0.5 p-1 rounded-xl bg-surface-2', 'flex-1 justify-center h-9')}
        </div>
      )}

      <div className="flex-1 overflow-y-auto">
        <div className="max-w-[880px] mx-auto px-4 sm:px-6 py-5">
          {/* Add friend */}
          {tab === 'add' && (
            <>
              <h2 className="text-fg font-bold text-[20px] tracking-[-0.01em]">Add a friend</h2>
              <p className="text-fg-3 text-[15px] mt-1 mb-4">
                Type their username. Matches appear as you type, or press Enter to send the request straight away.
              </p>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  handleSendByUsername();
                }}
                className="flex items-center gap-2 h-12 pl-4 pr-1.5 rounded-xl bg-surface ring-1 ring-line focus-within:ring-line-strong shadow-[var(--shadow-soft)] transition-shadow"
              >
                <Search className="w-4 h-4 text-fg-4 shrink-0" />
                <input
                  type="text"
                  value={addUsername}
                  onChange={(e) => setAddUsername(e.target.value)}
                  aria-label="Username"
                  className="flex-1 min-w-0 bg-transparent text-[15px] text-fg placeholder-fg-4 focus:outline-none focus-visible:outline-none"
                  placeholder="e.g. minhanh.ng"
                  autoFocus
                />
                <button
                  type="submit"
                  disabled={!addUsername.trim() || sendingUsername}
                  className="h-9 px-4 rounded-lg bg-fg text-bg text-sm font-semibold hover:opacity-90 active:scale-[0.98] transition disabled:opacity-40 disabled:cursor-default cursor-pointer"
                >
                  {sendingUsername ? 'Sending…' : 'Send request'}
                </button>
              </form>

              <div className="mt-5">
                {searching && addUsername.trim() ? (
                  <div className="space-y-1" aria-label="Searching">
                    {[0, 1].map((k) => (
                      <div
                        key={k}
                        className="h-[60px] rounded-xl bg-surface/60 animate-pulse motion-reduce:animate-none"
                      />
                    ))}
                  </div>
                ) : addUsername.trim() && searchResults.length === 0 ? (
                  <p className="text-fg-3 text-sm px-3">
                    Nobody goes by “{addUsername.trim()}”. Check the spelling, usernames are exact.
                  </p>
                ) : searchResults.length > 0 ? (
                  <>
                    <Section label="Matches" count={searchResults.length} />
                    <ul className="space-y-0.5">
                      {searchResults.map((u) => {
                        const isFriend = friends.some((f) => f._id === u._id);
                        const isPending = outgoing.some((f) => f._id === u._id);
                        return (
                          <Person key={u._id} u={u} sub={STATUS_LABEL[u.status] ?? 'Offline'}>
                            {isFriend ? (
                              <span className="h-8 px-3 rounded-lg bg-surface-2 text-fg-3 text-[13px] font-medium inline-flex items-center gap-1.5">
                                <Check className="w-3.5 h-3.5" /> Friends
                              </span>
                            ) : isPending ? (
                              <span className="h-8 px-3 rounded-lg bg-surface-2 text-fg-3 text-[13px] font-medium inline-flex items-center">
                                Request sent
                              </span>
                            ) : (
                              <button
                                onClick={() => handleSendRequest(u._id)}
                                className="h-8 px-3 rounded-lg bg-fg text-bg text-[13px] font-semibold hover:opacity-90 cursor-pointer transition inline-flex items-center gap-1.5"
                              >
                                <UserPlus className="w-3.5 h-3.5" /> Add
                              </button>
                            )}
                          </Person>
                        );
                      })}
                    </ul>
                  </>
                ) : null}
              </div>
            </>
          )}

          {/* Pending */}
          {tab === 'pending' &&
            (incoming.length === 0 && outgoing.length === 0 ? (
              <Empty
                title="No pending requests"
                body="Requests people send you, and the ones you send, wait here until someone answers."
                action={
                  <button
                    type="button"
                    onClick={() => setTab('add')}
                    className="btn-primary mt-6 inline-flex items-center gap-2"
                  >
                    <UserPlus className="w-4 h-4" aria-hidden="true" /> Add friend
                  </button>
                }
              />
            ) : (
              <>
                {incoming.length > 0 && (
                  <>
                    <Section label="Received" count={incoming.length} />
                    <ul className="space-y-0.5 mb-5">
                      {incoming.map((u) => (
                        <Person key={u._id} u={u} sub="Wants to be friends">
                          <button
                            onClick={() => handleAccept(u._id)}
                            className="h-8 px-3 rounded-lg bg-fg text-bg text-[13px] font-semibold hover:opacity-90 cursor-pointer transition inline-flex items-center gap-1.5"
                          >
                            <Check className="w-3.5 h-3.5" /> Accept
                          </button>
                          <button
                            onClick={() => handleDecline(u._id)}
                            className={`${roundBtn} w-8 h-8 hover:text-mention`}
                            aria-label={`Decline ${u.displayName}`}
                            title="Decline"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </Person>
                      ))}
                    </ul>
                  </>
                )}
                {outgoing.length > 0 && (
                  <>
                    <Section label="Sent" count={outgoing.length} />
                    <ul className="space-y-0.5">
                      {outgoing.map((u) => (
                        <Person key={u._id} u={u} sub="Waiting for an answer">
                          <button
                            onClick={() => handleCancel(u._id)}
                            className="h-8 px-3 rounded-lg bg-surface-2 text-fg-2 text-[13px] font-medium hover:bg-raised hover:text-fg cursor-pointer transition-colors"
                          >
                            Cancel
                          </button>
                        </Person>
                      ))}
                    </ul>
                  </>
                )}
              </>
            ))}

          {/* Online / All */}
          {(tab === 'online' || tab === 'all') && (
            <>
              {filteredFriends.length > 0 && (
                <label className="flex items-center gap-2 h-10 px-3 mb-4 rounded-lg bg-surface-2 hover:bg-raised focus-within:bg-surface focus-within:ring-4 focus-within:ring-link/15 focus-within:shadow-[inset_0_0_0_1px_var(--line-strong)] transition-colors cursor-text">
                  <Search className="w-4 h-4 text-fg-4 shrink-0" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    aria-label="Search friends"
                    className="flex-1 min-w-0 bg-transparent text-sm text-fg placeholder-fg-4 focus:outline-none focus-visible:outline-none"
                    placeholder="Search friends"
                  />
                </label>
              )}

              {displayFriends.length > 0 ? (
                <>
                  <Section label={tab === 'online' ? 'Online' : 'All friends'} count={displayFriends.length} />
                  <ul className="space-y-0.5">
                    {displayFriends.map((friend) => (
                      <Person key={friend._id} u={friend} sub={STATUS_LABEL[friend.status] ?? 'Offline'}>
                        {confirmRemove === friend._id ? (
                          <>
                            <button
                              onClick={() => {
                                setConfirmRemove(null);
                                handleRemove(friend._id);
                              }}
                              className="h-8 px-3 rounded-lg bg-[var(--mention-tint)] text-mention text-[13px] font-semibold cursor-pointer"
                            >
                              Remove friend
                            </button>
                            <button
                              onClick={() => setConfirmRemove(null)}
                              className="h-8 px-3 rounded-lg bg-surface-2 text-fg-2 text-[13px] font-medium hover:bg-raised cursor-pointer"
                            >
                              Keep
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              onClick={() => handleOpenDM(friend._id)}
                              className={roundBtn}
                              aria-label={`Message ${friend.displayName}`}
                              title="Message"
                            >
                              <MessageSquare className="w-4 h-4" />
                            </button>
                            <button
                              onClick={() => setConfirmRemove(friend._id)}
                              className={`${roundBtn} hover:text-mention opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100`}
                              aria-label={`Remove ${friend.displayName}`}
                              title="Remove friend"
                            >
                              <UserMinus className="w-4 h-4" />
                            </button>
                          </>
                        )}
                      </Person>
                    ))}
                  </ul>
                </>
              ) : q ? (
                <p className="text-fg-3 text-sm px-3">No friend matches “{searchQuery.trim()}”.</p>
              ) : (
                <Empty
                  title={tab === 'online' ? 'Nobody online right now' : 'No friends yet'}
                  body={
                    tab === 'online'
                      ? 'Friends show up here the moment they come online.'
                      : 'Add people by username to message them directly and see when they are around.'
                  }
                  action={
                    <button
                      type="button"
                      onClick={() => setTab('add')}
                      className="btn-primary mt-6 inline-flex items-center gap-2"
                    >
                      <UserPlus className="w-4 h-4" aria-hidden="true" /> Add friend
                    </button>
                  }
                />
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
