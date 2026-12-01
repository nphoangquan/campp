import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { formatClock, useAppearance } from '../../utils/appearance';
import { toast } from 'sonner';
import { ArrowUp, MessageSquare, Trash2, X } from '../ui/icons';
import MarkdownContent from '../ui/MarkdownContent';
import CharCounter, { MESSAGE_MAX } from '../ui/CharCounter';
import { threadApi } from '../../services/api/thread.api';
import { messageApi } from '../../services/api/message.api';
import { getSocket, stayInRoom } from '../../services/socket/socketService';
import { useAuthStore } from '../../stores/useAuthStore';
import { avatarStyle, nameStyle } from '../../utils/identity';
import type { Message, ThreadInfo } from '../../types';

const time = (d: string) => formatClock(d);
const day = (d: string) => new Date(d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

function Row({
  msg,
  compact,
  canDelete,
  flash,
}: {
  msg: Message;
  compact: boolean;
  canDelete: boolean;
  flash?: boolean;
}) {
  const author = msg.authorId;
  return (
    <li
      data-thread-msg={msg._id}
      className={`group/tm relative flex gap-2.5 px-3 rounded-lg transition-colors duration-300 ${
        flash
          ? 'ring-2 ring-[var(--color-unread)] bg-[color-mix(in_oklab,var(--color-unread)_14%,transparent)]'
          : 'hover:bg-surface-2/60'
      } ${compact ? 'py-0.5' : 'pt-2 pb-0.5'}`}
    >
      {compact ? (
        <span className="w-7 shrink-0" />
      ) : (
        <span
          style={avatarStyle(author._id)}
          className="w-7 h-7 mt-0.5 rounded-full flex items-center justify-center overflow-hidden shrink-0"
        >
          {author.avatar ? (
            <img src={author.avatar} alt="" className="w-full h-full object-cover" />
          ) : (
            <span className="text-[11px] font-semibold">{author.displayName?.charAt(0).toUpperCase()}</span>
          )}
        </span>
      )}
      <div className="min-w-0 flex-1">
        {!compact && (
          <p className="flex items-baseline gap-2">
            <span style={nameStyle(author._id)} className="text-sm font-semibold truncate">
              {author.displayName}
            </span>
            <span className="text-[11px] text-fg-4 tabular-nums shrink-0">
              {day(msg.createdAt)} · {time(msg.createdAt)}
            </span>
          </p>
        )}
        <div className="text-[length:calc(var(--chat-font,15px)-1px)] leading-[1.5] text-fg break-words [overflow-wrap:anywhere]">
          <MarkdownContent content={msg.content} />
        </div>
      </div>
      {canDelete && (
        <button
          type="button"
          onClick={() => messageApi.deleteMessage(msg._id).catch(() => toast.error("Couldn't delete it. Try again."))}
          aria-label="Delete message"
          title="Delete"
          className="absolute right-2 top-1 w-7 h-7 rounded-md hidden group-hover/tm:flex items-center justify-center text-fg-3 hover:text-mention bg-surface cursor-pointer"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      )}
    </li>
  );
}

/**
 * A thread beside the channel: its first message on top, the replies under it, and its own
 * composer. Joins the thread's room while open, so replies arrive live.
 */
export default function ThreadPanel({
  threadId,
  focusId,
  canManageMessages,
  onClose,
}: {
  threadId: string;
  /** A reply to scroll to and highlight when the thread opens (a mention, a link) */
  focusId?: string;
  canManageMessages: boolean;
  onClose: () => void;
}) {
  const me = useAuthStore((s) => s.user);
  useAppearance((s) => s.clock); // times follow the 12/24-hour setting
  const [thread, setThread] = useState<ThreadInfo | null>(null);
  const [starter, setStarter] = useState<Message | null>(null);
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);

  useEffect(() => {
    let alive = true;
    setMessages(null);
    setFailed(false);
    Promise.all([threadApi.get(threadId), messageApi.getMessages(threadId)])
      .then(([t, m]) => {
        if (!alive) return;
        setThread(t.thread);
        setStarter(t.starter);
        setMessages(m.messages);
      })
      .catch(() => alive && setFailed(true));

    const leave = stayInRoom('joinChannel', threadId);
    const socket = getSocket();
    const onNew = (m: Message) =>
      m.channelId === threadId &&
      setMessages((list) => (list?.some((x) => x._id === m._id) ? list : [...(list ?? []), m]));
    const onUpdate = (m: Message) => {
      if (m.channelId === threadId) setMessages((list) => list?.map((x) => (x._id === m._id ? m : x)) ?? list);
      setStarter((s) => (s && s._id === m._id ? m : s));
    };
    const onDelete = ({ messageId }: { messageId: string }) =>
      setMessages((list) => list?.filter((x) => x._id !== messageId) ?? list);
    socket?.on('messageReceived', onNew);
    socket?.on('messageUpdated', onUpdate);
    socket?.on('messageDeleted', onDelete);
    return () => {
      alive = false;
      leave();
      socket?.emit('leaveChannel', threadId);
      socket?.off('messageReceived', onNew);
      socket?.off('messageUpdated', onUpdate);
      socket?.off('messageDeleted', onDelete);
    };
  }, [threadId]);

  // Opened for one reply (a mention or a link): bring it into view and flash it once
  const [flashId, setFlashId] = useState<string | null>(null);
  const focused = useRef(false);
  useLayoutEffect(() => {
    if (!focusId || focused.current || !messages) return;
    focused.current = true;
    const el = listRef.current?.querySelector<HTMLElement>(`[data-thread-msg="${focusId}"]`);
    if (!el) {
      toast("That reply isn't in this thread anymore.");
      return;
    }
    atBottom.current = false;
    el.scrollIntoView({ block: 'center' });
    setFlashId(focusId);
    const t = setTimeout(() => setFlashId(null), 2200);
    return () => clearTimeout(t);
  }, [focusId, messages]);

  // Stay at the newest reply while reading the end of the thread
  useLayoutEffect(() => {
    const el = listRef.current;
    if (el && atBottom.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  const send = () => {
    const content = input.trim();
    if (!content || sending || content.length > MESSAGE_MAX) return;
    const socket = getSocket();
    if (!socket) {
      toast.error("You're offline. Try again in a moment.");
      return;
    }
    setSending(true);
    atBottom.current = true;
    socket.emit('sendMessage', { channelId: threadId, content }, (res: { success: boolean; error?: string }) => {
      setSending(false);
      if (res.success) setInput('');
      else if ((res as { tooFast?: boolean }).tooFast)
        toast.warning('Easy there!', { id: 'too-fast', description: res.error });
      else toast.error(res.error || "Couldn't send. Try again.");
    });
  };

  const replies = messages?.length ?? 0;

  return (
    <aside
      aria-label={thread ? `Thread: ${thread.name}` : 'Thread'}
      className="w-[380px] max-w-[100vw] bg-surface flex flex-col flex-shrink-0 shadow-[-1px_0_0_var(--line)] max-xl:fixed max-xl:right-0 max-xl:top-0 max-xl:bottom-0 max-xl:z-40 max-xl:shadow-[var(--shadow-pop)]"
    >
      <div className="h-12 pl-4 pr-2 flex items-center gap-2 flex-shrink-0 shadow-[0_1px_0_var(--line)]">
        <MessageSquare aria-hidden="true" className="w-4 h-4 text-fg-3 shrink-0" />
        <span className="text-fg font-semibold text-[15px] truncate">{thread?.name ?? 'Thread'}</span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close thread"
          className="ml-auto w-8 h-8 rounded-lg flex items-center justify-center text-fg-3 hover:text-fg hover:bg-surface-2 cursor-pointer shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div
        ref={listRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
        }}
        className="flex-1 overflow-y-auto py-2"
      >
        {failed ? (
          <p className="px-4 py-6 text-sm text-fg-3">Couldn't open this thread. It may have been deleted.</p>
        ) : !messages ? (
          <div className="mx-3 h-20 rounded-lg bg-surface-2 animate-pulse motion-reduce:animate-none" />
        ) : (
          <>
            {starter ? (
              <ul>
                <Row msg={starter} compact={false} canDelete={false} />
              </ul>
            ) : (
              <p className="px-4 pt-2 text-[13px] italic text-fg-4">
                The message this thread started from was deleted.
              </p>
            )}
            <div className="flex items-center gap-2 px-4 my-2" role="separator">
              <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-3 shrink-0">
                {replies} {replies === 1 ? 'reply' : 'replies'}
              </span>
              <span className="flex-1 h-px bg-line" />
            </div>
            {replies === 0 ? (
              <p className="px-4 text-sm text-fg-3">No replies yet. Start the conversation below.</p>
            ) : (
              <ul>
                {messages.map((m, i) => {
                  const prev = messages[i - 1];
                  const compact =
                    !!prev &&
                    prev.authorId._id === m.authorId._id &&
                    new Date(m.createdAt).getTime() - new Date(prev.createdAt).getTime() < 5 * 60_000;
                  return (
                    <Row
                      key={m._id}
                      msg={m}
                      compact={compact}
                      canDelete={m.authorId._id === me?._id || canManageMessages}
                      flash={flashId === m._id}
                    />
                  );
                })}
              </ul>
            )}
          </>
        )}
      </div>

      <div className="p-3 pt-1 flex-shrink-0">
        <div className="flex items-center gap-1 pl-3 pr-1.5 min-h-[46px] rounded-xl bg-bg ring-1 ring-line focus-within:ring-line-strong">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                send();
              }
              if (e.key === 'Escape') onClose();
            }}
            placeholder="Reply in thread"
            aria-label="Reply in thread"
            disabled={failed}
            className="flex-1 min-w-0 bg-transparent text-fg placeholder-fg-4 py-2.5 text-[14px] focus:outline-none focus-visible:outline-none"
          />
          <CharCounter length={input.length} />
          <button
            type="button"
            onClick={send}
            disabled={!input.trim() || sending || input.length > MESSAGE_MAX}
            aria-label="Send reply"
            className="w-8 h-8 shrink-0 flex items-center justify-center rounded-full bg-fg text-bg cursor-pointer disabled:bg-surface-2 disabled:text-fg-4 disabled:cursor-default"
          >
            <ArrowUp className="w-4 h-4" strokeWidth={2.4} />
          </button>
        </div>
      </div>
    </aside>
  );
}
