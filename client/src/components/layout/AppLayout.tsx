import { clearDrafts } from '@/hooks/useDraft';
import { lazy, Suspense, useState, useEffect, useCallback, useRef } from 'react';
import { matches } from '../../utils/keybinds';
import { MARK_SERVER_READ_EVENT } from './hotkeyEvents';
import { showNotifyToast, type NotifyPayload } from '../ui/NotifyToast';
import ViewAsBanner from './ViewAsBanner';
import { formatClock } from '../../utils/appearance';
import WelcomeDialog from './WelcomeDialog';
import { inQuietHours } from '../../utils/quietHours';
import { playPing } from '../../utils/sounds';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import ConnectionStatus from '../ui/ConnectionStatus';
import { INBOX_REFRESH_EVENT } from '../ui/InboxButton';
import ShortcutSheet from '../ui/ShortcutSheet';
import TermsGate from '../ui/TermsGate';
import PlusOffer from '../ui/PlusOffer';
import { useAuthStore } from '../../stores/useAuthStore';
import { useServerStore } from '../../stores/useServerStore';
import { invalidateRoles } from '../../hooks/usePermissions';
import { useEmojiStore } from '../../stores/useEmojiStore';
import { useMessageStore } from '../../stores/useMessageStore';
import { useDMStore } from '../../stores/useDMStore';
import { useVoiceStore, type VoiceUser } from '../../stores/useVoiceStore';
import { leaveVoiceChannel, toggleDeafen, toggleMute } from '../../services/voice/webrtcService';
import { useUIStore } from '../../stores/useUIStore';
import { serverApi } from '../../services/api/server.api';
import { messageApi } from '../../services/api/message.api';
import { dmApi } from '../../services/api/dm.api';
import { friendApi } from '../../services/api/friend.api';
import { toast } from 'sonner';
import {
  connectSocket,
  disconnectSocket,
  getSocket,
  stayInRoom,
  SOCKET_RECONNECTED_EVENT,
} from '../../services/socket/socketService';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { useNotifications } from '../../hooks/useNotifications';
import ServerList from './ServerList';
import ChannelSidebar from './ChannelSidebar';
import ChatArea from './ChatArea';
import MemberList from './MemberList';
import DMSidebar from '../dm/DMSidebar';
import DMChat from '../dm/DMChat';
import FriendsPage from '../dm/FriendsPage';
import InboxButton from '../ui/InboxButton';
import type { Channel, Message, DirectMessage } from '../../types';

type AppView = 'server' | 'dm' | 'discover';
type DMSubView = 'friends' | 'plus' | 'conversation';

import AmbientField from '../firstrun/AmbientField';
import { useActivityStore } from '../../stores/useActivityStore';
import { disablePush } from '../../services/push';
import { useThreadStore } from '../../stores/useThreadStore';
import { OPEN_EVENTS_EVENT } from '../../services/api/event.api';
import { threadApi } from '../../services/api/thread.api';
import { CampMenuHost } from '../ui/CampMenu';
import { resyncPush } from '../../services/push';
import { OPEN_SERVER_SETTINGS_EVENT } from './ChannelSidebar';

// opened rarely: loaded on first use
const VoiceCallView = lazy(() => import('@/components/voice/VoiceCallView'));
const DiscoverPage = lazy(() => import('./DiscoverPage'));
const PlusShowcase = lazy(() => import('../dm/PlusShowcase'));
const VoicePopout = lazy(() => import('@/components/voice/VoicePopout'));

const loadConversations = () => {
  dmApi
    .getConversations()
    .then(({ conversations }) => useDMStore.getState().setConversations(conversations))
    .catch(() => {
      /* the Messages page loads them again and says when it can't */
    });
};

/** Nothing of one account may be left for the next person who signs in on this tab. */
const forgetAccount = () => {
  for (const s of [useServerStore, useMessageStore, useDMStore, useThreadStore, useActivityStore])
    (s as { setState: (v: unknown, replace: true) => void; getInitialState: () => unknown }).setState(
      s.getInitialState(),
      true
    );
  clearDrafts();
};

