import { ask, askToSend } from '../../services/socket/socketService';
import { giveBack, useDraft } from '../../hooks/useDraft';
import { cancelDelete, queueDelete } from '../../utils/pendingDeletes';
import { useRef, useEffect, useState, useCallback, useLayoutEffect } from 'react';
import { AttachmentTray, FileCard, pictureBox, useAttachmentUploads } from '../ui/AttachmentUploads';
import ImageViewer, { type ViewerState } from '../ui/ImageViewer';
import { matches } from '../../utils/keybinds';
import StillGif from '../ui/StillGif';
import { useChatPrefs } from '../../utils/chatPrefs';
import { OPEN_WELCOME_EVENT } from './WelcomeDialog';
import { formatClock, gutterClock, useAppearance } from '../../utils/appearance';
import { createPortal } from 'react-dom';
import {
  Lock,
  ArrowRight,
  Hash,
  X,
  Reply,
  Smile,
  Pin,
  Paperclip,
  Search,
  Menu,
  Users,
  Eye,
  Trash2,
  Pencil,
  ArrowUp,
  ArrowDown,
  MoreVertical,
  MoreHorizontal,
  SmilePlus,
  Copy,
  Link2,
  ChevronLeft,
  Clock,
  Flag,
  Poll as PollIcon,
  MessageSquare,
  Fingerprint,
  Volume2,
} from '../ui/icons';
import { usePermissions, rolesFor } from '../../hooks/usePermissions';
import { useServerAvatars, useServerNames } from '../../hooks/useServerNames';
import { Permissions } from '../../types';
import InboxButton from '../ui/InboxButton';
import MentionAutocomplete from '../ui/MentionAutocomplete';
import { useServerStore } from '../../stores/useServerStore';
import { useMessageStore } from '../../stores/useMessageStore';
import { useAuthStore } from '../../stores/useAuthStore';
import { messageApi } from '../../services/api/message.api';
import { getSocket } from '../../services/socket/socketService';
import { toast } from 'sonner';
import { useLocation } from 'react-router-dom';
import { speakMessage } from '../../services/speech';
import type { Attachment, Message, User, Role } from '../../types';

const EMPTY_MESSAGES: Message[] = [];
import EmojiPicker from '../emoji/EmojiPicker';
import EmojiAutocomplete from '../emoji/EmojiAutocomplete';
import { AnyEmoji, emojiLabel, findCustomEmoji, useQuickReactions } from '../emoji/Emoji';
import { encodeShortcodes } from '../emoji/emojiCore';
import { usePendingCaret } from '../../hooks/usePendingCaret';
import MarkdownContent from '../ui/MarkdownContent';
import UserProfilePopup, { profileAnchor, type ProfileAnchor } from '../ui/UserProfilePopup';
import MessageSkeleton from '../ui/MessageSkeleton';
import LinkPreview from '../ui/LinkPreview';
import { extractUrls } from '../../utils/extractUrls';

const TYPING_TIMEOUT_MS = 5000;

interface Props {
  /** A server is being opened and its channels aren't known yet. */
  openingServer?: boolean;
  onOpenDM?: (conversationId: string) => void;
  onOpenChannelSidebar?: () => void;
  onOpenMemberList?: () => void;
  showChannelMenu?: boolean;
  showMemberMenu?: boolean;
  /** Desktop: whether the member column is showing, and how to toggle it */
  membersOpen?: boolean;
  onToggleMembers?: () => void;
}

import LiveBand from './LiveBand';
import AmbientField from '../firstrun/AmbientField';
import CharCounter, { PLUS_MESSAGE_MAX, useMessageMax } from '../ui/CharCounter';
import { offerPlusFor, offerPlusForEmoji } from '../../utils/plus';
import { useUIStore } from '../../stores/useUIStore';
import { avatarStyle, nameStyle } from '../../utils/identity';
import EditHistoryPopover from '../ui/EditHistoryPopover';
import ReportDialog from '../ui/ReportDialog';
import PollCard from '../ui/PollCard';
import PollDialog from '../ui/PollDialog';
import ThreadPanel from './ThreadPanel';
import { threadApi } from '../../services/api/thread.api';
import { useThreadStore } from '../../stores/useThreadStore';
import { formatDistanceToNowStrict } from 'date-fns';
import { copyText, openContextMenu, type MenuSpec } from '../ui/CampMenu';
import { serverApi } from '../../services/api/server.api';
import { INSERT_MENTION_EVENT } from '../ui/CampMenu';

const gutterTime = gutterClock;

/** Empty states keep the pixel voice: a dithered field and a pixel heading. */
function EmptyState({
  title,
  body,
  action,
}: {
  title: string;
  body: string;
  action?: { label: string; onClick: () => void };
}) {
  return (
    <div className="flex-1 flex items-center justify-center bg-bg relative overflow-hidden">
      <AmbientField contained />
      <div className="relative text-center px-6">
        <h2 className="text-[26px] leading-tight font-bold tracking-[-0.02em] text-fg">{title}</h2>
        <p className="mt-3 text-fg-3 text-[15px] max-w-[36ch] mx-auto">{body}</p>
        {action && (
          <button type="button" onClick={action.onClick} className="btn-primary mt-6 inline-flex items-center gap-2">
            <Menu className="w-4 h-4" aria-hidden="true" />
            {action.label}
          </button>
        )}
      </div>
    </div>
  );
}

/** 75 -> "1 min 15s", 30 -> "30s", 3600 -> "1h" */
function formatWait(sec: number): string {
  if (sec < 60) return `${sec}s`;
  if (sec < 3600) {
    const m = Math.floor(sec / 60);
    const r = sec % 60;
    return r ? `${m} min ${r}s` : `${m} min`;
  }
  return `${Math.round(sec / 3600)}h`;
}

