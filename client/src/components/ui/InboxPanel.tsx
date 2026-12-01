import { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Bell, Check, Settings, AtSign, ArrowRight } from './icons';
import { avatarStyle, nameStyle } from '../../utils/identity';
import { useNavigate } from 'react-router-dom';
import { notificationApi } from '../../services/api/notification.api';
import type { NotificationItem } from '../../services/api/notification.api';
import { useUIStore } from '../../stores/useUIStore';
import { formatDistanceToNow } from 'date-fns';
import { toast } from 'sonner';

/** The server's page size for the inbox: a full page means there may be more. */
const PAGE = 50;

type Tab = 'unreads' | 'mentions';

interface Props {
  anchorRef: React.RefObject<HTMLElement | null>;
  onClose: () => void;
}

export default function InboxPanel({ anchorRef, onClose }: Props) {
  const navigate = useNavigate();
  const { setShowUserSettings } = useUIStore();
  const [tab, setTab] = useState<Tab>('mentions');
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const loadMore = async () => {
    const last = notifications[notifications.length - 1];
    if (!last) return;
    setLoadingMore(true);
    try {
      const { notifications: more = [] } = await notificationApi.getNotifications(tab, last._id);
      setNotifications((prev) => [...prev, ...more.filter((m) => !prev.some((p) => p._id === m._id))]);
      setHasMore(more.length >= PAGE);
    } catch {
      /* the button stays for another try */
    } finally {
      setLoadingMore(false);
    }
  };
  const panelRef = useRef<HTMLDivElement>(null);

  const loadData = async () => {
    setLoading(true);
    try {
      const [countRes, dataRes] = await Promise.all([
        notificationApi.getUnreadCount(),
        notificationApi.getNotifications(tab),
      ]);
      setUnreadCount(countRes.count);
      setNotifications(dataRes.notifications ?? []);
      setHasMore((dataRes.notifications?.length ?? 0) >= PAGE);
    } catch {
      setNotifications([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [tab]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (
        panelRef.current &&
        !panelRef.current.contains(e.target as Node) &&
        anchorRef.current &&
        !anchorRef.current.contains(e.target as Node)
      ) {
        onClose();
      }
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose, anchorRef]);

  const handleJumpToMessage = (n: NotificationItem) => {
    const serverId = typeof n.serverId === 'object' ? n.serverId?._id : n.serverId;
    const channelId = typeof n.channelId === 'object' ? n.channelId?._id : n.channelId;
    if (serverId && channelId) {
      // ?m= jumps to the message; a reply in a thread opens that thread on it
      const messageId = n.messageId;
      navigate(`/channels/${serverId}/${channelId}${messageId ? `?m=${messageId}` : ''}`);
      onClose();
    }
  };

  const handleOpenNotificationSettings = () => {
    setShowUserSettings(true);
    onClose();
  };

  const handleMarkAllRead = async () => {
    try {
      await notificationApi.markAllRead();
      setUnreadCount(0);
      setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
      loadData();
    } catch {
      toast.error("Couldn't mark your mentions as read. Try again.");
    }
  };

  const rect = anchorRef.current?.getBoundingClientRect();
  const top = rect ? rect.bottom + 8 : 56;
  const right = rect ? Math.max(8, window.innerWidth - rect.right) : 16;

  const idOf = (v: NotificationItem['serverId'] | NotificationItem['channelId']) =>
    typeof v === 'object' ? v?._id : v;
  const verb = (n: NotificationItem) =>
    n.type === 'everyone'
      ? 'mentioned @everyone'
      : n.type === 'here'
        ? 'mentioned @here'
        : n.type === 'dm'
          ? 'messaged you'
          : 'mentioned you';

  const TABS: { key: Tab; label: string }[] = [
    { key: 'mentions', label: 'All mentions' },
    { key: 'unreads', label: 'Not seen yet' },
  ];

  const content = (
    <div
      ref={panelRef}
      role="dialog"
      aria-label="Inbox"
      className="pop fixed z-[100] w-[360px] max-w-[calc(100vw-16px)] max-h-[min(520px,calc(100vh-80px))] rounded-xl flex flex-col overflow-hidden animate-[pop-in_140ms_ease-out] motion-reduce:animate-none"
      style={{ top, right }}
    >
      <div className="flex items-center justify-between pl-4 pr-2 h-12 shrink-0">
        <div className="flex items-center gap-2">
          <span className="text-fg font-semibold text-[15px]">Inbox</span>
          <span className="text-fg-3 text-xs">Mentions of you</span>
          {unreadCount > 0 && (
            <span className="min-w-5 h-5 px-1.5 rounded-full bg-chip-red text-white text-[11px] font-bold flex items-center justify-center tabular-nums">
              {unreadCount > 99 ? '99+' : unreadCount}
            </span>
          )}
        </div>
        <div className="flex items-center gap-0.5">
          {unreadCount > 0 && (
            <button
              onClick={handleMarkAllRead}
              className="h-8 px-2.5 rounded-lg text-fg-3 hover:text-fg hover:bg-surface-2 text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Check className="w-4 h-4" />
              Mark all read
            </button>
          )}
          <button
            onClick={handleOpenNotificationSettings}
            aria-label="Notification settings"
            title="Notification settings"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-fg-3 hover:text-fg hover:bg-surface-2 transition-colors cursor-pointer"
          >
            <Settings className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="px-3 pb-2 shrink-0">
        <div role="tablist" aria-label="Inbox filter" className="grid grid-cols-2 p-1 rounded-lg bg-surface-2">
          {TABS.map((t) => (
            <button
              key={t.key}
              role="tab"
              aria-selected={tab === t.key}
              onClick={() => setTab(t.key)}
              className={`h-8 rounded-md text-[13px] font-semibold cursor-pointer transition-all ${
                tab === t.key ? 'bg-surface text-fg shadow-[var(--shadow-soft)]' : 'text-fg-3 hover:text-fg'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <div
        className={`flex-1 overflow-y-auto px-2 pb-2 ${loading || notifications.length === 0 ? 'min-h-[220px]' : ''}`}
      >
        {loading ? (
          <div className="space-y-1 pt-1" aria-label="Loading">
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex gap-3 px-2 py-2.5">
                <span className="w-9 h-9 rounded-full bg-surface-2 animate-pulse motion-reduce:animate-none" />
                <span className="flex-1 space-y-2 pt-1">
                  <span className="block h-3 w-3/4 rounded bg-surface-2 animate-pulse motion-reduce:animate-none" />
                  <span className="block h-3 w-1/3 rounded bg-surface-2 animate-pulse motion-reduce:animate-none" />
                </span>
              </div>
            ))}
          </div>
        ) : notifications.length === 0 ? (
          <div className="flex flex-col items-center text-center px-8 pt-10 pb-8">
            <span className="w-11 h-11 rounded-full bg-surface-2 flex items-center justify-center mb-3">
              {tab === 'mentions' ? <AtSign className="w-5 h-5 text-fg-3" /> : <Bell className="w-5 h-5 text-fg-3" />}
            </span>
            <p className="text-fg text-sm font-semibold">
              {tab === 'mentions' ? 'No mentions yet' : 'No unseen mentions'}
            </p>
            <p className="text-fg-3 text-[13px] mt-1 leading-relaxed">
              {tab === 'mentions'
                ? 'When someone @mentions you, it lands here so you can jump straight to it.'
                : 'Every mention of you has been seen. Unread channel messages show as gold counts in the channel list.'}
            </p>
          </div>
        ) : (
          <ul className="space-y-0.5">
            {notifications.map((n) => {
              const canJump = !!(idOf(n.serverId) && idOf(n.channelId));
              const channel = typeof n.channelId === 'object' ? n.channelId?.name : null;
              const server = n.serverId && typeof n.serverId === 'object' ? n.serverId.name : null;
              return (
                <li key={n._id}>
                  <button
                    type="button"
                    disabled={!canJump}
                    onClick={() => handleJumpToMessage(n)}
                    className="w-full text-left flex items-start gap-3 px-2 py-2.5 rounded-lg hover:bg-surface-2 transition-colors cursor-pointer disabled:cursor-default group/n"
                  >
                    <span
                      style={avatarStyle(n.authorId?._id)}
                      className="w-9 h-9 rounded-full flex items-center justify-center shrink-0 overflow-hidden"
                    >
                      {n.authorId?.avatar ? (
                        <img src={n.authorId.avatar} alt="" className="w-full h-full object-cover" />
                      ) : (
                        <span className="text-sm font-semibold">
                          {n.authorId?.displayName?.charAt(0)?.toUpperCase() ?? '?'}
                        </span>
                      )}
                    </span>
                    <span className="flex-1 min-w-0">
                      <span className="block text-[13px] leading-snug text-fg-2">
                        <span style={nameStyle(n.authorId?._id)} className="font-semibold">
                          {n.authorId?.displayName ?? 'Someone'}
                        </span>{' '}
                        {verb(n)}
                        {channel && (
                          <>
                            {' in '}
                            <span className="text-fg font-medium">#{channel}</span>
                          </>
                        )}
                      </span>
                      <span className="mt-0.5 flex items-center gap-1.5 text-xs text-fg-4">
                        {server && (
                          <span className="truncate max-w-[180px]" title={server}>
                            {server}
                          </span>
                        )}
                        {server && <span aria-hidden="true">·</span>}
                        <span className="shrink-0">
                          {formatDistanceToNow(new Date(n.createdAt), { addSuffix: true })}
                        </span>
                        {canJump && (
                          <span className="ml-auto inline-flex items-center gap-0.5 text-fg-3 opacity-0 group-hover/n:opacity-100 group-focus-visible/n:opacity-100 transition-opacity">
                            Jump <ArrowRight className="w-3 h-3" />
                          </span>
                        )}
                      </span>
                    </span>
                    {!n.read && <span aria-label="Unread" className="mt-1.5 w-2 h-2 rounded-full bg-unread shrink-0" />}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {hasMore && notifications.length > 0 && (
          <button
            type="button"
            onClick={loadMore}
            disabled={loadingMore}
            className="w-full h-9 mt-1 rounded-lg text-[13px] font-semibold text-fg-2 hover:text-fg hover:bg-surface-2 cursor-pointer disabled:opacity-60"
          >
            {loadingMore ? 'Loading…' : 'Load older'}
          </button>
        )}
      </div>
    </div>
  );

  return createPortal(content, document.body);
}
