import { useState, useEffect, useRef, useCallback } from 'react';
import {
  Paperclip,
  X,
  FileText,
  ChevronLeft,
  Check,
  CheckCheck,
  Smile,
  ArrowUp,
  UserRound,
  SmilePlus,
} from '../ui/icons';
import EmojiPicker from '../emoji/EmojiPicker';
import EmojiAutocomplete from '../emoji/EmojiAutocomplete';
import ReactionChips from '../emoji/ReactionChips';
import { AnyEmoji, emojiLabel, useQuickReactions } from '../emoji/Emoji';
import { findCustomEmoji } from '../emoji/Emoji';
import { encodeShortcodes } from '../emoji/emojiCore';
import { usePendingCaret } from '../../hooks/usePendingCaret';
import InboxButton from '../ui/InboxButton';
import { useDMStore } from '../../stores/useDMStore';
import { useAuthStore } from '../../stores/useAuthStore';
import { dmApi } from '../../services/api/dm.api';
import { messageApi } from '../../services/api/message.api';
import { getSocket, stayInRoom, SOCKET_RECONNECTED_EVENT } from '../../services/socket/socketService';
import { toast } from 'sonner';
import type { DirectMessage, Attachment, User } from '../../types';
import MarkdownContent from '../ui/MarkdownContent';
import LinkPreview from '../ui/LinkPreview';
import MessageSkeleton from '../ui/MessageSkeleton';
import StatusDot from '../ui/StatusDot';
import UserProfilePopup, { profileAnchor, type ProfileAnchor } from '../ui/UserProfilePopup';
import { extractUrls } from '../../utils/extractUrls';

const DM_TYPING_TIMEOUT_MS = 5000;
import CharCounter, { MESSAGE_MAX } from '../ui/CharCounter';
import { avatarStyle, nameStyle } from '../../utils/identity';

/** The same clock as the header time without AM/PM, so it fits the gutter on one line (the full time is in its title). */
const gutterTime = (d: string) =>
  new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' })
    .formatToParts(new Date(d))
    .filter((p) => p.type !== 'dayPeriod')
    .map((p) => p.value)
    .join('')
    .trim();

interface Props {
  conversationId: string;
  onOpenDMSidebar?: () => void;
  showMenuButton?: boolean;
}

const STATUS_LABEL: Record<string, string> = {
  online: 'Online',
  idle: 'Idle',
  dnd: 'Do not disturb',
  offline: 'Offline',
  invisible: 'Offline',
};

const formatTime = (d: string) => new Date(d).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
const formatDate = (d: string) =>
  new Date(d).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' });
const sameDay = (a: string, b: string) => new Date(a).toDateString() === new Date(b).toDateString();

function Avatar({ user, size }: { user: Pick<User, '_id' | 'avatar' | 'displayName'>; size: number }) {
  return (
    <span
      style={{ ...avatarStyle(user._id), width: size, height: size }}
      className="rounded-full flex items-center justify-center overflow-hidden shrink-0"
    >
      {user.avatar ? (
        <img src={user.avatar} alt="" className="w-full h-full object-cover" />
      ) : (
        <span className="font-semibold" style={{ fontSize: Math.round(size * 0.38) }}>
          {user.displayName?.charAt(0).toUpperCase()}
        </span>
      )}
    </span>
  );
}