export default function ChatArea({
  openingServer,
  onOpenDM,
  onOpenChannelSidebar,
  onOpenMemberList,
  showChannelMenu,
  showMemberMenu,
  membersOpen,
  onToggleMembers,
}: Props) {
  const messageMax = useMessageMax();
  const { currentServer, currentChannel, members } = useServerStore();
  const nameOf = useServerNames();
  const pictureOf = useServerAvatars();
  const perms = usePermissions();
  const revealAllSpoilers = useChatPrefs((s) => s.revealSpoilers);
  useAppearance((s) => s.clock); // times follow the 12/24-hour setting
  const currentChannelId = currentChannel?._id ?? null;
  const messages = useMessageStore((s) =>
    currentChannelId ? (s.messageCache[currentChannelId]?.messages ?? EMPTY_MESSAGES) : EMPTY_MESSAGES
  );
  const hasMore = useMessageStore((s) =>
    currentChannelId ? (s.messageCache[currentChannelId]?.hasMore ?? true) : true
  );
  const {
    isLoading,
    prependMessages,
    setHasMore,
    updateReactions,
    togglePinLocal,
    addOptimisticMessage,
    replaceOptimisticMessage,
    removeOptimisticMessage,
  } = useMessageStore();
  const user = useAuthStore((s) => s.user);

  // Messages from people I blocked stay collapsed unless I choose to see one
  const [revealed, setRevealed] = useState<Set<string>>(() => new Set());
  const [reporting, setReporting] = useState<{ id: string; author: string } | null>(null);
  const [showPollDialog, setShowPollDialog] = useState(false);
  const openThread = useThreadStore((s) => s.open);
  // A thread belongs to its channel: leaving the channel closes it
  useEffect(() => {
    const t = useThreadStore.getState().open;
    if (t && t.parentId !== currentChannel?._id) useThreadStore.getState().closeThread();
  }, [currentChannel?._id]);

  // Slow mode: when this person may post again in a channel (ms), and a 1 s tick while waiting
  // when this person may post again: slow mode, or "too fast" (5 messages in 5 seconds)
  const [cooldown, setCooldown] = useState<{ channelId: string; until: number; tooFast?: boolean } | null>(null);
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!cooldown || cooldown.until <= Date.now()) return;
    const t = setInterval(() => {
      setTick((n) => n + 1);
      if (cooldown.until <= Date.now()) clearInterval(t);
    }, 1000);
    return () => clearInterval(t);
  }, [cooldown]);
  const cooldownLeft =
    cooldown && cooldown.channelId === currentChannel?._id
      ? Math.max(0, Math.ceil((cooldown.until - Date.now()) / 1000))
      : 0;
  // "New messages" line: placed once, when the channel opens with unread messages, before the first
  // of them that someone else wrote; it stays put while new messages arrive.
  const openedUnread = useServerStore((s) => s.openedUnread);
  const caughtUp = useMessageStore((s) => s.freshChannelId === currentChannelId);
  const [newDivider, setNewDivider] = useState<{ channelId: string; id: string | null; count: number } | null>(null);
  useEffect(() => {
    const ch = currentChannel?._id;
    if (!ch || !caughtUp || !openedUnread || openedUnread.channelId !== ch) return;
    // Placed already, unless the server's count came in after a local zero (fresh page load).
    if (newDivider?.channelId === ch && (newDivider.id || newDivider.count >= openedUnread.count)) return;
    const list = messages.filter((m) => !m.deleted && m._id);
    if (!list.length) return;
    let id: string | null = null;
    if (openedUnread.count > 0) {
      const from = Math.max(0, list.length - openedUnread.count);
      id = list.slice(from).find((m) => m.authorId?._id !== user?._id)?._id ?? null;
    }
    setNewDivider({ channelId: ch, id, count: openedUnread.count });
  }, [currentChannel?._id, caughtUp, openedUnread, messages, newDivider, user?._id]);
  const newDividerId = newDivider?.channelId === currentChannel?._id ? newDivider?.id : null;

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const [typingUsers, setTypingUsers] = useState<Record<string, number>>({});
  const typingTimeoutsRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [input, setInput] = useState('');
  const [, setIsSending] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editContent, setEditContent] = useState('');
  const [shouldAutoScroll, setShouldAutoScroll] = useState(true);
  const [replyingTo, setReplyingTo] = useState<Message | null>(null);
  const [emojiPickerMsgId, setEmojiPickerMsgId] = useState<string | null>(null);
  const [emojiPickerAnchor, setEmojiPickerAnchor] = useState<DOMRect | null>(null);
  const [showPinned, setShowPinned] = useState(false);
  const [pinnedMessages, setPinnedMessages] = useState<Message[]>([]);
  const [loadingPinned, setLoadingPinned] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [headerMore, setHeaderMore] = useState(false);
  const [moreMenu, setMoreMenu] = useState<{ id: string; rect: DOMRect } | null>(null);
  const searchButtonRef = useRef<HTMLButtonElement>(null);
  const pinButtonRef = useRef<HTMLButtonElement>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<Message[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [lastSearched, setLastSearched] = useState('');
  const [composerEmoji, setComposerEmoji] = useState<DOMRect | null>(null);
  const [pendingAttachments, setPendingAttachments] = useState<Attachment[]>([]);
  const uploads = useAttachmentUploads(currentChannel?._id ?? '');
  useDraft(currentChannel?._id, { text: input, attachments: pendingAttachments }, (d) => {
    setInput(d.text);
    setPendingAttachments(d.attachments);
  });
  useEffect(() => {
    setReplyingTo(null);
    setEditingId(null);
  }, [currentChannel?._id]);
  const [viewer, setViewer] = useState<ViewerState | null>(null);
  const [profilePopup, setProfilePopup] = useState<{ user: User; position: ProfileAnchor } | null>(null);
  const [revealedSpoilers, setRevealedSpoilers] = useState<Set<string>>(new Set());
  const [roles, setRoles] = useState<Role[]>([]);
  const messageInputRef = useRef<HTMLInputElement>(null);
  const quickReactions = useQuickReactions(3, currentChannel?.serverId);
  const quickMenuReactions = useQuickReactions(4, currentChannel?.serverId);

  /** Insert at the caret; server emoji go in as :name: and become tokens on send. */
  const placeCaret = usePendingCaret(messageInputRef, input);
  const insertEmoji = useCallback(
    (value: string) => {
      const custom = /^<a?:([a-zA-Z0-9_]{2,32}):/.exec(value);
      const text = custom ? `:${custom[1]}: ` : value;
      const el = messageInputRef.current;
      const cur = el?.value ?? '';
      const start = el?.selectionStart ?? cur.length;
      const end = el?.selectionEnd ?? cur.length;
      placeCaret(start + text.length);
      setInput(cur.slice(0, start) + text + cur.slice(end));
    },
    [placeCaret]
  );

  // "Mention" from a member's menu drops @username into the composer
  useEffect(() => {
    const onMention = (e: Event) => {
      const username = (e as CustomEvent<string>).detail;
      if (!username) return;
      insertEmoji(`@${username} `);
      messageInputRef.current?.focus();
    };
    window.addEventListener(INSERT_MENTION_EVENT, onMention);
    return () => window.removeEventListener(INSERT_MENTION_EVENT, onMention);
  }, [insertEmoji]);

  useEffect(() => {
    if (shouldAutoScroll) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, shouldAutoScroll]);

  // Link previews and images grow after the first scroll; while the reader is at the bottom,
  // keep them pinned there instead of leaving the newest message under the fold.
  const autoScrollRef = useRef(shouldAutoScroll);
  autoScrollRef.current = shouldAutoScroll;
  // While jumping to a message, the scroll events it causes (starting near the bottom) must not
  // turn auto-scroll back on and drag the view down again.
  const jumpingRef = useRef(false);
  useEffect(() => {
    const c = messagesContainerRef.current;
    if (!c) return;
    const pin = () => {
      if (autoScrollRef.current) c.scrollTop = c.scrollHeight;
    };
    const mo = new MutationObserver(pin);
    mo.observe(c, { childList: true, subtree: true });
    c.addEventListener('load', pin, true);
    // The list also shrinks when the composer grows (reply strip, attachments, typing row);
    // stay at the bottom then too, so the newest message is never tucked under it.
    const ro = new ResizeObserver(pin);
    ro.observe(c);
    return () => {
      mo.disconnect();
      ro.disconnect();
      c.removeEventListener('load', pin, true);
    };
  }, [currentChannel?._id]);

  // Starting a reply keeps the message being answered in view, even when scrolled up.
  useEffect(() => {
    if (!replyingTo) return;
    requestAnimationFrame(() => {
      messagesContainerRef.current
        ?.querySelector<HTMLElement>(`[data-msg-id="${replyingTo._id}"]`)
        ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
  }, [replyingTo]);

  // Count what arrives while the reader is scrolled up, for the "Jump to present" bar.
  const [newBelow, setNewBelow] = useState(0);
  const seenCount = useRef(messages.length);
  useEffect(() => {
    const grew = messages.length - seenCount.current;
    seenCount.current = messages.length;
    if (shouldAutoScroll) setNewBelow(0);
    else if (grew > 0 && grew < 20) setNewBelow((n) => n + grew);
  }, [messages.length, shouldAutoScroll]);
  useEffect(() => setNewBelow(0), [currentChannel?._id]);
  const jumpToPresent = () => {
    setShouldAutoScroll(true);
    setNewBelow(0);
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  const loadingOlder = useRef(false); // one page at a time, however much you scroll meanwhile
  const handleScroll = useCallback(() => {
    const container = messagesContainerRef.current;
    if (!container) return;
    const isNearBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 100;
    if (!jumpingRef.current) setShouldAutoScroll(isNearBottom);

    if (container.scrollTop < 50 && hasMore && !isLoading && !loadingOlder.current && currentChannel) {
      const oldestMessage = messages[0];
      if (oldestMessage && !oldestMessage._id.startsWith('temp-')) {
        const prevHeight = container.scrollHeight;
        loadingOlder.current = true;
        messageApi
          .getMessages(currentChannel._id, oldestMessage._id)
          .then(({ messages: older }) => {
            if (older.length === 0) {
              setHasMore(currentChannel._id, false);
            } else {
              prependMessages(currentChannel._id, older);
              requestAnimationFrame(() => {
                container.scrollTop = container.scrollHeight - prevHeight;
              });
            }
          })
          .catch(() => toast.error("Couldn't load older messages. Scroll up again to retry.", { id: 'load-older' }))
          // after the list has moved back down; still at the top, it would load the next page too
          .finally(() => requestAnimationFrame(() => (loadingOlder.current = false)));
      }
    }
  }, [hasMore, isLoading, currentChannel, messages, prependMessages, setHasMore]);

  // Keyboard shortcuts: Ctrl+K search, Escape close modals
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (profilePopup) setProfilePopup(null);
        else if (emojiPickerMsgId) {
          setEmojiPickerMsgId(null);
          setEmojiPickerAnchor(null);
        } else if (editingId) setEditingId(null);
        else if (showPinned || showSearch) {
          setShowPinned(false);
          setShowSearch(false);
          requestAnimationFrame(() => searchButtonRef.current?.focus());
        }
        return;
      }
      if (matches(e, 'search')) {
        e.preventDefault();
        if (currentChannel) {
          setShowSearch((s) => !s);
          if (!showSearch) setShowPinned(false);
        }
      }
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [profilePopup, emojiPickerMsgId, editingId, showPinned, showSearch, currentChannel]);

  useEffect(() => {
    if (!currentServer) {
      setRoles([]);
      return;
    }
    // shared, cached per server and cleared when roles change
    rolesFor(currentServer._id)
      .then((r) => setRoles(r))
      .catch(() => setRoles([]));
  }, [currentServer?._id]);

  // Typing indicator
  useEffect(() => {
    setTypingUsers({});
    if (!currentChannel) return;
    const socket = getSocket();
    if (!socket) return;

    const handler = (data: { channelId: string; userId: string }) => {
      if (data.channelId !== currentChannel._id || data.userId === user?._id) return;
      const uid = data.userId;
      setTypingUsers((prev) => {
        const next = { ...prev, [uid]: Date.now() };
        if (typingTimeoutsRef.current[uid]) clearTimeout(typingTimeoutsRef.current[uid]);
        typingTimeoutsRef.current[uid] = setTimeout(() => {
          setTypingUsers((p) => {
            const n = { ...p };
            delete n[uid];
            return n;
          });
          delete typingTimeoutsRef.current[uid];
        }, TYPING_TIMEOUT_MS);
        return next;
      });
    };

    // their message landed: they're done typing
    const stopOnMessage = (m: Message) => {
      const uid = m.authorId?._id;
      if (m.channelId !== currentChannel._id || !uid || !typingTimeoutsRef.current[uid]) return;
      clearTimeout(typingTimeoutsRef.current[uid]);
      delete typingTimeoutsRef.current[uid];
      setTypingUsers(({ [uid]: _done, ...rest }) => rest);
    };

    socket.on('typingStart', handler);
    socket.on('messageReceived', stopOnMessage);
    return () => {
      socket.off('typingStart', handler);
      socket.off('messageReceived', stopOnMessage);
      Object.values(typingTimeoutsRef.current).forEach(clearTimeout);
      typingTimeoutsRef.current = {};
    };
  }, [currentChannel, user?._id]);

  // === Send ===

  // Sends go out one after another in the order typed: Enter always works (the box clears at
  // once), and a quick run of messages never arrives shuffled or glued together.
  const sendChain = useRef<Promise<void>>(Promise.resolve());
  const handleSend = async () => {
    if ((!input.trim() && pendingAttachments.length === 0) || !currentChannel || !user) return;
    if (cooldownLeft > 0) return;
    if (input.length > messageMax) {
      // over the free limit but within Plus: offer Plus; past every limit: just say so
      if (messageMax < PLUS_MESSAGE_MAX && input.length <= PLUS_MESSAGE_MAX) {
        useUIStore.getState().setPlusOffer({ reason: 'length', length: input.length });
      } else {
        toast.error(`Messages can be up to ${messageMax.toLocaleString()} characters. Shorten this one to send it.`);
      }
      return;
    }
    // what was typed (with :name:), put back as is if the send fails
    const typed = input;
    const content = encodeShortcodes(input.trim() || '', (n) => findCustomEmoji(n, currentChannel.serverId));
    const replyToMsg = replyingTo;
    const attachmentsToSend = pendingAttachments.length > 0 ? [...pendingAttachments] : undefined;
    setInput('');
    setReplyingTo(null);
    setPendingAttachments([]);
    setIsSending(true);

    const optimisticMsg: Message = {
      _id: '',
      content,
      authorId: user,
      channelId: currentChannel._id,
      serverId: currentChannel.serverId,
      type: replyToMsg ? 'reply' : 'default',
      replyTo: replyToMsg ? { _id: replyToMsg._id, content: replyToMsg.content, authorId: replyToMsg.authorId } : null,
      attachments: (attachmentsToSend || []).map((a) => ({
        ...a,
        type: a.type as 'image' | 'video' | 'file',
        spoiler: a.spoiler || false,
      })),
      reactions: [],
      pinned: false,
      editedAt: null,
      deleted: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const tempId = addOptimisticMessage(optimisticMsg);

    const socket = getSocket();
    if (socket) {
      sendChain.current = sendChain.current.then(
        () =>
          new Promise<void>((done) => {
            askToSend(
              'sendMessage',
              {
                channelId: currentChannel._id,
                content,
                replyTo: replyToMsg?._id,
                attachments: attachmentsToSend?.map((a) => ({
                  url: a.url,
                  type: a.type,
                  name: a.name,
                  size: a.size,
                  spoiler: a.spoiler || false,
                  thumb: a.thumb,
                  width: a.width,
                  height: a.height,
                })),
              },
              (res: {
                success: boolean;
                message?: Message;
                error?: string;
                plus?: string;
                retryAfter?: number;
                tooFast?: boolean;
              }) => {
                if (!res.success) {
                  removeOptimisticMessage(tempId);
                  giveBack(currentChannel._id, { text: typed, attachments: attachmentsToSend ?? [] });
                  if (useServerStore.getState().currentChannel?._id === currentChannel._id) setReplyingTo(replyToMsg);
                  if (res.retryAfter) {
                    setCooldown({
                      channelId: currentChannel._id,
                      until: Date.now() + res.retryAfter * 1000,
                      tooFast: res.tooFast,
                    });
                    if (res.tooFast) {
                      // one gentle reminder, not a stack of errors
                      toast.warning('Easy there!', {
                        id: 'too-fast',
                        description: `You're sending messages quickly. Your message is back in the box, send it again in ${res.retryAfter}s.`,
                      });
                    }
                  } else if (!offerPlusFor(res) && res.error) {
                    toast.error(`${res.error.replace(/\.$/, '')}. Your message is back in the box.`);
                  }
                } else if (res.message) {
                  replaceOptimisticMessage(tempId, res.message);
                  if (slowSeconds > 0 && !slowExempt) {
                    setCooldown({ channelId: currentChannel._id, until: Date.now() + slowSeconds * 1000 });
                  }
                }
                setIsSending(false);
                done();
              }
            );
          })
      );
    } else {
      removeOptimisticMessage(tempId);
      setInput(typed);
      setReplyingTo(replyToMsg);
      setPendingAttachments(attachmentsToSend || []);
      setIsSending(false);
    }
  };

  const lastTypingEmitRef = useRef<number>(0);
  const handleInputChange = (value: string) => {
    setInput(value);
    if (currentChannel) {
      const now = Date.now();
      if (now - lastTypingEmitRef.current > 2000) {
        lastTypingEmitRef.current = now;
        getSocket()?.emit('typingStart', currentChannel._id);
      }
    }
  };

  // === Edit ===

  const handleEdit = (message: Message) => {
    setEditingId(message._id);
    setEditContent(message.content);
  };

  const handleSaveEdit = () => {
    if (!editingId || !editContent.trim()) return;
    const id = editingId;
    const typed = editContent;
    const socket = getSocket();
    if (!socket) {
      toast.error("You're offline. Your edit wasn't saved.");
      return;
    }
    socket.emit(
      'editMessage',
      {
        messageId: id,
        content: encodeShortcodes(typed.trim(), (n) => findCustomEmoji(n, currentChannel?.serverId)),
      },
      (res?: { success: boolean; error?: string; plus?: string }) => {
        if (res?.success !== false) return;
        // refused (too long, another server's emoji without Plus...): reopen it with the words kept
        setEditingId(id);
        setEditContent(typed);
        if (offerPlusFor(res)) return;
        toast.error(
          res.error ? `${res.error.replace(/\.$/, '')}. Your edit wasn't saved.` : "Couldn't save that edit."
        );
      }
    );
    setEditingId(null);
    setEditContent('');
  };

  // === Delete ===

  // Deleting waits 5 seconds behind an Undo toast before it reaches the server.
  const [pendingDeletes, setPendingDeletes] = useState<Set<string>>(new Set());
  // A reply in progress to a message that just got deleted is cancelled.
  useEffect(() => {
    if (
      replyingTo &&
      (pendingDeletes.has(replyingTo._id) || !messages.some((m) => m._id === replyingTo._id && !m.deleted))
    ) {
      setReplyingTo(null);
    }
  }, [messages, pendingDeletes, replyingTo]);
  const handleDelete = (messageId: string) => {
    setPendingDeletes((prev) => new Set(prev).add(messageId));
    const restore = () =>
      setPendingDeletes((prev) => {
        const next = new Set(prev);
        next.delete(messageId);
        return next;
      });
    queueDelete(
      messageId,
      () =>
        ask('deleteMessage', messageId, (res: { success: boolean; error?: string }) => {
          restore();
          if (!res.success) toast.error(`${res.error ?? "Couldn't delete it"}. The message is still there.`);
        }),
      5000
    );
    toast('Message deleted', {
      duration: 5000,
      action: {
        label: 'Undo',
        onClick: () => {
          cancelDelete(messageId);
          restore();
        },
      },
    });
  };

  // === Reply ===

  const handleReply = (message: Message) => {
    setReplyingTo(message);
  };

  // === Reactions ===

  const handleReaction = (messageId: string, emoji: string) => {
    const myId = user?._id || '';
    const msg = messages.find((m) => m._id === messageId);
    const mine = msg?.reactions?.some((r) => r.emoji === emoji && r.users.some((u) => String(u) === myId));
    // another server's emoji without Plus: offer Plus instead of reacting (taking yours back is fine)
    if (!mine && offerPlusForEmoji(emoji, currentChannel?.serverId)) return;
    if (msg) {
      const nextReactions = (msg.reactions || []).map((r) => ({ ...r, users: [...r.users] }));
      const existing = nextReactions.find((r) => r.emoji === emoji);
      const hasMe = existing?.users.some((u) => String(u) === myId);
      if (existing) {
        if (hasMe) {
          existing.users = existing.users.filter((u) => String(u) !== myId);
          if (existing.users.length === 0) {
            nextReactions.splice(nextReactions.indexOf(existing), 1);
          }
        } else {
          existing.users.push(myId);
        }
      } else {
        nextReactions.push({ emoji, users: [myId] });
      }
      updateReactions(messageId, nextReactions);
    }
    getSocket()?.emit(
      'toggleReaction',
      { messageId, emoji },
      (res?: { success: boolean; error?: string; plus?: string }) => {
        if (res?.success !== false) return;
        if (msg) updateReactions(messageId, msg.reactions || []);
        if (!offerPlusFor(res)) toast.error(res.error || "Couldn't add that reaction.");
      }
    );
  };

  // reactionUpdated is handled in AppLayout for reliable delivery

  // === Pin ===

  const handleTogglePin = async (messageId: string) => {
    try {
      await messageApi.togglePin(messageId);
      togglePinLocal(messageId);
    } catch {
      toast.error("Couldn't change the pin. Try again.");
    }
  };

  const loadPinnedMessages = async () => {
    if (!currentChannel) return;
    setLoadingPinned(true);
    try {
      const { messages: pinned } = await messageApi.getPinnedMessages(currentChannel._id);
      setPinnedMessages(pinned);
    } catch {
      toast.error("Couldn't load pinned messages. Try again.");
    } finally {
      setLoadingPinned(false);
    }
  };

  const togglePinnedPanel = () => {
    if (!showPinned) loadPinnedMessages();
    setShowPinned(!showPinned);
    setShowSearch(false);
  };

  // === Jump to a message (search results, pinned) ===
  const [flashId, setFlashId] = useState<string | null>(null);
  const jumpToMessage = async (id: string) => {
    if (!currentChannel) return;
    const channelId = currentChannel._id;
    const find = () => messagesContainerRef.current?.querySelector<HTMLElement>(`[data-msg-id="${id}"]`);
    jumpingRef.current = true;
    autoScrollRef.current = false; // older pages coming in shouldn't be pinned to the bottom
    setShouldAutoScroll(false);
    const done = () => setTimeout(() => (jumpingRef.current = false), 900);
    // Load older pages until the message is in the list (or history runs out).
    for (let page = 0; page < 20 && !find(); page++) {
      const cache = useMessageStore.getState().messageCache[channelId];
      const oldest = cache?.messages?.[0];
      if (!oldest || cache?.hasMore === false) break;
      try {
        const { messages: older } = await messageApi.getMessages(channelId, oldest._id);
        if (older.length === 0) {
          setHasMore(channelId, false);
          break;
        }
        prependMessages(channelId, older);
        await new Promise((r) => requestAnimationFrame(() => r(null)));
      } catch {
        toast.error("Couldn't load that part of the history. Try again.");
        done();
        return;
      }
    }
    const el = find();
    if (!el) {
      toast.error("That message isn't in this channel's history anymore.");
      done();
      return;
    }
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    done();
    setFlashId(id);
    setTimeout(() => setFlashId((cur) => (cur === id ? null : cur)), 2200);
  };

  // A message link (?m=<id>) opens here: once this channel's messages are in, jump to it,
  // then drop the parameter so a reload doesn't jump again.
  const linkedMessage = useRef<string | null>(new URLSearchParams(window.location.search).get('m'));
  const { search } = useLocation();
  useEffect(() => {
    const m = new URLSearchParams(search).get('m');
    if (m) linkedMessage.current = m; // also for links opened while Camp is already showing
  }, [search]);
  useEffect(() => {
    const id = linkedMessage.current;
    if (!id || !currentChannel || !messages.length) return;
    // a link to another channel (or a thread) is for whoever opens next, not this one
    if (!window.location.pathname.endsWith(`/${currentChannel._id}`)) return;
    linkedMessage.current = null;
    // the message is a thread reply: the thread panel jumps to it instead
    if (useThreadStore.getState().open?.focusId === id) return;
    window.history.replaceState(window.history.state, '', window.location.pathname);
    jumpToMessage(id).catch(() => toast.error("Couldn't find that message. It may have been deleted."));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentChannel?._id, messages.length, search]);

  // When you leave a channel you marked unread, the sidebar shows its count (the server already
  // holds the read mark; opening the channel again reads it as usual)
  const markedUnread = useRef<{ channelId: string; count: number } | null>(null);
  useEffect(() => {
    const id = currentChannel?._id;
    return () => {
      const m = markedUnread.current;
      if (!m || m.channelId !== id) return;
      markedUnread.current = null;
      useServerStore.setState((st) => ({ unreadCounts: { ...st.unreadCounts, [m.channelId]: m.count } }));
    };
  }, [currentChannel?._id]);

  // Mark unread from a message: the server's read mark moves to just before it, and the
  // "New messages" line moves here so you can find your place again
  const markUnreadFrom = async (msg: Message) => {
    if (!currentChannel) return;
    try {
      const n = await serverApi.markChannelRead(currentChannel._id, msg._id);
      const after = messages.filter((m) => !m.deleted && new Date(m.createdAt) >= new Date(msg.createdAt)).length;
      setNewDivider({ channelId: currentChannel._id, id: msg._id, count: Math.max(n, after) });
      markedUnread.current = { channelId: currentChannel._id, count: Math.max(n, after) };
      useServerStore.setState({ keepUnread: currentChannel._id });
      toast.success('Marked unread from here');
    } catch {
      toast.error("Couldn't mark it unread. Try again.");
    }
  };
  // in the message's language, with the best voice on this device (Settings › Accessibility)
  const readAloud = (msg: Message) => void speakMessage(nameOf(msg.authorId), msg.content);

  // Threads: open one in the side panel (closing search / pins), or start one on a message
  const showThread = (id: string) => {
    if (!currentChannel) return;
    setShowSearch(false);
    setShowPinned(false);
    useThreadStore.getState().openThread(id, currentChannel._id);
  };
  const startThread = async (msg: Message) => {
    if (msg.thread) return showThread(msg.thread._id);
    if (!currentChannel) return;
    try {
      const { thread } = await threadApi.create(currentChannel._id, msg._id);
      showThread(thread._id);
    } catch (err) {
      const data = (err as { response?: { data?: { error?: string; thread?: { _id: string } } } })?.response?.data;
      if (data?.thread) showThread(data.thread._id);
      else toast.error(data?.error || "Couldn't start a thread. Try again.");
    }
  };

  const [editHistory, setEditHistory] = useState<{ id: string; anchor: DOMRect } | null>(null);
  const closeEditHistory = useCallback(() => setEditHistory(null), []);

  // === Search ===

  const handleSearch = async () => {
    if (!searchQuery.trim() || !currentServer) return;
    setIsSearching(true);
    try {
      const { messages: results } = await messageApi.searchMessages(
        currentServer._id,
        searchQuery.trim(),
        currentChannel?._id
      );
      setSearchResults(results);
      setSearchHasMore(results.length >= 25);
      setLastSearched(searchQuery.trim());
    } catch {
      toast.error("Search didn't go through. Try again.");
    } finally {
      setIsSearching(false);
    }
  };

  const [searchHasMore, setSearchHasMore] = useState(false);
  const [searchingMore, setSearchingMore] = useState(false);
  const searchMore = async () => {
    const last = searchResults[searchResults.length - 1];
    if (!last || !currentServer || !lastSearched) return;
    setSearchingMore(true);
    try {
      const { messages: more } = await messageApi.searchMessages(
        currentServer._id,
        lastSearched,
        currentChannel?._id,
        last._id
      );
      setSearchResults((prev) => [...prev, ...more]);
      setSearchHasMore(more.length >= 25);
    } catch {
      toast.error("Couldn't load more results. Try again.");
    } finally {
      setSearchingMore(false);
    }
  };

  const toggleSearchPanel = () => {
    setShowSearch(!showSearch);
    setShowPinned(false);
    setSearchResults([]);
    setSearchQuery('');
  };

  // === Upload ===

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    if (!canAttachHere) {
      e.target.value = '';
      toast.error("You can't attach files in this channel.");
      return;
    }
    e.target.value = '';
    uploads.add(files);
  };

  const removePendingAttachment = (index: number) => {
    setPendingAttachments((prev) => prev.filter((_, i) => i !== index));
  };

  const togglePendingSpoiler = (index: number) => {
    setPendingAttachments((prev) => prev.map((a, i) => (i === index ? { ...a, spoiler: !a.spoiler } : a)));
  };

  // === Helpers ===

  const formatTime = (dateStr: string) => formatClock(dateStr);

  const formatDate = (dateStr: string) =>
    new Date(dateStr).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' });

  const isDifferentDay = (curr: string, prev: string) =>
    new Date(curr).toDateString() !== new Date(prev).toDateString();

  // What this person may do in the open channel (role bits with the channel's overrides applied).
  const chCan = perms.inChannel(currentChannel);
  const canManageMessages = chCan(Permissions.MANAGE_MESSAGES);
  const canSendHere = chCan(Permissions.SEND_MESSAGES);
  const canAttachHere = chCan(Permissions.ATTACH_FILES);
  const slowSeconds = currentChannel?.slowModeSeconds ?? 0;
  const slowExempt = canManageMessages || chCan(Permissions.MANAGE_CHANNELS);
  const canReactHere = chCan(Permissions.ADD_REACTIONS);
  // Tint a row when it mentions me by the server's record or by the text itself (the same
  // @handle the chip shows), so two identical messages never disagree.
  const mentionsMe = (m: Message) => {
    if (!user || m.authorId._id === user._id) return false;
    const byRecord = ((m.mentions ?? []) as unknown[]).some(
      (id) => (typeof id === 'string' ? id : (id as { _id?: string })?._id) === user._id
    );
    if (byRecord) return true;
    const handle = user.username.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|\\s)@(${handle}|everyone|here)(?![a-zA-Z0-9_]|\\.[a-zA-Z0-9_])`, 'i').test(m.content || '');
  };

  // === Empty states ===

  // still loading: say nothing yet, "no channels" may not be true
  if (openingServer && !currentChannel) {
    return (
      <div className="flex-1 min-w-0 bg-bg pt-12" aria-busy="true">
        <MessageSkeleton />
      </div>
    );
  }

  if (!currentServer) {
    return (
      <EmptyState
        title="Welcome to Camp"
        body="Pick a server on the left, or create one with the + button."
        action={
          showChannelMenu && onOpenChannelSidebar
            ? { label: 'Open channels', onClick: onOpenChannelSidebar }
            : undefined
        }
      />
    );
  }

  if (!currentChannel) {
    // the server has no text channels; the band stays
    return (
      <div className="flex-1 flex flex-col min-w-0">
        <LiveBand />
        <EmptyState
          title="No text channels yet"
          body="This server has no text channels. Create one from the server menu, or pick a voice room."
          action={
            showChannelMenu && onOpenChannelSidebar
              ? { label: 'Open channels', onClick: onOpenChannelSidebar }
              : undefined
          }
        />
      </div>
    );
  }

  // === Render message ===

  /** Right-click on a message: Camp menu (quick reactions, then actions, destructive last). */
  const messageMenu = (msg: Message, e: React.MouseEvent): MenuSpec => {
    const own = msg.authorId._id === user?._id;
    const at = new DOMRect(e.clientX, e.clientY, 0, 0);
    const link = `${window.location.origin}/channels/${currentServer?._id}/${msg.channelId}?m=${msg._id}`;
    return {
      target: {
        title: nameOf(msg.authorId),
        subtitle: `${new Date(msg.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}, ${formatTime(msg.createdAt)}${msg.editedAt ? ' · edited' : ''}`,
        visual: (
          <span
            style={avatarStyle(msg.authorId._id)}
            className="w-8 h-8 rounded-full overflow-hidden flex items-center justify-center text-xs font-semibold"
          >
            {msg.authorId.avatar ? (
              <img src={msg.authorId.avatar} alt="" className="w-full h-full object-cover" />
            ) : (
              nameOf(msg.authorId).charAt(0).toUpperCase()
            )}
          </span>
        ),
      },
      quick: canReactHere
        ? [
            ...quickMenuReactions.map((emoji) => ({
              label: `React with ${emojiLabel(emoji)}`,
              content: <AnyEmoji value={emoji} className="w-5 h-5 object-contain" />,
              onSelect: () => handleReaction(msg._id, emoji),
            })),
            {
              label: 'More reactions',
              icon: SmilePlus,
              onSelect: () => {
                setEmojiPickerMsgId(msg._id);
                setEmojiPickerAnchor(at);
              },
            },
          ]
        : undefined,
      items: [
        canSendHere && { label: 'Reply', icon: Reply, hint: 'R', onSelect: () => handleReply(msg) },
        msg.thread
          ? { label: 'Open thread', icon: MessageSquare, onSelect: () => startThread(msg) }
          : canSendHere && { label: 'Create thread', icon: MessageSquare, onSelect: () => startThread(msg) },
        own &&
          !msg.poll &&
          !msg.webhook && { label: 'Edit message', icon: Pencil, hint: 'E', onSelect: () => handleEdit(msg) },
        'separator',
        msg.content && { label: 'Copy text', icon: Copy, onSelect: () => copyText(msg.content, 'Message text') },
        { label: 'Copy message link', icon: Link2, onSelect: () => copyText(link, 'Message link') },
        canManageMessages && {
          label: msg.pinned ? 'Unpin message' : 'Pin message',
          icon: Pin,
          onSelect: () => handleTogglePin(msg._id),
        },
        { label: 'Mark unread', icon: Eye, onSelect: () => markUnreadFrom(msg) },
        msg.content &&
          typeof window !== 'undefined' &&
          'speechSynthesis' in window && { label: 'Read aloud', icon: Volume2, onSelect: () => readAloud(msg) },
        'separator',
        !own && {
          label: 'Report message',
          icon: Flag,
          danger: true,
          onSelect: () => setReporting({ id: msg._id, author: nameOf(msg.authorId) }),
        },
        (own || canManageMessages) && {
          label: 'Delete message',
          icon: Trash2,
          danger: true,
          hint: 'Del',
          onSelect: () => handleDelete(msg._id),
        },
        { label: 'Copy message ID', icon: Fingerprint, dev: true, onSelect: () => copyText(msg._id, 'Message ID') },
        {
          label: 'Copy author ID',
          icon: Fingerprint,
          dev: true,
          onSelect: () => copyText(msg.authorId._id, 'Author ID'),
        },
      ],
    };
  };

  const renderMessage = (msg: Message, idx: number, list: Message[]) => {
    const showHeader =
      idx === 0 ||
      (() => {
        const prev = list[idx - 1];
        if (prev.deleted) return true;
        // a webhook post never groups under its maker's messages (or another webhook's)
        const sameAuthor = prev.authorId._id === msg.authorId._id && prev.webhook?.name === msg.webhook?.name;
        const timeDiff = new Date(msg.createdAt).getTime() - new Date(prev.createdAt).getTime();
        return !sameAuthor || timeDiff > 5 * 60 * 1000;
      })();

    if (pendingDeletes.has(msg._id) || msg.deleted) return null;

    if (user?.blockedUsers?.includes(msg.authorId._id) && !revealed.has(msg._id)) {
      // Consecutive blocked messages collapse into the first line
      const prev = list[idx - 1];
      if (prev && !prev.deleted && prev.authorId._id === msg.authorId._id && !revealed.has(prev._id)) return null;
      return (
        <div className="ml-[52px] my-1 flex items-center gap-2 text-[13px] text-fg-4">
          <span>Message from someone you blocked</span>
          <button
            type="button"
            onClick={() =>
              setRevealed((s) => {
                const next = new Set(s);
                for (let i = idx; i < list.length && list[i].authorId._id === msg.authorId._id; i++)
                  next.add(list[i]._id);
                return next;
              })
            }
            className="text-fg-3 font-medium hover:text-fg hover:underline underline-offset-2 cursor-pointer"
          >
            Show
          </button>
        </div>
      );
    }

    // A system line ("… joined the server"): one quiet row, no avatar or actions
    if (msg.type === 'system') {
      return (
        <div
          key={msg._id}
          data-msg-id={msg._id}
          className="msg-row mt-2 px-3 py-1 flex items-center gap-3 text-[13px] text-fg-3"
        >
          <span className="w-10 shrink-0 flex justify-center text-online" aria-hidden="true">
            <ArrowRight className="w-4 h-4" />
          </span>
          <span className="min-w-0">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                const author = msg.authorId as User;
                setProfilePopup({
                  user: { ...author, status: (author.status || 'offline') as User['status'] },
                  position: profileAnchor(e),
                });
              }}
              style={nameStyle(msg.authorId._id)}
              className="font-semibold hover:underline cursor-pointer"
            >
              {nameOf(msg.authorId)}
            </button>{' '}
            joined the server. Say hi!
            <span className="ml-2 text-xs text-fg-4 tabular-nums">{formatTime(msg.createdAt)}</span>
          </span>
        </div>
      );
    }

    // Consecutive mentions in one group read as one tinted block: the corners between them
    // stay square, so two tinted rows never show as two separate boxes with a seam.
    const isContinuation = (i: number) => {
      if (i <= 0 || i >= list.length) return false;
      const a = list[i - 1];
      const b = list[i];
      if (a.deleted || b.deleted || pendingDeletes.has(a._id) || pendingDeletes.has(b._id)) return false;
      if (new Date(a.createdAt).toDateString() !== new Date(b.createdAt).toDateString()) return false;
      return (
        a.authorId._id === b.authorId._id &&
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime() <= 5 * 60 * 1000
      );
    };
    const tinted = mentionsMe(msg);
    const joinsAbove = tinted && isContinuation(idx) && mentionsMe(list[idx - 1]);
    const joinsBelow = tinted && isContinuation(idx + 1) && mentionsMe(list[idx + 1]);

    return (
      <div
        key={msg._id}
        data-msg-id={msg._id}
        onContextMenu={(e) => !msg._id.startsWith('temp-') && openContextMenu(e, messageMenu(msg, e))}
        className={`group/msg relative px-3 transition-colors duration-300 ${flashId === msg._id ? 'ring-2 ring-[var(--color-unread)] bg-[color-mix(in_oklab,var(--color-unread)_14%,transparent)]' : ''} msg-row ${showHeader ? 'msg-head mt-3 pt-1 pb-0.5' : 'py-0.5'} ${
          tinted
            ? `bg-[var(--mention-tint)] hover:bg-[var(--mention-tint)] ${joinsAbove ? '' : 'rounded-t-lg'} ${joinsBelow ? '' : 'rounded-b-lg'}`
            : 'rounded-lg hover:bg-surface/70'
        }`}
      >
        {/* Reply reference */}
        {msg.type === 'reply' && msg.replyTo && (
          <div className="flex items-center gap-1.5 text-[13px] text-fg-3 ml-[52px] mb-1">
            <Reply aria-hidden="true" className="w-3.5 h-3.5 -scale-x-100 text-fg-4" />
            {msg.replyTo.deleted ? (
              <span className="italic text-fg-4">Original message was deleted</span>
            ) : (
              <button
                type="button"
                onClick={() => jumpToMessage(msg.replyTo!._id)}
                title="Go to the original message"
                className="truncate max-w-xs text-left hover:text-fg-2 cursor-pointer"
              >
                Replying to{' '}
                <span className="font-semibold text-fg-2">
                  {typeof msg.replyTo.authorId === 'object' ? nameOf(msg.replyTo.authorId) : 'someone'}
                </span>
              </button>
            )}
          </div>
        )}

        <div className="flex gap-3">
          {showHeader && msg.webhook ? (
            <span
              aria-hidden="true"
              style={avatarStyle(msg.webhook.id)}
              className="w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0 mt-0.5 overflow-hidden"
            >
              {msg.webhook.avatar ? (
                <img src={msg.webhook.avatar} alt="" className="w-full h-full object-cover" />
              ) : (
                <span className="text-[15px] font-semibold">{msg.webhook.name.charAt(0).toUpperCase()}</span>
              )}
            </span>
          ) : showHeader ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                const author = msg.authorId as User;
                setProfilePopup({
                  user: { ...author, status: (author.status || 'offline') as User['status'] },
                  position: profileAnchor(e),
                });
              }}
              aria-label={`${msg.authorId.displayName}'s profile`}
              style={avatarStyle(msg.authorId._id)}
              className="w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0 mt-0.5 cursor-pointer hover:opacity-85 transition-opacity overflow-hidden focus:outline-none focus-visible:ring-2 focus-visible:ring-link"
            >
              {pictureOf(msg.authorId._id, (msg.authorId as User).avatar) ? (
                <img
                  src={pictureOf(msg.authorId._id, (msg.authorId as User).avatar)}
                  alt=""
                  className="w-full h-full object-cover"
                />
              ) : (
                <span className="text-[15px] font-semibold">{msg.authorId.displayName?.charAt(0).toUpperCase()}</span>
              )}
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
                {msg.webhook ? (
                  <span className="inline-flex items-baseline gap-1.5">
                    <span style={nameStyle(msg.webhook.id)} className="font-semibold text-[15px]">
                      {msg.webhook.name}
                    </span>
                    <span
                      title="Posted by a webhook"
                      className="self-center px-1 py-px rounded-[4px] bg-surface-2 text-fg-3 text-[10px] font-bold tracking-[0.06em]"
                    >
                      APP
                    </span>
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      const author = msg.authorId as User;
                      setProfilePopup({
                        user: { ...author, status: (author.status || 'offline') as User['status'] },
                        position: profileAnchor(e),
                      });
                    }}
                    style={nameStyle(msg.authorId._id)}
                    className="font-semibold text-[15px] hover:underline underline-offset-2 cursor-pointer"
                  >
                    {nameOf(msg.authorId)}
                  </button>
                )}
                <span className="text-fg-4 text-xs tabular-nums">{formatTime(msg.createdAt)}</span>
                {msg.editedAt && (
                  <button
                    type="button"
                    onClick={(e) =>
                      setEditHistory({ id: msg._id, anchor: (e.currentTarget as HTMLElement).getBoundingClientRect() })
                    }
                    title="See edit history"
                    className="text-fg-4 text-xs hover:text-fg-2 hover:underline underline-offset-2 cursor-pointer"
                  >
                    (edited)
                  </button>
                )}
                {msg.pinned && <Pin aria-label="Pinned" className="w-3 h-3 text-unread inline" />}
              </div>
            )}

            {editingId === msg._id ? (
              <div className="mt-1">
                <input
                  type="text"
                  value={editContent}
                  onChange={(e) => setEditContent(e.target.value)}
                  className="input text-[15px]"
                  autoFocus
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleSaveEdit();
                    if (e.key === 'Escape') setEditingId(null);
                  }}
                />
                <span className="text-fg-4 text-xs">Press Enter to save, Escape to cancel</span>
              </div>
            ) : (
              <>
                {msg.poll ? (
                  <PollCard
                    message={msg}
                    meId={user?._id}
                    canEnd={msg.authorId._id === user?._id || canManageMessages}
                  />
                ) : (
                  <div className="text-fg text-[length:var(--chat-font,15px)] leading-[1.55] break-words [overflow-wrap:anywhere]">
                    <MarkdownContent content={msg.content} />
                  </div>
                )}
                {msg.thread && (
                  <button
                    type="button"
                    onClick={() => showThread(msg.thread!._id)}
                    className={`mt-1.5 max-w-full inline-flex items-center gap-2 h-8 pl-2.5 pr-3 rounded-lg text-[13px] cursor-pointer transition-colors ${
                      openThread?.id === msg.thread._id
                        ? 'bg-surface-2 text-fg'
                        : 'bg-surface-2/60 text-fg-2 hover:bg-surface-2 hover:text-fg'
                    }`}
                  >
                    <MessageSquare aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                    <span className="font-semibold truncate">{msg.thread.name}</span>
                    <span className="text-fg-3 shrink-0 tabular-nums">
                      {msg.thread.messageCount} {msg.thread.messageCount === 1 ? 'reply' : 'replies'}
                      {msg.thread.messageCount > 0 && msg.thread.lastMessageAt
                        ? ` · ${
                            Date.now() - new Date(msg.thread.lastMessageAt).getTime() < 60_000
                              ? 'just now'
                              : formatDistanceToNowStrict(new Date(msg.thread.lastMessageAt), { addSuffix: true })
                          }`
                        : ''}
                    </span>
                  </button>
                )}
                {msg.content &&
                  extractUrls(msg.content)
                    .slice(0, 3)
                    .map((url) => <LinkPreview key={url} url={url} />)}
              </>
            )}

            {/* Attachments */}
            {msg.attachments && msg.attachments.length > 0 && (
              <div className="mt-2 flex flex-col gap-2">
                {msg.attachments.map((att, i) => {
                  const spoilerKey = `${msg._id}-${i}`;
                  const isRevealed = revealedSpoilers.has(spoilerKey);
                  const isSpoiler = att.spoiler && !isRevealed && !revealAllSpoilers;
                  return (
                    <div key={i}>
                      {att.type === 'image' ? (
                        <div
                          style={pictureBox(att, 550, 400)}
                          className={`relative max-w-[550px] max-h-[400px] rounded-xl overflow-hidden cursor-pointer ${isSpoiler ? 'select-none' : ''}`}
                          onClick={() => {
                            if (isSpoiler) {
                              setRevealedSpoilers((prev) => new Set(prev).add(spoilerKey));
                            } else {
                              const pics = msg.attachments.filter((a) => a.type === 'image');
                              setViewer({
                                items: pics,
                                index: pics.indexOf(att),
                                author: msg.authorId,
                                sentAt: msg.createdAt,
                              });
                            }
                          }}
                        >
                          <StillGif
                            src={att.thumb || att.url}
                            alt={att.name}
                            loading="lazy"
                            decoding="async"
                            className={`w-full h-full object-contain transition-all ${isSpoiler ? 'blur-2xl pointer-events-none' : 'hover:brightness-110'}`}
                          />
                          {isSpoiler && (
                            <div className="absolute inset-0 flex items-center justify-center bg-black/30 pointer-events-none">
                              <span className="px-4 py-2 bg-black/80 text-fg text-sm font-semibold rounded-full">
                                SPOILER
                              </span>
                            </div>
                          )}
                        </div>
                      ) : att.type === 'video' ? (
                        <video
                          src={att.url}
                          controls
                          preload="metadata"
                          className="max-w-[550px] max-h-[400px] rounded-xl"
                        />
                      ) : (
                        <FileCard att={att} />
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Reactions */}
            {msg.reactions && msg.reactions.length > 0 && (
              <div className="flex flex-wrap gap-1 mt-1.5">
                {msg.reactions.map((reaction) => {
                  const hasReacted = reaction.users.some((u) => String(u) === (user?._id || ''));
                  return (
                    <button
                      key={reaction.emoji}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleReaction(msg._id, reaction.emoji);
                      }}
                      aria-pressed={hasReacted}
                      aria-label={`${emojiLabel(reaction.emoji)} ${reaction.users.length} ${reaction.users.length === 1 ? 'reaction' : 'reactions'}${hasReacted ? ', including yours' : ''}`}
                      title={emojiLabel(reaction.emoji)}
                      className={`flex items-center gap-1.5 h-7 pl-1.5 pr-2 rounded-lg text-[13px] cursor-pointer transition-colors ${
                        hasReacted
                          ? 'bg-[color-mix(in_srgb,var(--link)_14%,transparent)] text-link shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--link)_55%,transparent)]'
                          : 'bg-surface-2 text-fg-2 hover:bg-raised'
                      }`}
                    >
                      <AnyEmoji value={reaction.emoji} className="w-[18px] h-[18px] object-contain" />
                      <span className="font-semibold tabular-nums">{reaction.users.length}</span>
                    </button>
                  );
                })}
                {/* Quick add reaction button */}
                {canReactHere && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      if (emojiPickerMsgId === msg._id) {
                        setEmojiPickerMsgId(null);
                        setEmojiPickerAnchor(null);
                      } else {
                        setEmojiPickerMsgId(msg._id);
                        setEmojiPickerAnchor((e.currentTarget as HTMLElement).getBoundingClientRect());
                      }
                    }}
                    aria-label="Add reaction"
                    title="Add reaction"
                    className="flex items-center h-7 px-2 rounded-lg bg-surface-2 text-fg-3 hover:text-fg hover:bg-raised cursor-pointer transition-colors opacity-0 group-hover/msg:opacity-100 focus-visible:opacity-100"
                  >
                    <SmilePlus className="w-4 h-4" />
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Action bar: quick reactions, react, reply, edit (own), and a More menu */}
        {!editingId && (
          <div
            role="toolbar"
            aria-label="Message actions"
            className={`pop absolute -top-5 right-3 items-center rounded-lg z-10 p-0.5 gap-0.5 ${
              moreMenu?.id === msg._id ? 'flex' : 'hidden group-hover/msg:flex group-focus-within/msg:flex'
            }`}
          >
            {canReactHere &&
              quickReactions.slice(0, 3).map((emoji) => (
                <button
                  key={emoji}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleReaction(msg._id, emoji);
                  }}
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
            {canReactHere && <span aria-hidden="true" className="w-px h-5 mx-0.5 bg-line-strong" />}
            {canReactHere && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  if (emojiPickerMsgId === msg._id) {
                    setEmojiPickerMsgId(null);
                    setEmojiPickerAnchor(null);
                  } else {
                    setEmojiPickerMsgId(msg._id);
                    setEmojiPickerAnchor((e.currentTarget as HTMLElement).getBoundingClientRect());
                  }
                }}
                className="w-8 h-8 flex items-center justify-center rounded-lg text-fg-3 hover:text-fg hover:bg-surface-2 transition-colors cursor-pointer"
                title="Add reaction"
                aria-label="Add reaction"
              >
                <SmilePlus className="w-[18px] h-[18px]" />
              </button>
            )}
            {canSendHere && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  handleReply(msg);
                }}
                className="w-8 h-8 flex items-center justify-center rounded-lg text-fg-3 hover:text-fg hover:bg-surface-2 transition-colors cursor-pointer"
                title="Reply"
                aria-label="Reply"
              >
                <Reply className="w-[18px] h-[18px]" />
              </button>
            )}
            {msg.authorId._id === user?._id && !msg.poll && !msg.webhook && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  handleEdit(msg);
                }}
                title="Edit"
                aria-label="Edit message"
                className="w-8 h-8 flex items-center justify-center rounded-lg text-fg-3 hover:text-fg hover:bg-surface-2 transition-colors cursor-pointer"
              >
                <Pencil className="w-4 h-4" />
              </button>
            )}
            <button
              onClick={(e) => {
                e.stopPropagation();
                const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                setMoreMenu(moreMenu?.id === msg._id ? null : { id: msg._id, rect: r });
              }}
              aria-haspopup="menu"
              aria-expanded={moreMenu?.id === msg._id}
              title="More"
              aria-label="More message actions"
              className={`w-8 h-8 flex items-center justify-center rounded-lg transition-colors cursor-pointer ${
                moreMenu?.id === msg._id ? 'text-fg bg-surface-2' : 'text-fg-3 hover:text-fg hover:bg-surface-2'
              }`}
            >
              <MoreHorizontal className="w-[18px] h-[18px]" />
            </button>
          </div>
        )}

        {/* More menu for this message */}
        {moreMenu?.id === msg._id &&
          createPortal(
            <MessageMenu
              anchor={moreMenu.rect}
              pinned={!!msg.pinned}
              canPin={canManageMessages}
              canEdit={msg.authorId._id === user?._id && !msg.poll && !msg.webhook}
              canDelete={msg.authorId._id === user?._id || canManageMessages}
              canReport={msg.authorId._id !== user?._id}
              threadLabel={msg.thread ? 'Open thread' : canSendHere ? 'Create thread' : null}
              onThread={() => startThread(msg)}
              onReport={() => setReporting({ id: msg._id, author: nameOf(msg.authorId) })}
              onClose={() => setMoreMenu(null)}
              canReact={canReactHere}
              canReply={canSendHere}
              onReact={(emoji) => handleReaction(msg._id, emoji)}
              onOpenPicker={() => {
                setEmojiPickerMsgId(msg._id);
                setEmojiPickerAnchor(moreMenu.rect);
              }}
              onReply={() => handleReply(msg)}
              onCopy={async () => {
                try {
                  await navigator.clipboard.writeText(msg.content || '');
                  toast.success('Message text copied');
                } catch {
                  toast.error("Couldn't copy. Select the text and copy it by hand.");
                }
              }}
              onCopyLink={async () => {
                // Opening this link lands on the channel and scrolls to (and highlights) the message
                const url = `${window.location.origin}/channels/${currentServer?._id}/${msg.channelId}?m=${msg._id}`;
                try {
                  await navigator.clipboard.writeText(url);
                  toast.success('Message link copied');
                } catch {
                  toast.error("Couldn't copy the link. Try again.");
                }
              }}
              onPin={() => handleTogglePin(msg._id)}
              onEdit={() => handleEdit(msg)}
              onDelete={() => handleDelete(msg._id)}
            />,
            document.body
          )}

        {/* Reaction picker for this message */}
        {emojiPickerMsgId === msg._id && emojiPickerAnchor && (
          <EmojiPicker
            serverId={currentChannel?.serverId}
            anchor={emojiPickerAnchor}
            label="Add a reaction"
            onSelect={(value) => handleReaction(msg._id, value)}
            onClose={() => {
              setEmojiPickerMsgId(null);
              setEmojiPickerAnchor(null);
            }}
          />
        )}
      </div>
    );
  };

  // a message over the free limit can still be "sent": that opens the Camp Plus offer
  const canSend =
    (!!input.trim() || pendingAttachments.length > 0) && input.length <= PLUS_MESSAGE_MAX && cooldownLeft === 0;

  // Deleted messages (and ones mid-delete) leave no gap, separator or placeholder behind.
  const visibleMessages = messages.filter((m) => !m.deleted && !pendingDeletes.has(m._id));

  return (
    <div className="flex-1 flex flex-col bg-bg min-w-0">
      {/* Channel header */}
      <div className="h-12 px-4 flex flex-col justify-center bg-surface shadow-[0_1px_0_var(--line)] relative z-[1] flex-shrink-0">
        <div className="flex items-center gap-2">
          {showChannelMenu && (
            <button
              onClick={onOpenChannelSidebar}
              className="w-10 h-10 md:w-8 md:h-8 flex items-center justify-center rounded-lg text-fg-3 hover:text-fg hover:bg-surface-2 transition-colors -ml-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-link"
              aria-label="Back to channels"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
          )}
          <Hash className="w-[18px] h-[18px] text-fg-4 shrink-0" strokeWidth={2} />
          <h1 className="text-fg font-semibold text-[15px] tracking-[-0.01em] truncate min-w-0 flex-1 sm:flex-none sm:shrink-0 sm:max-w-[40%]">
            {currentChannel.name}
          </h1>
          {currentChannel.topic ? (
            <>
              <span aria-hidden="true" className="hidden sm:block w-px h-4 bg-line-strong shrink-0" />
              <span
                className="hidden sm:block text-fg-3 text-[13px] truncate flex-1 min-w-0"
                title={currentChannel.topic}
              >
                {currentChannel.topic}
              </span>
            </>
          ) : (
            <span className="hidden sm:block flex-1" />
          )}
          <div className="flex items-center gap-1 shrink-0">
            <button
              ref={pinButtonRef}
              onClick={togglePinnedPanel}
              className={`hidden md:flex w-10 h-10 md:w-8 md:h-8 items-center justify-center rounded-lg transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-link ${showPinned ? 'text-fg bg-raised' : 'text-fg-3 hover:text-fg hover:bg-surface-2'}`}
              title="Pinned messages"
              aria-label="Toggle pinned messages"
            >
              <Pin className="w-4 h-4" />
            </button>
            <button
              ref={searchButtonRef}
              onClick={toggleSearchPanel}
              className={`w-10 h-10 md:w-8 md:h-8 flex items-center justify-center rounded-lg transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-link ${showSearch ? 'text-fg bg-raised' : 'text-fg-3 hover:text-fg hover:bg-surface-2'}`}
              title={`Search (${/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'} K)`}
              aria-label="Search messages"
            >
              <Search className="w-4 h-4" />
            </button>
            {onToggleMembers && (
              <button
                onClick={onToggleMembers}
                aria-pressed={!!membersOpen}
                className={`w-10 h-10 md:w-8 md:h-8 flex items-center justify-center rounded-lg transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-link ${membersOpen ? 'text-fg bg-raised' : 'text-fg-3 hover:text-fg hover:bg-surface-2'}`}
                title={membersOpen ? 'Hide member list' : 'Show member list'}
                aria-label={membersOpen ? 'Hide member list' : 'Show member list'}
              >
                <Users className="w-4 h-4" />
              </button>
            )}
            {showMemberMenu && onOpenMemberList && (
              <button
                onClick={onOpenMemberList}
                className="hidden md:flex w-10 h-10 md:w-8 md:h-8 items-center justify-center rounded-lg transition-colors cursor-pointer text-fg-3 hover:text-fg hover:bg-surface-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-link"
                aria-label="Open member list"
              >
                <Users className="w-4 h-4" />
              </button>
            )}
            <InboxButton />
            {/* Phones: pins and members live in one overflow menu so the channel name keeps its room */}
            <div className="relative md:hidden">
              <button
                onClick={() => setHeaderMore((v) => !v)}
                aria-haspopup="menu"
                aria-expanded={headerMore}
                aria-label="More channel actions"
                className={`w-10 h-10 flex items-center justify-center rounded-lg transition-colors cursor-pointer ${headerMore ? 'text-fg bg-raised' : 'text-fg-3 hover:text-fg hover:bg-surface-2'}`}
              >
                <MoreVertical className="w-4 h-4" />
              </button>
              {headerMore && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setHeaderMore(false)} aria-hidden="true" />
                  <div
                    role="menu"
                    onKeyDown={(e) => e.key === 'Escape' && setHeaderMore(false)}
                    className="pop absolute right-0 top-full mt-1.5 z-50 w-52 rounded-xl p-1"
                  >
                    <button
                      role="menuitem"
                      autoFocus
                      onClick={() => {
                        setHeaderMore(false);
                        togglePinnedPanel();
                      }}
                      className="w-full rounded-lg flex items-center gap-2.5 px-2.5 h-10 text-sm text-fg-2 hover:bg-surface-2 hover:text-fg cursor-pointer"
                    >
                      <Pin className="w-4 h-4" /> Pinned messages
                    </button>
                    {showMemberMenu && onOpenMemberList && (
                      <button
                        role="menuitem"
                        onClick={() => {
                          setHeaderMore(false);
                          onOpenMemberList();
                        }}
                        className="w-full rounded-lg flex items-center gap-2.5 px-2.5 h-10 text-sm text-fg-2 hover:bg-surface-2 hover:text-fg cursor-pointer"
                      >
                        <Users className="w-4 h-4" /> Members
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
      <LiveBand />

      <div className="flex flex-1 overflow-hidden">
        {/* Messages area */}
        <div className="flex-1 flex flex-col min-w-0">
          <div
            ref={messagesContainerRef}
            onScroll={handleScroll}
            className="flex-1 overflow-y-auto px-3 pt-3 pb-3"
            role="log"
            aria-label="Message list"
          >
            {isLoading && messages.length === 0 && <MessageSkeleton />}

            {!isLoading && messages.length === 0 && (
              <div className="min-h-full flex flex-col justify-end pb-4 px-3">
                <span className="w-14 h-14 rounded-full bg-surface-2 flex items-center justify-center mb-4">
                  <Hash className="w-7 h-7 text-fg-2" />
                </span>
                <h2 className="text-[28px] leading-tight font-bold tracking-[-0.02em] text-fg">
                  Welcome to #{currentChannel.name}
                </h2>
                <p className="text-fg-3 text-[15px] mt-1">
                  This is the start of #{currentChannel.name}.{' '}
                  {currentChannel.topic
                    ? currentChannel.topic
                    : canSendHere
                      ? 'Say hi and get the conversation going.'
                      : ''}
                </p>
              </div>
            )}

            {!hasMore && messages.length > 0 && (
              <div className="pt-12 pb-4 px-3">
                <h2 className="text-[28px] leading-tight font-bold tracking-[-0.02em] text-fg">
                  Welcome to #{currentChannel.name}
                </h2>
                <p className="text-fg-3 text-[15px] mt-1">
                  This is the start of the channel. Everything posted here stays in its history.
                </p>
              </div>
            )}

            {visibleMessages.map((msg, idx) => {
              const showDate = idx === 0 || isDifferentDay(msg.createdAt, visibleMessages[idx - 1].createdAt);
              return (
                <div key={msg._id}>
                  {msg._id === newDividerId && (
                    <div className="flex items-center gap-2 mt-3 mb-1 px-3" role="separator" aria-label="New messages">
                      <div className="flex-1 h-px bg-mention" />
                      <span className="text-mention text-[11px] font-bold uppercase tracking-[0.08em] shrink-0">
                        New messages
                      </span>
                    </div>
                  )}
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
                  {renderMessage(msg, idx, visibleMessages)}
                </div>
              );
            })}
            <div ref={messagesEndRef} />
          </div>

          {!shouldAutoScroll && (
            <div className="relative h-0 z-10">
              <button
                type="button"
                onClick={jumpToPresent}
                className="absolute bottom-3 left-1/2 -translate-x-1/2 h-8 pl-3 pr-3.5 rounded-full bg-fg text-bg text-[13px] font-semibold shadow-[var(--shadow-pop)] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer hover:opacity-90 animate-[pop-in_160ms_ease-out] motion-reduce:animate-none"
              >
                <ArrowDown className="w-4 h-4" />
                {newBelow > 0
                  ? `${newBelow} new ${newBelow === 1 ? 'message' : 'messages'} · Jump to present`
                  : 'Jump to present'}
              </button>
            </div>
          )}

          {/* Typing indicator */}
          {/* The typing row keeps its 24px even when empty, so the list never jumps */}
          <div className="px-5 h-6 flex items-center gap-1.5 text-fg-3 text-[13px] shrink-0" aria-live="polite">
            {Object.keys(typingUsers).length > 0 && (
              <>
                <span aria-hidden="true" className="flex gap-[3px] mr-1">
                  {[0, 1, 2].map((d) => (
                    <span
                      key={d}
                      className="block w-[5px] h-[5px] bg-fg-3 animate-[typing-dot_1.2s_ease-in-out_infinite] motion-reduce:animate-none"
                      style={{ animationDelay: `${d * 0.15}s` }}
                    />
                  ))}
                </span>
                <div className="flex gap-1">
                  {Object.keys(typingUsers).map((uid, i, all) => {
                    const m = members.find((x) => x._id === uid);
                    return (
                      <span key={uid} style={nameStyle(uid)} className="font-semibold">
                        {nameOf(m) || 'Someone'}
                        {i < all.length - 1 ? ',' : ''}
                      </span>
                    );
                  })}
                </div>
                <span>{Object.keys(typingUsers).length === 1 ? 'is' : 'are'} typing...</span>
              </>
            )}
          </div>

          <AttachmentTray
            uploading={uploads.items}
            pending={pendingAttachments}
            onRemove={removePendingAttachment}
            onToggleSpoiler={togglePendingSpoiler}
            onOpen={(i) => {
              const pics = pendingAttachments.filter((a) => a.type === 'image');
              setViewer({ items: pics, index: pics.indexOf(pendingAttachments[i]), author: user ?? undefined });
            }}
          />

          {/* Message input; a reply strip joins its top edge so the two read as one control */}
          <div className="px-4 pb-4 flex-shrink-0">
            {!canSendHere ? (
              <div
                role="status"
                className="flex items-center gap-2.5 h-[52px] px-4 rounded-xl bg-surface-2 text-sm text-fg-3"
              >
                <Lock aria-hidden="true" className="w-4 h-4 shrink-0" />
                <span className="truncate">
                  {perms.pendingVerification ? (
                    perms.pendingVerification.reason === 'email' ? (
                      'This server asks members to verify their email before chatting. Check your inbox for the code.'
                    ) : (
                      `New here: you can chat ${formatDistanceToNowStrict(perms.pendingVerification.until!, { addSuffix: true })}. Read along until then.`
                    )
                  ) : perms.pendingRules ? (
                    <>
                      Agree to the server rules to start chatting.{' '}
                      <button
                        type="button"
                        onClick={() => window.dispatchEvent(new Event(OPEN_WELCOME_EVENT))}
                        className="font-semibold text-fg underline underline-offset-2 cursor-pointer"
                      >
                        Read the rules
                      </button>
                    </>
                  ) : perms.mutedUntil ? (
                    `A moderator muted you until ${perms.mutedUntil.toLocaleString(undefined, { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' })}. You can still read along.`
                  ) : (
                    `You don't have permission to send messages in #${currentChannel.name}.`
                  )}
                </span>
              </div>
            ) : (
              <>
                {cooldown?.tooFast && cooldownLeft > 0 && cooldown.channelId === currentChannel._id ? (
                  <p
                    role="status"
                    className="mb-1.5 px-1 flex items-center gap-1.5 text-xs tabular-nums text-fg-2 font-medium"
                  >
                    <Clock aria-hidden="true" className="w-3.5 h-3.5" />
                    Sending quickly: you can send again in {formatWait(cooldownLeft)}
                  </p>
                ) : (
                  slowSeconds > 0 &&
                  !slowExempt && (
                    <p
                      role="status"
                      className={`mb-1.5 px-1 flex items-center gap-1.5 text-xs tabular-nums ${cooldownLeft ? 'text-fg-2 font-medium' : 'text-fg-4'}`}
                    >
                      <Clock aria-hidden="true" className="w-3.5 h-3.5" />
                      {cooldownLeft
                        ? `Slow mode: you can send again in ${formatWait(cooldownLeft)}`
                        : `Slow mode is on: one message every ${formatWait(slowSeconds)}`}
                    </p>
                  )
                )}
                <div className="bg-surface shadow-[var(--shadow-soft)] ring-1 ring-line focus-within:ring-line-strong transition-shadow duration-150 rounded-xl">
                  {replyingTo && (
                    <div className="flex items-center gap-2 pl-3 pr-1.5 h-9 bg-surface-2 rounded-t-xl text-[13px]">
                      <Reply aria-hidden="true" className="w-3.5 h-3.5 text-fg-4 shrink-0 -scale-x-100" />
                      <span className="text-fg-3 shrink-0">Replying to</span>
                      <span style={nameStyle(replyingTo.authorId._id)} className="font-semibold shrink-0">
                        {nameOf(replyingTo.authorId)}
                      </span>
                      <span className="flex-1" />
                      <button
                        onClick={() => {
                          setReplyingTo(null);
                          messageInputRef.current?.focus();
                        }}
                        aria-label="Cancel reply"
                        title="Cancel reply (Esc)"
                        className="w-7 h-7 rounded-md flex items-center justify-center text-fg-3 hover:text-fg hover:bg-raised cursor-pointer shrink-0"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                  <div className="flex items-center gap-1 pl-2 pr-2 min-h-[52px]">
                    {canAttachHere && (
                      <button
                        onClick={() => fileInputRef.current?.click()}
                        aria-label="Attach a file"
                        className="w-9 h-9 shrink-0 flex items-center justify-center rounded-lg text-fg-3 hover:text-fg hover:bg-surface-2 transition-colors cursor-pointer disabled:opacity-50"
                        title="Attach a file"
                      >
                        <Paperclip className="w-5 h-5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowPollDialog(true)}
                      aria-label="Create a poll"
                      title="Create a poll"
                      className="w-9 h-9 shrink-0 flex items-center justify-center rounded-lg text-fg-3 hover:text-fg hover:bg-surface-2 transition-colors cursor-pointer"
                    >
                      <PollIcon className="w-5 h-5" />
                    </button>
                    <input
                      ref={fileInputRef}
                      type="file"
                      multiple
                      className="hidden"
                      accept="image/*,video/*,audio/*,.pdf,.txt,.md,.csv,.json,.zip,.rar,.7z,.docx,.xlsx,.pptx,.odt,.epub"
                      onChange={handleFileSelect}
                    />
                    <input
                      ref={messageInputRef}
                      type="text"
                      value={input}
                      onChange={(e) => handleInputChange(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          handleSend();
                        }
                        if (e.key === 'Escape' && replyingTo) {
                          setReplyingTo(null);
                        }
                      }}
                      className="flex-1 min-w-0 bg-transparent text-fg placeholder-fg-4 py-3 px-1 focus:outline-none focus-visible:outline-none text-[15px]"
                      placeholder={
                        replyingTo ? `Reply to ${nameOf(replyingTo.authorId)}` : `Message #${currentChannel.name}`
                      }
                    />
                    <CharCounter length={input.length} />
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                        setComposerEmoji(composerEmoji ? null : r);
                      }}
                      aria-label="Add emoji"
                      aria-expanded={!!composerEmoji}
                      title="Emoji"
                      className={`w-9 h-9 shrink-0 flex items-center justify-center rounded-lg transition-colors cursor-pointer ${composerEmoji ? 'text-fg bg-surface-2' : 'text-fg-3 hover:text-fg hover:bg-surface-2'}`}
                    >
                      <Smile className="w-5 h-5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSend()}
                      disabled={!canSend}
                      aria-label="Send message"
                      title="Send (Enter)"
                      className={`w-9 h-9 shrink-0 flex items-center justify-center rounded-full transition-all duration-150 ${canSend ? 'bg-fg text-bg hover:opacity-85 active:scale-95 cursor-pointer' : 'bg-surface-2 text-fg-4 cursor-default'}`}
                    >
                      <ArrowUp className="w-[18px] h-[18px]" strokeWidth={2.4} />
                    </button>
                    {composerEmoji && (
                      <EmojiPicker
                        serverId={currentChannel?.serverId}
                        anchor={composerEmoji}
                        onSelect={insertEmoji}
                        onClose={() => {
                          setComposerEmoji(null);
                          messageInputRef.current?.focus();
                        }}
                      />
                    )}
                    <EmojiAutocomplete
                      inputRef={messageInputRef}
                      value={input}
                      onChange={(v) => setInput(v)}
                      serverId={currentChannel?.serverId}
                    />
                    {currentChannel && user && (
                      <MentionAutocomplete
                        inputRef={messageInputRef}
                        value={input}
                        onChange={(v) => setInput(v)}
                        members={members}
                        roles={roles}
                        currentUserId={user._id}
                      />
                    )}
                  </div>
                </div>
              </>
            )}
          </div>
        </div>

        {/* Right panel: Pinned / Search */}
        {(showPinned || showSearch) && (
          <aside
            aria-label={showSearch ? 'Search messages' : 'Pinned messages'}
            className="w-[340px] max-w-[100vw] bg-surface flex flex-col flex-shrink-0 shadow-[-1px_0_0_var(--line)] max-xl:fixed max-xl:right-0 max-xl:top-0 max-xl:bottom-0 max-xl:z-40 max-xl:shadow-[var(--shadow-pop)]"
          >
            <div className="h-12 pl-4 pr-2 flex items-center justify-between flex-shrink-0">
              <span className="flex items-center gap-2 text-fg font-semibold text-[15px]">
                {showSearch ? <Search className="w-4 h-4 text-fg-3" /> : <Pin className="w-4 h-4 text-fg-3" />}
                {showSearch ? 'Search' : 'Pinned messages'}
                {showPinned && pinnedMessages.length > 0 && (
                  <span className="text-fg-3 text-xs font-semibold bg-surface-2 rounded-md px-1.5 py-0.5 tabular-nums">
                    {pinnedMessages.length}
                  </span>
                )}
              </span>
              <button
                onClick={() => {
                  if (showSearch) {
                    setShowSearch(false);
                    requestAnimationFrame(() => searchButtonRef.current?.focus());
                  } else {
                    setShowPinned(false);
                    requestAnimationFrame(() => pinButtonRef.current?.focus());
                  }
                }}
                aria-label="Close panel"
                title="Close (Esc)"
                className="w-8 h-8 flex items-center justify-center rounded-lg text-fg-3 hover:text-fg hover:bg-surface-2 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {showSearch && (
              <div className="px-3 pb-3 flex-shrink-0">
                <form
                  role="search"
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleSearch();
                  }}
                  className="flex items-center gap-2 h-10 px-3 rounded-lg bg-surface-2 focus-within:bg-surface focus-within:ring-4 focus-within:ring-link/15 focus-within:shadow-[inset_0_0_0_1px_var(--line-strong)] transition-colors"
                >
                  <Search className="w-4 h-4 text-fg-4 shrink-0" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    aria-label="Search messages"
                    className="flex-1 min-w-0 bg-transparent text-fg text-sm placeholder-fg-4 focus:outline-none focus-visible:outline-none"
                    placeholder="Search messages"
                    autoFocus
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery('');
                        setSearchResults([]);
                      }}
                      aria-label="Clear search"
                      className="w-6 h-6 flex items-center justify-center rounded-md text-fg-4 hover:text-fg hover:bg-raised cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </form>
                <div className="mt-2 flex items-center gap-1.5 text-xs text-fg-3">
                  <span>In</span>
                  <span className="inline-flex items-center gap-0.5 h-6 px-2 rounded-md bg-surface-2 text-fg-2 font-medium">
                    <Hash className="w-3 h-3" />
                    {currentChannel.name}
                  </span>
                  <span className="ml-auto text-fg-4">Enter to search</span>
                </div>
              </div>
            )}

            <div className="flex-1 overflow-y-auto px-2 pb-3">
              {(showSearch ? isSearching : loadingPinned) ? (
                <div className="space-y-2 px-1 pt-1" aria-label="Loading">
                  {[0, 1, 2].map((i) => (
                    <div
                      key={i}
                      className="rounded-xl bg-surface-2/70 h-[76px] animate-pulse motion-reduce:animate-none"
                    />
                  ))}
                </div>
              ) : (showSearch ? searchResults : pinnedMessages).length === 0 ? (
                <div className="flex flex-col items-center text-center px-6 pt-12">
                  <span className="w-11 h-11 rounded-full bg-surface-2 flex items-center justify-center mb-3">
                    {showSearch ? <Search className="w-5 h-5 text-fg-3" /> : <Pin className="w-5 h-5 text-fg-3" />}
                  </span>
                  <p className="text-fg text-sm font-semibold">
                    {showSearch
                      ? searchResults.length === 0 && searchQuery && lastSearched === searchQuery
                        ? 'No matches'
                        : 'Find a message'
                      : 'Nothing pinned yet'}
                  </p>
                  <p className="text-fg-3 text-[13px] mt-1 leading-relaxed">
                    {showSearch
                      ? searchQuery && lastSearched === searchQuery
                        ? `Nothing in #${currentChannel.name} mentions “${searchQuery}”. Try fewer words.`
                        : `Search what people said in #${currentChannel.name}.`
                      : 'Pin a message from its menu and it stays here for everyone.'}
                  </p>
                </div>
              ) : (
                <ul className="space-y-1">
                  {showSearch && (
                    <li className="px-2 pt-1 pb-1.5 text-xs font-semibold text-fg-3 tabular-nums">
                      {searchResults.length}
                      {searchHasMore ? '+' : ''} {searchResults.length === 1 ? 'result' : 'results'}
                    </li>
                  )}
                  {(showSearch ? searchResults : pinnedMessages).map((msg) => (
                    <li key={msg._id}>
                      <button
                        type="button"
                        onClick={() => jumpToMessage(msg._id)}
                        title="Jump to this message"
                        className="w-full text-left rounded-xl px-2.5 py-2.5 hover:bg-surface-2 transition-colors cursor-pointer group/res"
                      >
                        <div className="flex items-center gap-2 mb-1">
                          <span
                            style={avatarStyle(msg.authorId._id)}
                            className="w-6 h-6 rounded-full flex items-center justify-center overflow-hidden shrink-0"
                          >
                            {msg.authorId.avatar ? (
                              <img src={msg.authorId.avatar} alt="" className="w-full h-full object-cover" />
                            ) : (
                              <span className="text-[11px] font-semibold">
                                {msg.authorId.displayName?.charAt(0).toUpperCase()}
                              </span>
                            )}
                          </span>
                          <span style={nameStyle(msg.authorId._id)} className="text-[13px] font-semibold truncate">
                            {nameOf(msg.authorId)}
                          </span>
                          <span className="text-fg-4 text-xs ml-auto shrink-0 tabular-nums">
                            {new Date(msg.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}{' '}
                            · {formatTime(msg.createdAt)}
                          </span>
                        </div>
                        <div className="pl-8 text-[13px] text-fg-2 leading-relaxed break-words line-clamp-4">
                          {showSearch ? (
                            <Highlight text={msg.content} term={lastSearched} />
                          ) : (
                            <MarkdownContent content={msg.content} />
                          )}
                        </div>
                        <span className="pl-8 mt-1 hidden group-hover/res:inline-flex group-focus-visible/res:inline-flex items-center gap-1 text-xs text-fg-3">
                          Jump <ArrowDown className="w-3 h-3 -rotate-90" />
                        </span>
                      </button>
                    </li>
                  ))}
                  {showSearch && searchHasMore && (
                    <li>
                      <button
                        type="button"
                        onClick={searchMore}
                        disabled={searchingMore}
                        className="w-full h-9 rounded-lg text-[13px] font-semibold text-fg-2 hover:text-fg hover:bg-surface-2 cursor-pointer disabled:opacity-60"
                      >
                        {searchingMore ? 'Searching…' : 'More results'}
                      </button>
                    </li>
                  )}
                </ul>
              )}
            </div>
          </aside>
        )}
        {openThread && openThread.parentId === currentChannel._id && !showPinned && !showSearch && (
          <ThreadPanel
            key={openThread.id}
            threadId={openThread.id}
            focusId={openThread.focusId}
            canManageMessages={canManageMessages}
            onClose={() => useThreadStore.getState().closeThread()}
          />
        )}
      </div>

      {/* User profile popup */}
      {showPollDialog && currentChannel && (
        <PollDialog
          channelId={currentChannel._id}
          channelName={currentChannel.name}
          onClose={() => setShowPollDialog(false)}
        />
      )}
      {reporting && (
        <ReportDialog messageId={reporting.id} authorName={reporting.author} onClose={() => setReporting(null)} />
      )}
      {editHistory && (
        <EditHistoryPopover messageId={editHistory.id} anchor={editHistory.anchor} onClose={closeEditHistory} />
      )}
      {profilePopup && (
        <UserProfilePopup
          user={profilePopup.user}
          position={profilePopup.position}
          onClose={() => setProfilePopup(null)}
          onOpenDM={onOpenDM}
        />
      )}

      {/* Image lightbox */}
      {viewer && <ImageViewer state={viewer} onClose={() => setViewer(null)} />}
    </div>
  );
}

