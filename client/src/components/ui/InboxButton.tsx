import { useState, useEffect, useRef } from 'react';
import { Bell } from './icons';
import { useUIStore } from '../../stores/useUIStore';
import { notificationApi } from '../../services/api/notification.api';
import InboxPanel from './InboxPanel';

export const INBOX_REFRESH_EVENT = 'camp:inbox-refresh';

export default function InboxButton() {
  const { showInbox, setShowInbox } = useUIStore();
  const [unreadCount, setUnreadCount] = useState(0);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const load = () =>
      notificationApi
        .getUnreadCount()
        .then(({ count }) => setUnreadCount(count))
        .catch(() => {
          /* keep the last count */
        });
    load();
    // Reading a channel or receiving a mention elsewhere asks the badge to recount.
    window.addEventListener(INBOX_REFRESH_EVENT, load);
    return () => window.removeEventListener(INBOX_REFRESH_EVENT, load);
  }, [showInbox]);

  return (
    <>
      <button
        ref={buttonRef}
        onClick={() => setShowInbox(!showInbox)}
        className="relative w-10 h-10 md:w-8 md:h-8 flex items-center justify-center rounded-lg text-fg-3 hover:text-fg hover:bg-surface-2 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-link"
        title="Notifications"
        aria-label="Open notifications"
      >
        <Bell className="w-4 h-4" />
        {unreadCount > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 flex items-center justify-center bg-chip-red text-white text-[11px] font-bold tabular-nums rounded-full ring-2 ring-surface">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>
      {showInbox && (
        <InboxPanel
          anchorRef={buttonRef}
          onClose={() => {
            setShowInbox(false);
            buttonRef.current?.focus();
          }}
        />
      )}
    </>
  );
}