export default function DMChat({ conversationId, onOpenDMSidebar, showMenuButton }: Props) {
  const {
    messages,
    loading,
    setMessages,
    addMessage,
    setHasMore,
    setLoading,
    clearMessages,
    currentConversation,
    updateConversationLastMessage,
  } = useDMStore();
  const user = useAuthStore((s) => s.user);
  const [input, setInput] = useState('');
  const [pendingAttachments, setPendingAttachments] = useState<Attachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [emojiAt, setEmojiAt] = useState<DOMRect | null>(null);
  const [reactPicker, setReactPicker] = useState<{ id: string; rect: DOMRect } | null>(null);
  const quickReactions = useQuickReactions(3, null);
  const updateReactions = useDMStore((st) => st.updateReactions);

  /** Toggle your reaction: shown straight away, then the server's broadcast settles it. */
  const toggleReaction = (messageId: string, emoji: string) => {
    const me = user?._id;
    const msg = useDMStore.getState().messages.find((m) => m._id === messageId);
    if (!me || !msg) return;
    const next = (msg.reactions ?? []).map((r) => ({ ...r, users: [...r.users] }));
    const hit = next.find((r) => r.emoji === emoji);
    if (hit) {
      hit.users = hit.users.includes(me) ? hit.users.filter((u) => u !== me) : [...hit.users, me];
    } else next.push({ emoji, users: [me] });
    updateReactions(
      messageId,
      next.filter((r) => r.users.length > 0)
    );
    getSocket()?.emit('toggleDMReaction', { messageId, emoji }, (res: { success: boolean; error?: string }) => {
      if (!res?.success) {
        updateReactions(messageId, msg.reactions ?? []);
        toast.error(res?.error || "Couldn't add that reaction.");
      }
    });
  };
  const [profile, setProfile] = useState<{ user: User; position: ProfileAnchor } | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const placeCaret = usePendingCaret(inputRef, input);

  const otherUser = currentConversation?.participants.find((p) => p._id !== user?._id);
  const [otherTyping, setOtherTyping] = useState(false);
  const typingTimer = useRef<number | undefined>(undefined);
  const lastTypingSent = useRef(0);
  const otherStatus = otherUser?.status === 'invisible' ? 'offline' : otherUser?.status || 'offline';

  const loadMessages = useCallback(async () => {
    setLoading(true);
    clearMessages();
    try {
      const { messages: msgs } = await dmApi.getMessages(conversationId);
      setMessages(msgs);
      setHasMore(msgs.length >= 50);
    } catch {
      toast.error("Couldn't load this conversation. Try again.");
    } finally {
      setLoading(false);
    }
  }, [conversationId, setMessages, setHasMore, setLoading, clearMessages]);

  useEffect(() => {
    loadMessages();
    // joined again automatically after a reconnect
    const leaveRoom = stayInRoom('joinDM', conversationId);
    getSocket()?.emit('markDMRead', conversationId);
    useDMStore.getState().setUnread(conversationId, 0);
    return () => {
      leaveRoom();
      getSocket()?.emit('leaveDM', conversationId);
    };
  }, [conversationId, loadMessages]);

  // Back from a dropped connection: add whatever arrived meanwhile.
  useEffect(() => {
    const onBack = () => {
      dmApi
        .getMessages(conversationId)
        .then(({ messages: msgs }) => {
          for (const m of msgs) useDMStore.getState().addMessage(m);
        })
        .catch(() => {
          /* the next message or a reopen fills the gap */
        });
    };
    window.addEventListener(SOCKET_RECONNECTED_EVENT, onBack);
    return () => window.removeEventListener(SOCKET_RECONNECTED_EVENT, onBack);
  }, [conversationId]);

  useEffect(() => {
    const socket = getSocket();
    if (!socket) return;

    const handleDM = (message: DirectMessage) => {
      if (message.conversationId === conversationId) {
        addMessage(message);
        updateConversationLastMessage(conversationId, message);
        if (message.authorId._id !== user?._id) socket.emit('markDMRead', conversationId);
      }
    };

    const handleDMRead = (data: { conversationId: string; userId: string }) => {
      if (data.conversationId === conversationId) {
        useDMStore.setState((s) => ({
          messages: s.messages.map((m) =>
            m.authorId._id === user?._id && !(m.readBy || []).includes(data.userId)
              ? { ...m, readBy: [...(m.readBy || []), data.userId] }
              : m
          ),
        }));
      }
    };

    // The other person typing: shown for a few seconds after each signal, cleared when their message lands.
    const handleTyping = (data: { conversationId: string; userId: string }) => {
      if (data.conversationId !== conversationId || data.userId === user?._id) return;
      setOtherTyping(true);
      window.clearTimeout(typingTimer.current);
      typingTimer.current = window.setTimeout(() => setOtherTyping(false), DM_TYPING_TIMEOUT_MS);
    };
    const stopTypingOnMessage = (m: DirectMessage) => {
      if (m.conversationId === conversationId && m.authorId?._id !== user?._id) {
        window.clearTimeout(typingTimer.current);
        setOtherTyping(false);
      }
    };

    socket.on('dmReceived', handleDM);
    socket.on('dmReceived', stopTypingOnMessage);
    socket.on('dmRead', handleDMRead);
    socket.on('dmTypingStart', handleTyping);
    return () => {
      socket.off('dmReceived', handleDM);
      socket.off('dmReceived', stopTypingOnMessage);
      socket.off('dmRead', handleDMRead);
      socket.off('dmTypingStart', handleTyping);
      window.clearTimeout(typingTimer.current);
      setOtherTyping(false);
    };
  }, [conversationId, addMessage, updateConversationLastMessage, user?._id]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const canSend = (!!input.trim() || pendingAttachments.length > 0) && input.length <= MESSAGE_MAX;

  const handleSend = async () => {
    const content = encodeShortcodes(input.trim(), (n) => findCustomEmoji(n));
    if (!canSend) return;
    const socket = getSocket();
    if (!socket) {
      toast.error("You're offline. Your message wasn't sent.");
      return;
    }
    const draft = input;
    const draftAttachments = pendingAttachments;
    socket.emit(
      'sendDM',
      {
        conversationId,
        content: content || '',
        attachments: pendingAttachments.length > 0 ? pendingAttachments : undefined,
      },
      (res: { success?: boolean; error?: string }) => {
        if (!res?.success) {
          // Put the words back so nothing typed is lost.
          setInput((now) => (now ? now : draft));
          setPendingAttachments((now) => (now.length ? now : draftAttachments));
          toast.error(
            res?.error
              ? `${res.error}. Your message is back in the box.`
              : "Couldn't send. Your message is back in the box."
          );
        }
      }
    );
    setInput('');
    setPendingAttachments([]);
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setUploading(true);
    try {
      const { attachments } = await messageApi.uploadFiles(Array.from(files));
      setPendingAttachments((prev) => [...prev, ...attachments]);
    } catch {
      toast.error("Couldn't upload that file. Try a smaller one.");
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const openProfile = (e: React.MouseEvent, u: User) => {
    e.stopPropagation();
    setProfile({ user: { ...u, status: (u.status || 'offline') as User['status'] }, position: profileAnchor(e) });
  };

  const visible = messages.filter((m) => !m.deleted);
  const lastMineId = [...visible].reverse().find((m) => m.authorId._id === user?._id)?._id;
  const firstUnreadId = visible.find(
    (m) => m.authorId._id !== user?._id && !(m.readBy || []).includes(user?._id || '')
  )?._id;

  const showHeaderFor = (msg: DirectMessage, i: number) => {
    if (i === 0) return true;
    const prev = visible[i - 1];
    if (prev.authorId._id !== msg.authorId._id) return true;
    if (!sameDay(prev.createdAt, msg.createdAt)) return true;
    return new Date(msg.createdAt).getTime() - new Date(prev.createdAt).getTime() > 5 * 60 * 1000;
  };

  const headerBtn =
    'w-10 h-10 md:w-8 md:h-8 flex items-center justify-center rounded-lg text-fg-3 hover:text-fg hover:bg-surface-2 transition-colors cursor-pointer';

  return (
    <div className="flex-1 flex flex-col bg-bg min-w-0 overflow-hidden">
      {/* Header */}
      <div className="h-12 px-4 flex items-center gap-2.5 bg-surface shadow-[0_1px_0_var(--line)] relative z-[1] shrink-0">
        {showMenuButton && onOpenDMSidebar && (
          <button onClick={onOpenDMSidebar} className={`${headerBtn} -ml-2`} aria-label="Back to messages">
            <ChevronLeft className="w-5 h-5" />
          </button>
        )}
        {otherUser ? (
          <button
            type="button"
            data-profile-anchor
            onClick={(e) => openProfile(e, otherUser)}
            className="flex items-center gap-2.5 min-w-0 h-9 -ml-1.5 pl-1.5 pr-2.5 rounded-lg hover:bg-surface-2 transition-colors cursor-pointer"
          >
            <span className="relative">
              <Avatar user={otherUser} size={28} />
              <StatusDot status={otherStatus} className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5" />
            </span>
            <span style={nameStyle(otherUser._id)} className="font-semibold text-[15px] truncate">
              {otherUser.displayName}
            </span>
            <span className="hidden sm:inline text-fg-3 text-[13px] shrink-0">{STATUS_LABEL[otherStatus]}</span>
          </button>
        ) : (
          <span className="text-fg font-semibold text-[15px]">Direct message</span>
        )}
        <div className="ml-auto flex items-center gap-1">
          {otherUser && (
            <button
              type="button"
              data-profile-anchor
              onClick={(e) => openProfile(e, otherUser)}
              className={headerBtn}
              aria-label="View profile"
              title="View profile"
            >
              <UserRound className="w-[18px] h-[18px]" />
            </button>
          )}
          <InboxButton />
        </div>
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto px-3 pt-3 pb-3" role="log" aria-label="Messages">
        {loading && visible.length === 0 ? (
          <MessageSkeleton />
        ) : (
          <div className={visible.length === 0 ? 'min-h-full flex flex-col justify-end' : ''}>
            {otherUser && (
              <div className="pt-10 pb-4 px-3">
                <Avatar user={otherUser} size={72} />
                <h2 className="mt-4 text-[28px] leading-tight font-bold tracking-[-0.02em] text-fg">
                  {otherUser.displayName}
                </h2>
                <p className="text-fg-3 text-[15px] mt-0.5">@{otherUser.username}</p>
                <p className="text-fg-2 text-[15px] mt-3 max-w-[60ch]">
                  This is the start of your conversation with{' '}
                  <span className="font-semibold text-fg">{otherUser.displayName}</span>.
                  {visible.length === 0 && ' Say hi.'}
                </p>
                <button
                  type="button"
                  data-profile-anchor
                  onClick={(e) => openProfile(e, otherUser)}
                  className="btn-secondary text-sm h-9 py-0 mt-4"
                >
                  View profile
                </button>
              </div>
            )}

            {visible.map((msg, i) => {
              const isMe = msg.authorId._id === user?._id;
              const showHeader = showHeaderFor(msg, i);
              const showDate = i === 0 || !sameDay(msg.createdAt, visible[i - 1].createdAt);
              const isRead = isMe && (msg.readBy || []).some((id) => id !== user?._id);
              const author = msg.authorId as unknown as User;

              return (
                <div key={msg._id}>
                  {showDate && (
                    <div
                      className="flex items-center gap-3 mt-6 mb-2 px-3"
                      role="separator"
                      aria-label={formatDate(msg.createdAt)}
                    >
                      <div className="flex-1 h-px bg-line-strong" />
                      <span className="text-fg-4 text-[11px] font-semibold uppercase tracking-[0.08em]">
                        {formatDate(msg.createdAt)}
                      </span>
                      <div className="flex-1 h-px bg-line-strong" />
                    </div>
                  )}
                  {msg._id === firstUnreadId && (
                    <div className="flex items-center gap-2 my-2 px-3" role="separator" aria-label="New messages">
                      <div className="flex-1 h-px bg-mention" />
                      <span className="text-mention text-[11px] font-bold uppercase tracking-[0.08em] shrink-0">
                        New messages
                      </span>
                    </div>
                  )}
                  <div
                    className={`group/msg relative rounded-lg px-3 transition-colors duration-100 hover:bg-surface/70 ${showHeader ? 'mt-3 pt-1 pb-0.5' : 'py-0.5'}`}
                  >
                    <div
                      role="toolbar"
                      aria-label="Message actions"
                      className={`pop absolute -top-5 right-3 items-center rounded-lg z-10 p-0.5 gap-0.5 ${reactPicker?.id === msg._id ? 'flex' : 'hidden group-hover/msg:flex group-focus-within/msg:flex'}`}
                    >
                      {quickReactions.map((emoji) => (
                        <button
                          key={emoji}
                          onClick={() => toggleReaction(msg._id, emoji)}
                          title={`React with ${emojiLabel(emoji)}`}
                          aria-label={`React with ${emojiLabel(emoji)}`}
                          className="group/q w-8 h-8 flex items-center justify-center rounded-lg hover:bg-surface-2 transition-colors cursor-pointer"
                        >
                          <AnyEmoji
                            value={emoji}
                            className="w-5 h-5 object-contain transition-transform duration-100 group-hover/q:scale-110 motion-reduce:transform-none"
                          />
                        </button>
                      ))}
                      <span aria-hidden="true" className="w-px h-5 mx-0.5 bg-line-strong" />
                      <button
                        onClick={(e) =>
                          setReactPicker({
                            id: msg._id,
                            rect: (e.currentTarget as HTMLElement).getBoundingClientRect(),
                          })
                        }
                        title="Add reaction"
                        aria-label="Add reaction"
                        className="w-8 h-8 flex items-center justify-center rounded-lg text-fg-3 hover:text-fg hover:bg-surface-2 transition-colors cursor-pointer"
                      >
                        <SmilePlus className="w-[18px] h-[18px]" />
                      </button>
                    </div>
                    <div className="flex gap-3">
                      {showHeader ? (
                        <button
                          type="button"
                          onClick={(e) => openProfile(e, author)}
                          className="mt-0.5 cursor-pointer hover:opacity-85 transition-opacity rounded-full"
                          aria-label={`${author.displayName}'s profile`}
                        >
                          <Avatar user={author} size={40} />
                        </button>
                      ) : (
                        <div className="relative w-10 flex-shrink-0" aria-hidden="true">
                          <span
                            title={formatTime(msg.createdAt)}
                            className="absolute inset-x-0 top-0 h-[23px] flex items-center justify-center whitespace-nowrap text-fg-4 text-[10px] leading-none tabular-nums opacity-0 group-hover/msg:opacity-100 transition-opacity"
                          >
                            {gutterTime(msg.createdAt)}
                          </span>
                        </div>
                      )}
                      <div className="flex-1 min-w-0">
                        {showHeader && (
                          <div className="flex items-baseline gap-2 leading-tight">
                            <button
                              type="button"
                              onClick={(e) => openProfile(e, author)}
                              style={nameStyle(author._id)}
                              className="font-semibold text-[15px] hover:underline underline-offset-2 cursor-pointer"
                            >
                              {author.displayName}
                            </button>
                            <span className="text-fg-4 text-xs tabular-nums">{formatTime(msg.createdAt)}</span>
                          </div>
                        )}
                        {msg.content && (
                          <>
                            <div className="text-fg text-[15px] leading-[1.55] break-words [overflow-wrap:anywhere]">
                              <MarkdownContent content={msg.content} />
                            </div>
                            {extractUrls(msg.content)
                              .slice(0, 3)
                              .map((url) => (
                                <LinkPreview key={url} url={url} />
                              ))}
                          </>
                        )}
                        {msg.attachments?.length > 0 && (
                          <AttachmentList attachments={msg.attachments} onClickImage={setLightboxUrl} />
                        )}
                        <ReactionChips
                          reactions={msg.reactions ?? []}
                          meId={user?._id}
                          onToggle={(emoji) => toggleReaction(msg._id, emoji)}
                          onAdd={(rect) => setReactPicker({ id: msg._id, rect })}
                        />
                        {msg._id === lastMineId && (
                          <p className="mt-0.5 flex items-center gap-1 text-[11px] text-fg-4" aria-live="polite">
                            {isRead ? (
                              <CheckCheck className="w-3.5 h-3.5 text-fg-3" />
                            ) : (
                              <Check className="w-3.5 h-3.5" />
                            )}
                            {isRead ? 'Seen' : 'Sent'}
                          </p>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>

      <div aria-live="polite" className="h-5 px-5 text-xs text-fg-3 flex items-center gap-1.5">
        {otherTyping && otherUser && (
          <>
            <span className="flex gap-0.5" aria-hidden="true">
              {[0, 1, 2].map((i) => (
                <span
                  key={i}
                  className="w-1 h-1 rounded-full bg-fg-3 animate-bounce motion-reduce:animate-none"
                  style={{ animationDelay: `${i * 120}ms` }}
                />
              ))}
            </span>
            <span>
              <span className="font-semibold text-fg-2">{otherUser.displayName}</span> is typing…
            </span>
          </>
        )}
      </div>

      {/* Pending attachments */}
      {pendingAttachments.length > 0 && (
        <div className="px-4 pt-2 flex flex-wrap gap-3">
          {pendingAttachments.map((att, i) => (
            <div key={i} className="relative group bg-surface rounded-xl overflow-hidden shadow-[var(--shadow-soft)]">
              {att.type === 'image' ? (
                <img
                  src={att.url}
                  alt={att.name}
                  onClick={() => setLightboxUrl(att.url)}
                  className="max-w-[200px] max-h-[150px] object-cover cursor-pointer hover:brightness-105 transition-all"
                />
              ) : (
                <div className="w-[180px] h-[60px] flex items-center gap-2 px-3">
                  <FileText className="w-6 h-6 text-fg-3 shrink-0" />
                  <span className="text-fg-2 text-xs truncate">{att.name}</span>
                </div>
              )}
              <button
                onClick={() => setPendingAttachments((prev) => prev.filter((_, j) => j !== i))}
                aria-label={`Remove ${att.name}`}
                className="absolute top-1.5 right-1.5 w-7 h-7 rounded-lg bg-surface/90 text-fg-2 hover:text-mention flex items-center justify-center cursor-pointer shadow-[var(--shadow-soft)]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Composer */}
      <div className="px-4 pb-4 pt-2 flex-shrink-0">
        <div className="bg-surface shadow-[var(--shadow-soft)] ring-1 ring-line focus-within:ring-line-strong transition-shadow duration-150 flex items-center gap-1 pl-2 pr-2 min-h-[52px] rounded-xl">
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            aria-label="Attach a file"
            title="Attach a file"
            className="w-9 h-9 shrink-0 flex items-center justify-center rounded-lg text-fg-3 hover:text-fg hover:bg-surface-2 transition-colors cursor-pointer disabled:opacity-50"
          >
            {uploading ? (
              <span className="w-5 h-5 border-2 border-fg-3 border-t-transparent rounded-full animate-spin" />
            ) : (
              <Paperclip className="w-5 h-5" />
            )}
          </button>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={handleFileUpload}
            accept="image/*,video/*,.pdf,.txt,.zip,.rar"
          />
          <input
            ref={inputRef}
            type="text"
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              // tell the other person, at most every 2 s
              const now = Date.now();
              if (e.target.value && now - lastTypingSent.current > 2000) {
                lastTypingSent.current = now;
                getSocket()?.emit('dmTypingStart', conversationId);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSend();
              }
            }}
            className="flex-1 min-w-0 bg-transparent text-fg placeholder-fg-4 py-3 px-1 focus:outline-none focus-visible:outline-none text-[15px]"
            placeholder={`Message @${otherUser?.displayName || '…'}`}
          />
          <EmojiAutocomplete inputRef={inputRef} value={input} onChange={setInput} />
          <CharCounter length={input.length} />
          <button
            type="button"
            onClick={(e) => setEmojiAt(emojiAt ? null : (e.currentTarget as HTMLElement).getBoundingClientRect())}
            aria-label="Add emoji"
            aria-expanded={!!emojiAt}
            title="Emoji"
            className={`w-9 h-9 shrink-0 flex items-center justify-center rounded-lg transition-colors cursor-pointer ${emojiAt ? 'text-fg bg-surface-2' : 'text-fg-3 hover:text-fg hover:bg-surface-2'}`}
          >
            <Smile className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={handleSend}
            disabled={!canSend}
            aria-label="Send message"
            title="Send (Enter)"
            className={`w-9 h-9 shrink-0 flex items-center justify-center rounded-full transition-all duration-150 ${canSend ? 'bg-fg text-bg hover:opacity-85 active:scale-95 cursor-pointer' : 'bg-surface-2 text-fg-4 cursor-default'}`}
          >
            <ArrowUp className="w-[18px] h-[18px]" strokeWidth={2.4} />
          </button>
        </div>
      </div>

      {reactPicker && (
        <EmojiPicker
          anchor={reactPicker.rect}
          label="Add a reaction"
          onSelect={(value) => toggleReaction(reactPicker.id, value)}
          onClose={() => setReactPicker(null)}
        />
      )}

      {emojiAt && (
        <EmojiPicker
          anchor={emojiAt}
          onSelect={(value) => {
            const custom = /^<a?:([a-zA-Z0-9_]{2,32}):/.exec(value);
            const text = custom ? `:${custom[1]}: ` : value;
            const el = inputRef.current;
            const cur = el?.value ?? '';
            const start = el?.selectionStart ?? cur.length;
            const end = el?.selectionEnd ?? cur.length;
            placeCaret(start + text.length);
            setInput(cur.slice(0, start) + text + cur.slice(end));
          }}
          onClose={() => {
            setEmojiAt(null);
            inputRef.current?.focus();
          }}
        />
      )}

      {profile && <UserProfilePopup user={profile.user} position={profile.position} onClose={() => setProfile(null)} />}

      {lightboxUrl && (
        <div
          className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 cursor-pointer"
          onClick={() => setLightboxUrl(null)}
        >
          <button
            aria-label="Close preview"
            className="absolute top-4 right-4 w-10 h-10 rounded-lg flex items-center justify-center text-white/80 hover:text-white hover:bg-white/10 cursor-pointer"
            onClick={() => setLightboxUrl(null)}
          >
            <X className="w-6 h-6" />
          </button>
          <img
            src={lightboxUrl}
            alt="Preview"
            className="max-w-[90vw] max-h-[90vh] object-contain rounded-lg"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  );
}

function AttachmentList({
  attachments,
  onClickImage,
}: {
  attachments: Attachment[];
  onClickImage: (url: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2 mt-1">
      {attachments.map((att, i) => {
        if (att.type === 'image') {
          return (
            <img
              key={i}
              src={att.url}
              alt={att.name}
              onClick={() => onClickImage(att.url)}
              className="max-w-[400px] max-h-[300px] object-cover rounded-xl cursor-pointer hover:brightness-105 transition-all"
            />
          );
        }
        if (att.type === 'video') {
          return <video key={i} src={att.url} controls className="max-w-[400px] max-h-[300px] rounded-xl" />;
        }
        return (
          <a
            key={i}
            href={att.url}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-2.5 bg-surface rounded-xl px-3 py-2.5 shadow-[var(--shadow-soft)] hover:bg-surface-2 transition-colors"
          >
            <FileText className="w-5 h-5 text-fg-3" />
            <span className="text-link text-sm hover:underline">{att.name}</span>
          </a>
        );
      })}
    </div>
  );
}