/** Plain-text excerpt with every case-insensitive hit of `term` marked. */
function Highlight({ text, term }: { text: string; term: string }) {
  if (!term) return <>{text}</>;
  const safe = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const parts = text.split(new RegExp(`(${safe})`, 'gi'));
  return (
    <>
      {parts.map((part, i) =>
        part.toLowerCase() === term.toLowerCase() ? (
          <mark
            key={i}
            className="bg-[color-mix(in_oklab,var(--color-unread)_35%,transparent)] text-fg rounded-[3px] px-0.5"
          >
            {part}
          </mark>
        ) : (
          <span key={i}>{part}</span>
        )
      )}
    </>
  );
}

/** The per-message "More" menu: quick reactions, then actions, destructive last. */
function MessageMenu({
  anchor,
  pinned,
  canPin,
  canEdit,
  canDelete,
  canReport,
  onReport,
  threadLabel,
  onThread,
  canReact,
  canReply,
  onClose,
  onReact,
  onOpenPicker,
  onReply,
  onCopy,
  onCopyLink,
  onPin,
  onEdit,
  onDelete,
}: {
  anchor: DOMRect;
  canReact: boolean;
  canReply: boolean;
  pinned: boolean;
  canPin: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canReport: boolean;
  onReport: () => void;
  threadLabel: string | null;
  onThread: () => void;
  onClose: () => void;
  onReact: (emoji: string) => void;
  onOpenPicker: () => void;
  onReply: () => void;
  onCopy: () => void;
  onCopyLink: () => void;
  onPin: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const quick = useQuickReactions(4, useServerStore.getState().currentServer?._id);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const left = Math.max(8, Math.min(anchor.right - w, window.innerWidth - w - 8));
    const below = anchor.bottom + 6;
    const top = below + h > window.innerHeight - 8 ? Math.max(8, anchor.top - h - 6) : below;
    setPos({ left, top });
    el.querySelector<HTMLButtonElement>('button')?.focus();
  }, [anchor]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [onClose]);

  const act = (fn: () => void) => () => {
    onClose();
    fn();
  };
  const row =
    'w-full rounded-lg flex items-center gap-2.5 px-2.5 h-9 text-sm text-fg-2 hover:bg-surface-2 hover:text-fg cursor-pointer transition-colors';

  return (
    <div
      ref={ref}
      role="menu"
      aria-label="Message actions"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          onClose();
          return;
        }
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        e.preventDefault();
        const items = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('button')];
        const i = items.indexOf(document.activeElement as HTMLButtonElement);
        items[e.key === 'ArrowDown' ? (i + 1) % items.length : (i - 1 + items.length) % items.length]?.focus();
      }}
      className="pop fixed z-[100] w-56 rounded-xl p-1 animate-[pop-in_140ms_ease-out] motion-reduce:animate-none"
      style={{ left: pos?.left ?? -9999, top: pos?.top ?? 0 }}
    >
      {canReact && (
        <>
          <div className="grid grid-cols-4 gap-1 p-1">
            {quick.map((emoji) => (
              <button
                key={emoji}
                role="menuitem"
                onClick={act(() => onReact(emoji))}
                aria-label={`React with ${emojiLabel(emoji)}`}
                title={emojiLabel(emoji)}
                className="h-10 rounded-lg bg-surface-2 hover:bg-raised flex items-center justify-center cursor-pointer transition-colors"
              >
                <AnyEmoji value={emoji} className="w-[22px] h-[22px] object-contain" />
              </button>
            ))}
          </div>
          <button role="menuitem" onClick={act(onOpenPicker)} className={row}>
            <SmilePlus className="w-4 h-4" /> Add reaction
          </button>
          <div className="mx-2.5 my-1 h-px bg-line" />
        </>
      )}
      {canReply && (
        <button role="menuitem" onClick={act(onReply)} className={row}>
          <Reply className="w-4 h-4" /> Reply
        </button>
      )}
      {threadLabel && (
        <button role="menuitem" onClick={act(onThread)} className={row}>
          <MessageSquare className="w-4 h-4" /> {threadLabel}
        </button>
      )}
      {canEdit && (
        <button role="menuitem" onClick={act(onEdit)} className={row}>
          <Pencil className="w-4 h-4" /> Edit message
        </button>
      )}
      <button role="menuitem" onClick={act(onCopy)} className={row}>
        <Copy className="w-4 h-4" /> Copy text
      </button>
      <button role="menuitem" onClick={act(onCopyLink)} className={row}>
        <Link2 className="w-4 h-4" /> Copy message link
      </button>
      {canPin && (
        <button role="menuitem" onClick={act(onPin)} className={row}>
          <Pin className="w-4 h-4" /> {pinned ? 'Unpin message' : 'Pin message'}
        </button>
      )}
      {(canDelete || canReport) && <div className="mx-2.5 my-1 h-px bg-line" />}
      {canReport && (
        <button role="menuitem" onClick={act(onReport)} className={row}>
          <Flag className="w-4 h-4" /> Report message
        </button>
      )}
      {canDelete && (
        <>
          <button
            role="menuitem"
            onClick={act(onDelete)}
            className="w-full rounded-lg flex items-center gap-2.5 px-2.5 h-9 text-sm text-mention hover:bg-[var(--mention-tint)] cursor-pointer transition-colors"
          >
            <Trash2 className="w-4 h-4" /> Delete message
          </button>
        </>
      )}
    </div>
  );
}