export default function AppLayout() {
  const {
    serverId: urlServerId,
    channelId: urlChannelId,
    conversationId: urlConversationId,
  } = useParams<{ serverId?: string; channelId?: string; conversationId?: string }>();
  const navigate = useNavigate();
  const { pathname, state: routeState } = useLocation();
  // The Camp Plus page shares Friends' address; the history entry says which, so reload and Back work.
  const onPlusPage = !!(routeState as { plus?: boolean } | null)?.plus;

  const isDMView = pathname.startsWith('/channels/@me');
  const effectiveServerId = isDMView ? '@me' : urlServerId;
  const effectiveChannelId = isDMView ? urlConversationId : urlChannelId;

  const { accessToken, logout: authLogout } = useAuthStore();
  const {
    servers,
    currentServer,
    currentChannel,
    categories,
    uncategorizedChannels,
    setServers,
    setChannelData,
    setMembers,
    setCurrentServer,
    setCurrentChannel,
    addServer,
    setUnreadCounts,
    clearUnread,
  } = useServerStore();
  const { refresh, setCurrentChannelId, setLoading, clear: clearMessages, hasCachedMessages } = useMessageStore();
  const { setCurrentConversation, conversations } = useDMStore();

  const isDesktop = useMediaQuery('(min-width: 1024px)');
  const isTabletOrLarger = useMediaQuery('(min-width: 768px)');
  const { showNotification, requestPermission } = useNotifications();

  const [appView, setAppView] = useState<AppView>('server');
  const [dmSubView, setDMSubView] = useState<DMSubView>('friends');
  const [currentConversationId, setCurrentConversationId] = useState<string | null>(null);
  const [urlRestored, setUrlRestored] = useState(false);
  const [channelsFor, setChannelsFor] = useState<string | null>(null); // the server whose channels have arrived
  const [channelSidebarOpen, setChannelSidebarOpen] = useState(false);
  const [memberListOpen, setMemberListOpen] = useState(false);
  // Phones: Friends is a screen of its own on top of the Messages home
  const [mobileFriends, setMobileFriends] = useState(false);
  const [mobilePlus, setMobilePlus] = useState(false);
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  /**
   * Where the call shows, like Discord: joining never takes you away from what you're reading
   * (the call shows in the sidebar); "closed" until you open it by clicking the channel, then
   * the full view, or a small pop-out window you move and resize.
   */
  type VoicePanelMode = 'closed' | 'center' | 'popout';
  const [voicePanelMode, setVoicePanelMode] = useState<VoicePanelMode>('closed');

  const voiceConnected = useVoiceStore((s) => s.connected);

  // leaving the call puts the view away; the next call starts in the sidebar again
  useEffect(() => {
    if (!voiceConnected) setVoicePanelMode('closed');
  }, [voiceConnected]);

  // opening a text channel from the full call view shows that channel (the call stays in the sidebar)
  const prevChannelIdRef = useRef<string | null>(null);
  useEffect(() => {
    const prevChannelId = prevChannelIdRef.current;
    const nextChannelId = currentChannel?._id ?? null;
    if (prevChannelId !== null && nextChannelId !== prevChannelId && currentChannel?.type === 'text') {
      setVoicePanelMode((m) => (m === 'center' ? 'closed' : m));
    }
    prevChannelIdRef.current = nextChannelId;
  }, [currentChannel?._id, currentChannel?.type]);

  useEffect(() => {
    const load = () =>
      serverApi
        .getMyServers()
        .then(({ servers }) => setServers(servers))
        .catch(() =>
          toast.error("Couldn't load your servers.", { id: 'load-servers', action: { label: 'Retry', onClick: load } })
        );
    load();
    // conversations too: the rail counts unread DMs from the start, not once you've opened them
    loadConversations();
    window.addEventListener(SOCKET_RECONNECTED_EVENT, loadConversations);
    return () => window.removeEventListener(SOCKET_RECONNECTED_EVENT, loadConversations);
  }, [setServers]);

  // Ask for desktop notifications only when they would have helped: the first time someone
  // mentions you or sends you a DM. Once per session, never on load.
  const askedForNotifications = useRef(false);
  const offerNotifications = useCallback(
    (reason: string) => {
      if (askedForNotifications.current) return;
      if (!('Notification' in window) || Notification.permission !== 'default') return;
      if (sessionStorage.getItem('camp-notify-offered')) return;
      askedForNotifications.current = true;
      sessionStorage.setItem('camp-notify-offered', '1');
      toast(`${reason} Get a desktop alert next time you're away?`, {
        action: {
          label: 'Turn on',
          onClick: async () => {
            const ok = await requestPermission();
            if (ok) toast.success('Desktop notifications are on');
            else toast.error('Your browser blocked notifications. You can allow them in site settings.');
          },
        },
        duration: 10000,
      });
    },
    [requestPermission]
  );
  const offerNotificationsRef = useRef(offerNotifications);
  offerNotificationsRef.current = offerNotifications;

  // Keep socket + voice connection stable across navigation and token refreshes: this runs on
  // sign-in and tears down only on sign-out or unmount. (The access token itself changes every
  // ~15 minutes; the socket reads the fresh one on each reconnect.)
  const signedIn = !!accessToken;

  // a device with push on re-registers with the server on each sign-in (and renews on key change)
  useEffect(() => {
    if (signedIn) void resyncPush();
  }, [signedIn]);
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  useEffect(() => {
    if (!signedIn) return;
    const socket = connectSocket();

    socket.on('messageReceived', (message: Message) => {
      if (message.channelId === useThreadStore.getState().open?.id) return; // ThreadPanel shows it
      const serverStore = useServerStore.getState();
      const authStore = useAuthStore.getState();
      if (message.channelId === serverStore.currentChannel?._id) {
        const msgStore = useMessageStore.getState();
        const messages = msgStore.getMessagesForChannel(serverStore.currentChannel?._id);
        const isOwnMessage = message.authorId._id === authStore.user?._id;
        const tempMsg = messages.find((m) => m._id.startsWith('temp-'));
        if (isOwnMessage && tempMsg && !messages.some((m) => m._id === message._id)) {
          useMessageStore.getState().replaceOptimisticMessage(tempMsg._id, message);
        } else {
          useMessageStore.getState().addMessage(message);
        }
      }
    });

    // Someone else posted in another channel you can see: its badge goes up
    socket.on('channelActivity', (a: { serverId: string; channelId: string; userId: string; name: string }) => {
      const st = useServerStore.getState();
      if (st.currentServer?._id !== a.serverId) return;
      st.incrementUnread(a.channelId);
      const where = [...st.uncategorizedChannels, ...st.categories.flatMap((c) => c.channels || [])].find(
        (c) => c._id === a.channelId
      );
      if (where)
        useActivityStore.getState().push({ kind: 'message', userId: a.userId, name: a.name, place: where.name });
    });

    // The server decided I should hear about a message (mention, @everyone, keyword, or "all
    // messages" on this channel), already honouring my levels; this tab picks how to tell me.
    socket.on('notify', (n: NotifyPayload & { quiet: boolean; channelId: string }) => {
      if (n.kind !== 'all') window.dispatchEvent(new Event(INBOX_REFRESH_EVENT));
      if (n.quiet) return; // quiet hours: the inbox has it, nothing pops or pings
      const looking =
        document.visibilityState === 'visible' &&
        document.hasFocus() &&
        useServerStore.getState().currentChannel?._id === n.channelId;
      if (looking) return;
      if (useAuthStore.getState().user?.notificationSound !== false && n.kind !== 'reaction') playPing(n.kind);
      if (document.visibilityState === 'hidden') {
        showNotification(n.title, {
          body: n.body,
          tag: `camp:${n.channelId}`,
          onClick: () => navigateRef.current(n.url),
        });
      } else {
        // faces and places, and the whole card jumps there
        showNotifyToast(n, (url) => navigateRef.current(url));
      }
      if (n.kind === 'mention') offerNotificationsRef.current('Someone mentioned you.');
    });

    socket.on('messageUpdated', (message: Message) => {
      useMessageStore.getState().updateMessage(message);
    });

    socket.on('messageDeleted', ({ messageId }: { messageId: string }) => {
      useMessageStore.getState().removeMessage(messageId);
    });

    socket.on('userStatusChanged', ({ userId, status }: { userId: string; status: string }) => {
      const before = useServerStore.getState().members.find((m) => m._id === userId);
      if (before && before.status !== status && userId !== useAuthStore.getState().user?._id) {
        // Only arriving and leaving are news; idle and DND changes stay in the member list.
        const isOff = (st?: string) => !st || st === 'offline' || st === 'invisible';
        if (isOff(before.status) !== isOff(status)) {
          useActivityStore.getState().push({
            kind: isOff(status) ? 'offline' : 'online',
            userId,
            name: before.nickname || before.displayName || before.username,
          });
        }
      }
      useServerStore.getState().updateMemberStatus(userId, status);
      useDMStore.getState().updateParticipantStatus(userId, status);
      if (userId === useAuthStore.getState().user?._id) {
        useAuthStore.getState().setUserStatus(status as import('../../types').UserStatus);
      }
    });

    socket.on('initialStatus', ({ status }: { status: string }) => {
      useAuthStore.getState().setUserStatus(status as import('../../types').UserStatus);
    });

    socket.on(
      'dmReactionUpdated',
      (data: { messageId: string; conversationId: string; reactions: { emoji: string; users: string[] }[] }) => {
        const dmStore = useDMStore.getState();
        if (data.conversationId === dmStore.currentConversation?._id)
          dmStore.updateReactions(data.messageId, data.reactions);
      }
    );

    socket.on('dmReceived', (message: DirectMessage) => {
      const dmStore = useDMStore.getState();
      // a repeated send comes round twice: don't count and ping it again
      if (dmStore.conversations.some((c) => c.lastMessage?._id === message._id)) return;
      const sender = message.authorId;
      if (sender?._id && sender._id !== useAuthStore.getState().user?._id) {
        offerNotificationsRef.current(`${sender.displayName || 'Someone'} sent you a message.`);
      }
      if (message.conversationId === dmStore.currentConversation?._id) {
        // on screen: DMChat adds it
      } else if (!dmStore.conversations.some((c) => c._id === message.conversationId)) {
        loadConversations(); // someone's first message to you
      } else if (sender?._id && sender._id !== useAuthStore.getState().user?._id) {
        dmStore.setUnread(message.conversationId);
      }
      dmStore.updateConversationLastMessage(message.conversationId, message);
      // a DM from someone else that I'm not looking at: ping, and a desktop pop-up if Camp is hidden
      const me = useAuthStore.getState().user;
      const looking =
        document.visibilityState === 'visible' &&
        document.hasFocus() &&
        message.conversationId === dmStore.currentConversation?._id;
      if (sender?._id && sender._id !== me?._id && !looking && !inQuietHours(me?.notificationPrefs)) {
        if (me?.notificationSound !== false) playPing('dm');
        const url = `/channels/@me/${message.conversationId}`;
        const body = message.content ? message.content.slice(0, 140) : 'Sent an attachment';
        if (document.visibilityState === 'hidden') {
          showNotification(sender.displayName || 'New message', {
            body,
            tag: `camp:dm:${message.conversationId}`,
            onClick: () => navigateRef.current(url),
          });
        } else {
          showNotifyToast(
            {
              kind: 'dm',
              title: `${sender.displayName} sent you a message`,
              body,
              url,
              author: { id: sender._id, name: sender.displayName || sender.username, avatar: sender.avatar ?? '' },
              server: null,
            },
            (u) => navigateRef.current(u)
          );
        }
      }
    });

    socket.on('voiceStateUpdate', (data: { channelId: string; users: VoiceUser[] }) => {
      const prevUsers = useVoiceStore.getState().voiceStates[data.channelId] ?? [];
      const ss = useServerStore.getState();
      const room = [...ss.uncategorizedChannels, ...ss.categories.flatMap((c) => c.channels || [])].find(
        (c) => c._id === data.channelId
      );
      if (room) {
        const nameOf = (uid: string) => {
          const m = ss.members.find((x) => x._id === uid);
          return m?.nickname || m?.displayName || m?.username || 'Someone';
        };
        const prevIds = new Set(prevUsers.map((u) => u.userId));
        const nextIds = new Set(data.users.map((u) => u.userId));
        for (const u of data.users)
          if (!prevIds.has(u.userId))
            useActivityStore
              .getState()
              .push({ kind: 'voice-join', userId: u.userId, name: nameOf(u.userId), place: room.name });
        for (const u of prevUsers)
          if (!nextIds.has(u.userId))
            useActivityStore
              .getState()
              .push({ kind: 'voice-leave', userId: u.userId, name: nameOf(u.userId), place: room.name });
      }
      useVoiceStore.getState().updateVoiceState(data.channelId, data.users);
    });

    socket.on('reactionUpdated', (data: { messageId: string; reactions: { emoji: string; users: string[] }[] }) => {
      useMessageStore.getState().updateReactions(data.messageId, data.reactions);
    });

    // Roles or channel overrides changed: reload roles, membership and the channel list;
    // if the open channel is now hidden, step out of it.
    // Someone added, renamed, moved or deleted a channel or category in a server you're looking at
    socket.on('channelsChanged', ({ serverId }: { serverId: string }) => {
      if (useServerStore.getState().currentServer?._id !== serverId) return;
      serverApi
        .getChannels(serverId)
        .then(({ categories: cats, uncategorized }) => {
          const st = useServerStore.getState();
          if (st.currentServer?._id !== serverId) return;
          st.setChannelData(cats, uncategorized);
          const all = [...uncategorized, ...cats.flatMap((c) => c.channels || [])];
          const cur = st.currentChannel;
          if (!cur) return;
          const fresh = all.find((c) => c._id === cur._id);
          if (fresh) st.setCurrentChannel(fresh);
          else {
            st.setCurrentChannel(null);
            toast(`#${cur.name} was deleted`);
          }
        })
        .catch(() => {
          /* the next change or a reload picks it up */
        });
    });
    // An event you marked Interested is starting
    socket.on(
      'eventStarting',
      ({ title, serverId, serverName }: { title: string; serverId: string; serverName: string }) => {
        toast(`Starting now: ${title}`, {
          description: serverName ? `In ${serverName}` : undefined,
          action: {
            label: 'View',
            onClick: () => {
              if (useServerStore.getState().currentServer?._id !== serverId) navigate(`/channels/${serverId}`);
              setTimeout(() => window.dispatchEvent(new Event(OPEN_EVENTS_EVENT)), 300);
            },
          },
        });
      }
    );

    // A member reported a message in a server you moderate
    socket.on('reportCreated', (p: { serverId: string; serverName: string; channelName: string; reason: string }) => {
      toast(`New report in ${p.serverName}`, {
        description: `#${p.channelName} · ${p.reason}`,
        duration: 10000,
        action: {
          label: 'Review',
          onClick: () => {
            if (useServerStore.getState().currentServer?._id !== p.serverId) navigate(`/channels/${p.serverId}`);
            window.dispatchEvent(
              new CustomEvent(OPEN_SERVER_SETTINGS_EVENT, { detail: { serverId: p.serverId, page: 'reports' } })
            );
          },
        },
      });
    });
    // AutoMod stopped a message here (moderators who can see that channel)
    socket.on(
      'automodAlert',
      (p: {
        serverId: string;
        serverName: string;
        channelName: string;
        authorName: string;
        rule: string;
        muted: boolean;
      }) => {
        toast(`AutoMod stopped ${p.authorName} in #${p.channelName}`, {
          description: `${p.rule}${p.muted ? ' · muted' : ''} · ${p.serverName}`,
          action: {
            label: 'Audit log',
            onClick: () =>
              window.dispatchEvent(
                new CustomEvent(OPEN_SERVER_SETTINGS_EVENT, { detail: { serverId: p.serverId, page: 'audit-log' } })
              ),
          },
        });
      }
    );

    // Raid protection paused joins somewhere I help run
    socket.on('raidAlert', (p: { serverId: string; serverName: string; joins: number; until: string }) => {
      toast.warning(`Joins paused in ${p.serverName}`, {
        description: `${p.joins} people joined within a minute. New joins are off until ${formatClock(p.until)}.`,
        duration: 15000,
        action: {
          label: 'Safety',
          onClick: () =>
            window.dispatchEvent(
              new CustomEvent(OPEN_SERVER_SETTINGS_EVENT, { detail: { serverId: p.serverId, page: 'safety' } })
            ),
        },
      });
    });

    socket.on('reportReviewed', ({ serverName, status }: { serverName: string; status: string }) => {
      toast.success(
        status === 'resolved'
          ? `The moderators of ${serverName} acted on your report. Thanks for flagging it.`
          : `The moderators of ${serverName} reviewed your report.`
      );
    });

    // This device was signed out from another one (Settings → Devices)
    // a message that pinged me was deleted: its mention left my inbox
    socket.on('inboxChanged', () => window.dispatchEvent(new Event(INBOX_REFRESH_EVENT)));

    // a Camp Plus payment came through (or was refunded), maybe paid in another tab
    socket.on('plusUpdated', ({ plusUntil, status }: { plusUntil: string | null; status: string }) => {
      useAuthStore.getState().setPlusUntil(plusUntil);
      if (status === 'paid') toast.success('Payment received. You have Camp Plus. Thank you!');
    });

    socket.on('sessionRevoked', () => {
      toast('You were signed out of Camp on this device.');
      authLogout();
    });

    socket.on('permissionsChanged', ({ serverId }: { serverId: string }) => {
      invalidateRoles(serverId);
      const store = useServerStore.getState();
      if (store.currentServer?._id !== serverId) return;
      serverApi
        .getServer(serverId)
        .then(({ server }) => useServerStore.getState().updateServer(server))
        .catch(() => {});
      serverApi
        .getChannels(serverId)
        .then(({ categories: cats, uncategorized }) => {
          const st = useServerStore.getState();
          st.setChannelData(cats, uncategorized);
          const all = [...uncategorized, ...cats.flatMap((c) => c.channels || [])];
          const cur = st.currentChannel;
          if (!cur) return;
          const fresh = all.find((c) => c._id === cur._id);
          if (fresh) st.setCurrentChannel(fresh);
          else {
            st.setCurrentChannel(null);
            toast(`You no longer have access to #${cur.name}`);
          }
        })
        .catch(() => {
          /* next load picks it up */
        });
    });

    // Left, kicked, banned, or the server was deleted: drop it here too and say why.
    socket.on(
      'removedFromServer',
      ({ serverId, reason, serverName }: { serverId: string; reason: string; serverName?: string }) => {
        const st = useServerStore.getState();
        const name = serverName || st.servers.find((s) => s._id === serverId)?.name || 'the server';
        const wasOpen = st.currentServer?._id === serverId;
        st.removeServer(serverId);
        if (wasOpen) navigateRef.current('/channels');
        if (reason === 'kicked') toast(`You were removed from ${name}`);
        else if (reason === 'banned') toast.error(`You were banned from ${name}`);
        else if (reason === 'deleted') toast(`${name} was deleted by its owner`);
      }
    );

    socket.on(
      'memberUpdated',
      (data: { serverId: string; userId: string; nickname?: string; serverAvatar?: string }) => {
        const st = useServerStore.getState();
        if (st.currentServer?._id !== data.serverId) return;
        const { serverId: _s, userId, ...patch } = data;
        void _s;
        st.setMembers(st.members.map((m) => (m._id === userId ? { ...m, ...patch } : m)));
      }
    );

    socket.on('serverEmojisUpdated', ({ serverId }: { serverId: string }) => {
      useEmojiStore.getState().loadServer(serverId, true);
    });

    socket.on('friendListUpdate', (payload?: { type?: string; acceptedBy?: string }) => {
      friendApi
        .getFriends()
        .then((data) => useDMStore.getState().setFriends(data.friends, data.incoming, data.outgoing))
        .catch(() => {});
      dmApi
        .getConversations()
        .then(({ conversations: c }) => useDMStore.getState().setConversations(c))
        .catch(() => {});
      if (payload?.type === 'accepted' && payload?.acceptedBy) {
        toast.success(`${payload.acceptedBy} accepted your friend request`);
      }
    });

    return () => {
      leaveVoiceChannel();
      disconnectSocket();
      if (!useAuthStore.getState().isAuthenticated) forgetAccount();
    };
  }, [signedIn, showNotification]);

  // After the socket comes back from a drop, fetch what arrived meanwhile in the open channel;
  // other cached channels are dropped so they load fresh when opened.
  useEffect(() => {
    const onBack = () => {
      const store = useMessageStore.getState();
      const open = store.currentChannelId;
      for (const id of Object.keys(store.messageCache)) if (id !== open) store.clearChannel(id);
      if (!open) return;
      const known = new Set(store.getMessagesForChannel(open).map((m) => m._id));
      messageApi
        .getMessages(open)
        .then(({ messages }) => useMessageStore.getState().refresh(open, messages, known))
        .catch(() => {
          /* the next message or a reopen fills the gap */
        });
      const serverId = useServerStore.getState().currentServer?._id;
      if (serverId) {
        serverApi
          .getUnreadCounts(serverId)
          .then(({ unreadCounts }) => setUnreadCounts(unreadCounts))
          .catch(() => {});
      }
    };
    window.addEventListener(SOCKET_RECONNECTED_EVENT, onBack);
    return () => window.removeEventListener(SOCKET_RECONNECTED_EVENT, onBack);
  }, [setUnreadCounts]);

  // Server emoji from every server you're in, so <:name:id> renders anywhere (DMs included).
  useEffect(() => {
    if (servers.length) useEmojiStore.getState().loadServers(servers.map((s) => s._id));
  }, [servers]);

  useEffect(() => {
    const serverId = currentServer?._id;
    if (!serverId) {
      setChannelData([], []);
      setMembers([]);
      return;
    }

    // the last server's channels and people must not stand under this one's name while its own load
    const { categories: cats, uncategorizedChannels: uncat } = useServerStore.getState();
    if ([...uncat, ...cats.flatMap((c) => c.channels || [])].some((c) => String(c.serverId) !== serverId)) {
      setChannelData([], []);
      setMembers([]);
    }

    // answers that arrive after moving on to another server are dropped
    const left = () => useServerStore.getState().currentServer?._id !== serverId;
    const loadServerData = () => {
      const failed = () =>
        !left() &&
        toast.error("Couldn't load this server's channels and members.", {
          id: 'load-server-data',
          action: { label: 'Retry', onClick: loadServerData },
        });
      serverApi
        .getChannels(serverId)
        .then(({ categories, uncategorized }) => {
          if (left()) return;
          setChannelData(categories, uncategorized);
          setChannelsFor(serverId);
        })
        .catch(failed);
      serverApi
        .getUnreadCounts(serverId)
        .then(({ unreadCounts }) => !left() && setUnreadCounts(unreadCounts))
        .catch(() => {
          /* counts are a nicety; channels still work without them */
        });
      // First page (online people first) shows at once; the rest follow in the background so
      // the list, mentions and profiles cover everyone, not just the first 200.
      const PAGE = 500;
      const MAX = 10000;
      serverApi
        .getMembers(serverId, { limit: PAGE })
        .then(async ({ members, hasMore }) => {
          if (left()) return;
          setMembers(members);
          let all = members;
          while (hasMore && all.length < MAX) {
            if (left()) return;
            const next = await serverApi.getMembers(serverId, { limit: PAGE, offset: all.length });
            if (left()) return;
            const seen = new Set(all.map((a) => a._id));
            all = [...all, ...next.members.filter((m) => !seen.has(m._id))];
            hasMore = !!next.hasMore && next.members.length > 0;
            setMembers(all);
          }
        })
        .catch(failed);
    };
    loadServerData();
  }, [currentServer?._id, setChannelData, setMembers, setUnreadCounts]);

  // Restore state from URL on load / refresh
  useEffect(() => {
    // no DM on screen: new ones count as unread again
    if (effectiveServerId !== '@me' || !effectiveChannelId) useDMStore.getState().setCurrentConversation(null);
    if (!effectiveServerId) {
      setAppView('server');
      setCurrentServer(null);
      setCurrentChannel(null);
      setCurrentConversationId(null);
      setDMSubView('friends');
      setUrlRestored(true);
      return;
    }
    if (effectiveServerId === '@discover') {
      setAppView('discover');
      setCurrentServer(null);
      setCurrentChannel(null);
      setCurrentConversationId(null);
      setChannelSidebarOpen(false);
      setUrlRestored(true);
      return;
    }
    if (effectiveServerId === '@me') {
      setAppView('dm');
      setCurrentServer(null);
      setCurrentChannel(null);
      setCurrentConversationId(effectiveChannelId || null);
      setDMSubView(effectiveChannelId ? 'conversation' : onPlusPage ? 'plus' : 'friends');
      if (effectiveChannelId) {
        setCurrentConversationId(effectiveChannelId);
        const convs = useDMStore.getState().conversations;
        const conv = convs.find((c) => c._id === effectiveChannelId);
        if (conv) useDMStore.getState().setCurrentConversation(conv);
        else {
          dmApi
            .getConversations()
            .then(({ conversations: c }) => {
              useDMStore.getState().setConversations(c);
              const found = c.find((x) => x._id === effectiveChannelId);
              if (found) useDMStore.getState().setCurrentConversation(found);
            })
            .catch(() => navigate('/channels'));
        }
      }
      setUrlRestored(true);
      return;
    }
    // Answers for a server the person has already left are ignored.
    let cancelled = false;
    const openChannel = (allChannels: Channel[]) => {
      const ch = allChannels.find((c) => c._id === effectiveChannelId);
      if (ch && ch.type === 'text') {
        if (useServerStore.getState().currentChannel?._id !== ch._id) setCurrentChannel(ch);
      } else if (!ch) {
        // Not in the channel list: it may be a thread (a mention, push or link to a reply).
        // Open its channel with the thread beside it, on the linked reply if there is one.
        const focusId = new URLSearchParams(window.location.search).get('m') ?? undefined;
        // hold the URL sync until the thread is resolved, or it would rewrite the URL meanwhile
        setUrlRestored(false);
        threadApi
          .get(effectiveChannelId!)
          .then(({ thread }) => {
            if (cancelled) return;
            const parent = allChannels.find((c) => c._id === thread.parentId);
            if (!parent) throw new Error('no parent');
            useThreadStore.getState().openThread(thread._id, parent._id, focusId);
            navigate(`/channels/${effectiveServerId}/${parent._id}`, { replace: true });
          })
          .catch(() => {
            if (!cancelled) navigate(`/channels/${effectiveServerId}`);
          });
        return;
      }
      setUrlRestored(true);
    };

    // In-app navigation (clicking a server, then its first channel) lands here too; whatever the
    // store already holds for this server is used instead of being fetched again.
    const store = useServerStore.getState();
    const loaded = [...store.uncategorizedChannels, ...store.categories.flatMap((c) => c.channels || [])];
    const haveServer = store.currentServer?._id === effectiveServerId;
    const haveChannels = loaded.length > 0 && loaded.every((c) => String(c.serverId) === effectiveServerId);
    if (haveServer) {
      setAppView('server');
      setCurrentConversationId(null);
      if (!effectiveChannelId) {
        setUrlRestored(true);
        return;
      }
      if (haveChannels) {
        openChannel(loaded);
        return;
      }
    }

    const serverReady = haveServer
      ? Promise.resolve(store.currentServer!)
      : serverApi.getServer(effectiveServerId).then(({ server }) => {
          if (cancelled) return null;
          addServer(server);
          setCurrentServer(server);
          setAppView('server');
          setCurrentConversationId(null);
          return server;
        });

    serverReady
      .then((server) => {
        if (cancelled || !server) return;
        if (!effectiveChannelId) {
          setCurrentChannel(null);
          setUrlRestored(true);
          return;
        }
        return serverApi.getChannels(server._id).then(({ categories: cats, uncategorized }) => {
          if (cancelled) return;
          setChannelData(cats, uncategorized);
          openChannel([...uncategorized, ...cats.flatMap((c) => c.channels || [])]);
        });
      })
      .catch(() => {
        if (!cancelled) navigate('/channels');
      });
    return () => {
      cancelled = true;
    };
  }, [
    effectiveServerId,
    effectiveChannelId,
    onPlusPage,
    setCurrentServer,
    setCurrentChannel,
    setChannelData,
    addServer,
    navigate,
  ]);

  // Sync state to URL when user selects server/channel
  useEffect(() => {
    if (!urlRestored) return;
    let target: string;
    if (appView === 'discover') {
      target = '/channels/@discover';
    } else if (appView === 'dm') {
      target = currentConversationId ? `/channels/@me/${currentConversationId}` : '/channels/@me';
    } else if (!currentServer) {
      target = '/channels';
    } else if (currentChannel && String(currentChannel.serverId) !== currentServer._id) {
      return; // mid-switch: the new server is set, its channel not yet
    } else if (currentChannel?.type === 'text') {
      target = `/channels/${currentServer._id}/${currentChannel._id}`;
    } else {
      target = `/channels/${currentServer._id}`;
    }
    if (window.location.pathname !== target) {
      navigateRef.current(target, { replace: true });
    }
    // Only state changes write the URL. (navigate changes identity on every route change; with it
    // as a dependency, a link to another server was undone before that server's state arrived.)
  }, [urlRestored, appView, currentServer, currentChannel, currentConversationId]);

  // Opening a server lands in a channel, never on an empty pane: the last text channel
  // read in that server, else the first one. Remembered per server in localStorage.
  useEffect(() => {
    if (currentChannel?.type === 'text' && currentServer) {
      localStorage.setItem(`camp-last-channel:${currentServer._id}`, currentChannel._id);
    }
  }, [currentChannel?._id, currentChannel?.type, currentServer?._id]);

  useEffect(() => {
    if (!urlRestored || appView !== 'server' || !currentServer || currentChannel) return;
    const all = [...uncategorizedChannels, ...categories.flatMap((c) => c.channels || [])];
    const text = all.filter((c) => c.type === 'text' && c.serverId === currentServer._id);
    if (text.length === 0) return;
    const lastId = localStorage.getItem(`camp-last-channel:${currentServer._id}`);
    setCurrentChannel(text.find((c) => c._id === lastId) ?? text[0]);
  }, [urlRestored, appView, currentServer, currentChannel, categories, uncategorizedChannels, setCurrentChannel]);

  const loadRef = useRef<(channelId: string) => Promise<void>>(async () => {});
  const loadMessages = useCallback(
    async (channelId: string) => {
      setCurrentChannelId(channelId);

      // A list kept from before shows at once, then catches up: nothing reached it while you were
      // in another channel.
      const known = new Set(
        useMessageStore
          .getState()
          .getMessagesForChannel(channelId)
          .map((m) => m._id)
      );
      const stillOpen = () => useMessageStore.getState().currentChannelId === channelId;
      setLoading(!hasCachedMessages(channelId));
      try {
        const { messages } = await messageApi.getMessages(channelId);
        refresh(channelId, messages, known);
      } catch (error) {
        console.error('Failed to load messages:', error);
        if (stillOpen())
          toast.error("Couldn't load the latest messages.", {
            id: 'load-messages',
            action: { label: 'Retry', onClick: () => void loadRef.current(channelId) },
          });
      } finally {
        if (stillOpen()) setLoading(false);
      }
    },
    [refresh, setLoading, setCurrentChannelId, hasCachedMessages]
  );

  loadRef.current = loadMessages;

  useEffect(() => {
    if (!currentChannel) {
      setCurrentChannelId(null);
      return;
    }

    const channelId = currentChannel._id;
    // joined again automatically after a reconnect
    const leaveRoom = stayInRoom('joinChannel', channelId);

    loadMessages(channelId);

    // What you read while here is read: mark it again when you leave or put the tab away (it was
    // only marked on opening, so everything since came back as unread)
    const readHere = () => {
      if (currentChannel.type !== 'text' || !useAuthStore.getState().accessToken) return;
      if (useServerStore.getState().keepUnread === channelId) return;
      serverApi.markChannelRead(channelId).catch(() => {
        /* the unread mark is best-effort */
      });
    };
    const onHide = () => document.visibilityState === 'hidden' && readHere();
    document.addEventListener('visibilitychange', onHide);

    if (currentChannel.type === 'text') {
      useServerStore.setState({ keepUnread: null });
      serverApi
        .markChannelRead(channelId)
        .then((unread) => {
          useServerStore.getState().noteOpenedUnread(channelId, unread);
          window.dispatchEvent(new Event(INBOX_REFRESH_EVENT));
        })
        .catch(() => {
          /* the unread mark is best-effort */
        });
      clearUnread(channelId);
    }

    return () => {
      document.removeEventListener('visibilitychange', onHide);
      readHere();
      leaveRoom();
      getSocket()?.emit('leaveChannel', channelId);
    };
  }, [currentChannel?._id, loadMessages, clearUnread, setCurrentChannelId]);

  const selectSeq = useRef(0);
  const handleSelectServer = async (serverId: string) => {
    // Phones: picking a server shows its channel list first, like the Messages home
    if (!isTabletOrLarger) setChannelSidebarOpen(!!serverId);
    if (!serverId) {
      setAppView('dm');
      setCurrentServer(null);
      setCurrentChannel(null);
      setCurrentConversationId(null);
      setDMSubView('friends');
      clearMessages();
      navigate('/channels/@me');
      return;
    }

    setAppView('server');
    setCurrentChannel(null);
    setCurrentConversationId(null);
    clearMessages();

    // Optimistic: show new server and URL immediately so sync effect doesn't revert to old server
    const cached = servers.find((s) => s._id === serverId);
    if (cached) {
      setCurrentServer(cached);
    }
    navigate(`/channels/${serverId}`);

    const pick = ++selectSeq.current;
    try {
      const { server } = await serverApi.getServer(serverId);
      if (pick !== selectSeq.current) return; // another server was picked meanwhile
      addServer(server);
      setCurrentServer(server);
      if (window.location.pathname !== `/channels/${serverId}`) {
        navigate(`/channels/${serverId}`, { replace: true });
      }
    } catch (error) {
      if (pick !== selectSeq.current) return;
      console.error('Failed to load server:', error);
      // Busy server (429) or a blip: stay where we are; only a missing server sends you home.
      const status = (error as { response?: { status?: number } })?.response?.status;
      if (status === 403 || status === 404) {
        setCurrentServer(null);
        navigate('/channels');
      }
    }
  };

  const handleSelectConversation = async (conversationId: string) => {
    setCurrentConversationId(conversationId);
    setDMSubView('conversation');
    navigate(`/channels/@me/${conversationId}`);
    const conv = conversations.find((c) => c._id === conversationId);
    if (conv) {
      setCurrentConversation(conv);
    } else {
      try {
        const { conversations: convs } = await dmApi.getConversations();
        useDMStore.getState().setConversations(convs);
        const found = convs.find((c) => c._id === conversationId);
        if (found) setCurrentConversation(found);
      } catch {
        /* ignore */
      }
    }
  };

  const openDMHome = (view: 'friends' | 'plus') => {
    setDMSubView(view);
    setCurrentConversationId(null);
    setCurrentConversation(null);
    navigate('/channels/@me', { state: view === 'plus' ? { plus: true } : null });
  };
  const handleSelectFriends = () => openDMHome('friends');
  const handleSelectPlus = () => openDMHome('plus');

  // The app is a fixed frame: the page itself never scrolls (no stray page scrollbars on phones).
  useEffect(() => {
    document.documentElement.classList.add('app-shell');
    return () => document.documentElement.classList.remove('app-shell');
  }, []);

  // Escape closes whatever is layered on top: the logout dialog first, then any open drawer.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (showLogoutConfirm) return setShowLogoutConfirm(false);
      if (channelSidebarOpen) setChannelSidebarOpen(false);
      if (memberListOpen) setMemberListOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [showLogoutConfirm, channelSidebarOpen, memberListOpen]);

  // App-wide shortcuts (Settings › Keybinds): inbox, mark the server read, mic and sound
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (matches(e, 'inbox')) {
        e.preventDefault();
        const ui = useUIStore.getState();
        ui.setShowInbox(!ui.showInbox);
      } else if (matches(e, 'markServerRead') && useServerStore.getState().currentServer) {
        e.preventDefault();
        window.dispatchEvent(new Event(MARK_SERVER_READ_EVENT));
      } else if (matches(e, 'toggleMute') || matches(e, 'toggleDeafen')) {
        e.preventDefault();
        if (matches(e, 'toggleMute')) void toggleMute();
        else toggleDeafen();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const [membersVisible, setMembersVisible] = useState(() => localStorage.getItem('camp-members') !== 'hidden');
  const toggleMembers = () =>
    setMembersVisible((v) => {
      localStorage.setItem('camp-members', v ? 'hidden' : 'shown');
      return !v;
    });

  const handleLogout = async () => {
    // The next person to sign in here shouldn't get this account's pushes
    await disablePush().catch(() => {});
    disconnectSocket();
    try {
      const { authApi } = await import('../../services/api/auth.api');
      await authApi.logout();
    } catch {
      /* ignore */
    }
    authLogout();
  };

  const requestLogout = () => {
    setShowLogoutConfirm(true);
  };

  const handleSelectConv = (id: string) => {
    setMobileFriends(false);
    handleSelectConversation(id);
  };
  const backToMessages = () => {
    setMobileFriends(false);
    handleSelectFriends();
  };

  // Until the channels arrive (or the one about to open is picked), don't claim there are none
  const openingServer = currentServer
    ? channelsFor !== currentServer._id ||
      [...uncategorizedChannels, ...categories.flatMap((c) => c.channels || [])].some((c) => c.type === 'text')
    : !!effectiveServerId;

  return (
    <div className="flex h-dvh bg-bg overflow-hidden">
      <ConnectionStatus />
      <TermsGate onLogout={handleLogout} />
      <PlusOffer />
      <ShortcutSheet />
      <CampMenuHost />
      <WelcomeDialog />
      <ViewAsBanner />
      {/* Phones move the server rail into the drawers so the chat gets the full width */}
      {isTabletOrLarger && <ServerList onSelectServer={handleSelectServer} isHome={appView === 'dm'} />}

      {appView === 'discover' ? (
        isTabletOrLarger ? (
          <Suspense fallback={null}>
            <DiscoverPage onOpenServer={handleSelectServer} />
          </Suspense>
        ) : (
          <div className="flex-1 min-w-0 flex bg-rail">
            <ServerList onSelectServer={handleSelectServer} />
            <Suspense fallback={null}>
              <DiscoverPage onOpenServer={handleSelectServer} />
            </Suspense>
          </div>
        )
      ) : appView === 'server' ? (
        isDesktop ? (
          <>
            {/* Desktop: original 3-column layout */}
            <ChannelSidebar
              openingServer={openingServer}
              onLogout={requestLogout}
              onReopenVoicePanel={() => setVoicePanelMode('center')}
              callVisible={voiceConnected && voicePanelMode !== 'closed'}
            />
            <>
              {/* Center (wide) voice view like original (figure 1) */}
              {voiceConnected && voicePanelMode === 'center' ? (
                <div className="flex-1 flex min-w-0">
                  <Suspense fallback={null}>
                    <VoiceCallView
                      onOpenDM={(id: string) => navigate(`/channels/@me/${id}`)}
                      onMinimize={() => setVoicePanelMode('closed')}
                      onPopout={() => setVoicePanelMode('popout')}
                    />
                  </Suspense>
                </div>
              ) : (
                <>
                  <ChatArea
                    openingServer={openingServer}
                    onOpenDM={(id: string) => navigate(`/channels/@me/${id}`)}
                    membersOpen={membersVisible}
                    onToggleMembers={toggleMembers}
                  />
                  {currentServer && membersVisible && (
                    <MemberList onOpenDM={(id: string) => navigate(`/channels/@me/${id}`)} />
                  )}
                </>
              )}

              {/* Pop-out: the call in a small window that stays put while you browse */}
              {voiceConnected && voicePanelMode === 'popout' && (
                <Suspense fallback={null}>
                  <VoicePopout
                    onExpand={() => setVoicePanelMode('center')}
                    onClose={() => setVoicePanelMode('closed')}
                    onOpenDM={(id: string) => navigate(`/channels/@me/${id}`)}
                  />
                </Suspense>
              )}
            </>
          </>
        ) : (
          <>
            {/* Mobile/Tablet: overlay sidebars */}
            <div
              className={`fixed inset-0 z-40 transition-opacity duration-200 ${
                channelSidebarOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
              }`}
            >
              <div
                className="absolute inset-0 bg-black/60"
                onClick={() => setChannelSidebarOpen(false)}
                aria-hidden="true"
              />
              <div
                {...({ inert: channelSidebarOpen ? undefined : '' } as Record<string, string | undefined>)}
                className={`absolute ${isTabletOrLarger ? 'left-[72px] bg-surface' : 'inset-x-0 bg-rail'} top-0 bottom-0 flex z-50 shadow-[var(--shadow-pop)] transition-transform duration-200 ${
                  channelSidebarOpen ? 'translate-x-0' : '-translate-x-full'
                }`}
                role="navigation"
                aria-label="Channel list"
              >
                {!isTabletOrLarger && <ServerList onSelectServer={handleSelectServer} isHome={false} />}
                <ChannelSidebar
                  openingServer={openingServer}
                  onLogout={requestLogout}
                  onClose={() => setChannelSidebarOpen(false)}
                  onChannelSelect={() => setChannelSidebarOpen(false)}
                  onReopenVoicePanel={() => {
                    setVoicePanelMode('center');
                    setChannelSidebarOpen(false);
                  }}
                  callVisible={voiceConnected && voicePanelMode === 'center'}
                  fill={!isTabletOrLarger}
                />
              </div>
            </div>

            {voiceConnected && voicePanelMode === 'center' && (
              <div className="fixed inset-0 z-40 bg-bg flex" role="dialog" aria-label="Voice call">
                <Suspense fallback={null}>
                  <VoiceCallView
                    onOpenDM={(id: string) => navigate(`/channels/@me/${id}`)}
                    onMinimize={() => setVoicePanelMode('closed')}
                  />
                </Suspense>
              </div>
            )}

            <ChatArea
              openingServer={openingServer}
              onOpenDM={(id: string) => navigate(`/channels/@me/${id}`)}
              onOpenChannelSidebar={() => setChannelSidebarOpen(true)}
              onOpenMemberList={() => setMemberListOpen(true)}
              showChannelMenu
              showMemberMenu={!!currentServer}
            />

            {currentServer && (
              <div
                className={`fixed inset-0 z-40 transition-opacity duration-200 ${
                  memberListOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
                }`}
              >
                <div
                  className="absolute inset-0 bg-black/60"
                  onClick={() => setMemberListOpen(false)}
                  aria-hidden="true"
                />
                <div
                  {...({ inert: memberListOpen ? undefined : '' } as Record<string, string | undefined>)}
                  className={`absolute right-0 top-0 bottom-0 w-60 bg-surface z-50 shadow-[var(--shadow-pop)] transition-transform duration-200 ${
                    memberListOpen ? 'translate-x-0' : 'translate-x-full'
                  }`}
                  role="complementary"
                  aria-label="Member list"
                >
                  <MemberList
                    onOpenDM={(id: string) => navigate(`/channels/@me/${id}`)}
                    onClose={() => setMemberListOpen(false)}
                    showCloseButton
                  />
                </div>
              </div>
            )}
          </>
        )
      ) : isTabletOrLarger ? (
        <>
          {/* Desktop/Tablet: original DM layout */}
          <DMSidebar
            view={dmSubView}
            currentConversationId={currentConversationId}
            onSelectFriends={handleSelectFriends}
            onSelectPlus={handleSelectPlus}
            onSelectConversation={handleSelectConversation}
            onLogout={requestLogout}
          />
          {dmSubView === 'plus' ? (
            <Suspense fallback={null}>
              <PlusShowcase />
            </Suspense>
          ) : dmSubView === 'friends' ? (
            <FriendsPage onOpenDM={handleSelectConversation} />
          ) : currentConversationId ? (
            <DMChat conversationId={currentConversationId} />
          ) : (
            <div className="flex-1 flex flex-col bg-bg min-w-0">
              <div className="h-12 px-4 flex items-center gap-3 bg-surface shadow-[0_1px_0_var(--line)] relative z-[1] shrink-0">
                <span className="text-fg font-semibold text-[15px]">Direct messages</span>
                <div className="ml-auto">
                  <InboxButton />
                </div>
              </div>
              <div className="flex-1 relative overflow-hidden flex items-center justify-center bg-bg">
                <AmbientField contained />
                <div className="relative text-center px-6">
                  <h2 className="text-[26px] leading-tight font-bold tracking-[-0.02em] text-fg">
                    Pick a conversation
                  </h2>
                  <p className="mt-3 text-fg-3 text-[15px] max-w-[36ch] mx-auto">
                    Your direct messages are listed on the left. Start a new one from Friends.
                  </p>
                  <button type="button" onClick={handleSelectFriends} className="btn-primary mt-6">
                    Go to Friends
                  </button>
                </div>
              </div>
            </div>
          )}
        </>
      ) : (
        <>
          {/* Phones: Messages home (server rail + list), with Friends and each chat as their own screens */}
          {currentConversationId && dmSubView === 'conversation' ? (
            <DMChat conversationId={currentConversationId} onOpenDMSidebar={backToMessages} showMenuButton />
          ) : mobilePlus ? (
            <Suspense fallback={null}>
              <PlusShowcase onBack={() => setMobilePlus(false)} />
            </Suspense>
          ) : mobileFriends ? (
            <FriendsPage onOpenDM={handleSelectConv} onBack={() => setMobileFriends(false)} />
          ) : (
            <div className="flex-1 min-w-0 flex bg-rail">
              <ServerList onSelectServer={handleSelectServer} isHome />
              <DMSidebar
                fill
                view="dm"
                currentConversationId={null}
                onSelectFriends={() => setMobileFriends(true)}
                onSelectPlus={() => setMobilePlus(true)}
                onSelectConversation={handleSelectConv}
                onLogout={requestLogout}
              />
            </div>
          )}
        </>
      )}

      {showLogoutConfirm && (
        <div
          className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 px-4"
          onClick={() => setShowLogoutConfirm(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="logout-title"
            className="bg-surface rounded-xl shadow-[var(--shadow-pop)] w-full max-w-sm mx-4 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-6">
              <h3 id="logout-title" className="text-fg font-bold text-lg mb-2">
                Log Out
              </h3>
              <p className="text-fg-2 text-sm">Are you sure you want to log out from Camp on this device?</p>
            </div>
            <div className="bg-surface-2 px-6 py-4 flex gap-3 justify-end">
              <button
                type="button"
                onClick={() => setShowLogoutConfirm(false)}
                autoFocus
                className="btn-secondary text-sm"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  setShowLogoutConfirm(false);
                  await handleLogout();
                }}
                className="btn-danger text-sm"
              >
                Log Out
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
