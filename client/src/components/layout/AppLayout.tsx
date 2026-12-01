import { useState, useEffect, useCallback, useRef } from 'react';
import { matches } from '../../utils/keybinds';
import { MARK_SERVER_READ_EVENT } from './hotkeyEvents';
import { showNotifyToast, type NotifyPayload } from '../ui/NotifyToast';
import ViewAsBanner from './ViewAsBanner';
import { formatClock } from '../../utils/appearance';
import WelcomeDialog from './WelcomeDialog';
import { inQuietHours } from '../../utils/quietHours';
import { playPing } from '../../utils/sounds';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import { Maximize2, Minimize2 } from '../ui/icons';
import ConnectionStatus from '../ui/ConnectionStatus';
import { INBOX_REFRESH_EVENT } from '../ui/InboxButton';
import ShortcutSheet from '../ui/ShortcutSheet';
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
import VoiceCallView from '@/components/voice/VoiceCallView';
import type { Channel, Message, DirectMessage } from '../../types';

type AppView = 'server' | 'dm' | 'discover';
type DMSubView = 'friends' | 'conversation';

import AmbientField from '../firstrun/AmbientField';
import { useActivityStore } from '../../stores/useActivityStore';
import { disablePush } from '../../services/push';
import { useThreadStore } from '../../stores/useThreadStore';
import { OPEN_EVENTS_EVENT } from '../../services/api/event.api';
import { threadApi } from '../../services/api/thread.api';
import DiscoverPage from './DiscoverPage';
import { CampMenuHost } from '../ui/CampMenu';
import { resyncPush } from '../../services/push';
import { OPEN_SERVER_SETTINGS_EVENT } from './ChannelSidebar';

export default function AppLayout() {
  const {
    serverId: urlServerId,
    channelId: urlChannelId,
    conversationId: urlConversationId,
  } = useParams<{ serverId?: string; channelId?: string; conversationId?: string }>();
  const navigate = useNavigate();
  const { pathname } = useLocation();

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
  const {
    setMessages,
    setCurrentChannelId,
    setHasMore,
    setLoading,
    clear: clearMessages,
    hasCachedMessages,
  } = useMessageStore();
  const { setCurrentConversation, conversations } = useDMStore();

  const isDesktop = useMediaQuery('(min-width: 1024px)');
  const isTabletOrLarger = useMediaQuery('(min-width: 768px)');
  const { showNotification, requestPermission } = useNotifications();

  const [appView, setAppView] = useState<AppView>('server');
  const [dmSubView, setDMSubView] = useState<DMSubView>('friends');
  const [currentConversationId, setCurrentConversationId] = useState<string | null>(null);
  const [urlRestored, setUrlRestored] = useState(false);
  const [channelSidebarOpen, setChannelSidebarOpen] = useState(false);
  const [memberListOpen, setMemberListOpen] = useState(false);
  // Phones: Friends is a screen of its own on top of the Messages home
  const [mobileFriends, setMobileFriends] = useState(false);
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  type VoicePanelMode = 'center' | 'dock' | 'bubble';
  const [voicePanelMode, setVoicePanelMode] = useState<VoicePanelMode>('bubble');

  const voiceConnected = useVoiceStore((s) => s.connected);
  const voiceChannelName = useVoiceStore((s) => s.channelName);

  const prevVoiceConnectedRef = useRef<boolean>(false);
  useEffect(() => {
    // When user joins a voice call, open in center (largest) first.
    // After that, user can dock/bubble manually.
    const prev = prevVoiceConnectedRef.current;
    if (!prev && voiceConnected) {
      setVoicePanelMode('center');
    }
    prevVoiceConnectedRef.current = voiceConnected;
  }, [voiceConnected]);

  // Auto-dock ONLY when user switches channels while in center mode.
  // This avoids immediately docking again when user manually expands on a text channel.
  const prevChannelIdRef = useRef<string | null>(null);
  const prevVoicePanelModeRef = useRef<VoicePanelMode>('bubble');
  useEffect(() => {
    const prevChannelId = prevChannelIdRef.current;
    const prevMode = prevVoicePanelModeRef.current;
    const nextChannelId = currentChannel?._id ?? null;

    const channelChanged = prevChannelId !== null && nextChannelId !== prevChannelId;
    if (voiceConnected && channelChanged && prevMode === 'center' && currentChannel?.type === 'text') {
      setVoicePanelMode('dock');
    }

    prevChannelIdRef.current = nextChannelId;
    prevVoicePanelModeRef.current = voicePanelMode;
  }, [voiceConnected, voicePanelMode, currentChannel?._id, currentChannel?.type]);

  useEffect(() => {
    const load = () =>
      serverApi
        .getMyServers()
        .then(({ servers }) => setServers(servers))
        .catch(() =>
          toast.error("Couldn't load your servers.", { id: 'load-servers', action: { label: 'Retry', onClick: load } })
        );
    load();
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
        if (isOwnMessage && tempMsg) {
          useMessageStore.getState().replaceOptimisticMessage(tempMsg._id, message);
        } else {
          useMessageStore.getState().addMessage(message);
        }
      } else if (message.channelId && serverStore.currentServer) {
        serverStore.incrementUnread(message.channelId);
        const allCh = [
          ...serverStore.uncategorizedChannels,
          ...serverStore.categories.flatMap((c) => c.channels || []),
        ];
        const where = allCh.find((c) => c._id === message.channelId);
        if (where && message.authorId._id !== authStore.user?._id) {
          useActivityStore.getState().push({
            kind: 'message',
            userId: message.authorId._id,
            name: (message.authorId as { displayName?: string }).displayName || 'Someone',
            place: where.name,
          });
        }
      }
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
          useActivityStore
            .getState()
            .push({ kind: isOff(status) ? 'offline' : 'online', userId, name: before.displayName || before.username });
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
      const sender = message.authorId;
      if (sender?._id && sender._id !== useAuthStore.getState().user?._id) {
        offerNotificationsRef.current(`${sender.displayName || 'Someone'} sent you a message.`);
      }
      if (message.conversationId === dmStore.currentConversation?._id) {
        dmStore.addMessage(message);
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
          return m?.displayName || m?.username || 'Someone';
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

    socket.on('sessionRevoked', () => {
      toast('This device was signed out from another device.');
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
      messageApi
        .getMessages(open)
        .then(({ messages }) => {
          for (const m of messages) useMessageStore.getState().addMessage(m);
        })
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

    const loadServerData = () => {
      const failed = () =>
        toast.error("Couldn't load this server's channels and members.", {
          id: 'load-server-data',
          action: { label: 'Retry', onClick: loadServerData },
        });
      serverApi
        .getChannels(serverId)
        .then(({ categories, uncategorized }) => setChannelData(categories, uncategorized))
        .catch(failed);
      serverApi
        .getUnreadCounts(serverId)
        .then(({ unreadCounts }) => setUnreadCounts(unreadCounts))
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
          setMembers(members);
          let all = members;
          while (hasMore && all.length < MAX) {
            if (useServerStore.getState().currentServer?._id !== serverId) return;
            const next = await serverApi.getMembers(serverId, { limit: PAGE, offset: all.length });
            if (useServerStore.getState().currentServer?._id !== serverId) return;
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
      setDMSubView(effectiveChannelId ? 'conversation' : 'friends');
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
  }, [effectiveServerId, effectiveChannelId, setCurrentServer, setCurrentChannel, setChannelData, addServer, navigate]);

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

  const loadMessages = useCallback(
    async (channelId: string) => {
      setCurrentChannelId(channelId);

      if (hasCachedMessages(channelId)) {
        setLoading(false);
        return;
      }

      setLoading(true);
      try {
        const { messages } = await messageApi.getMessages(channelId);
        setMessages(channelId, messages, messages.length >= 50);
      } catch (error) {
        console.error('Failed to load messages:', error);
      } finally {
        setLoading(false);
      }
    },
    [setMessages, setHasMore, setLoading, setCurrentChannelId, hasCachedMessages]
  );

  useEffect(() => {
    if (!currentChannel) {
      setCurrentChannelId(null);
      return;
    }

    const channelId = currentChannel._id;
    // joined again automatically after a reconnect
    const leaveRoom = stayInRoom('joinChannel', channelId);

    loadMessages(channelId);

    if (currentChannel.type === 'text') {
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

  const handleSelectFriends = () => {
    setDMSubView('friends');
    setCurrentConversationId(null);
    setCurrentConversation(null);
    navigate('/channels/@me');
  };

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
      } else if ((matches(e, 'toggleMute') || matches(e, 'toggleDeafen')) && useVoiceStore.getState().connected) {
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

  return (
    <div className="flex h-dvh bg-bg overflow-hidden">
      <ConnectionStatus />
      <ShortcutSheet />
      <CampMenuHost />
      <WelcomeDialog />
      <ViewAsBanner />
      {/* Phones move the server rail into the drawers so the chat gets the full width */}
      {isTabletOrLarger && <ServerList onSelectServer={handleSelectServer} isHome={appView === 'dm'} />}

      {appView === 'discover' ? (
        isTabletOrLarger ? (
          <DiscoverPage onOpenServer={handleSelectServer} />
        ) : (
          <div className="flex-1 min-w-0 flex bg-rail">
            <ServerList onSelectServer={handleSelectServer} />
            <DiscoverPage onOpenServer={handleSelectServer} />
          </div>
        )
      ) : appView === 'server' ? (
        isDesktop ? (
          <>
            {/* Desktop: original 3-column layout */}
            <ChannelSidebar
              onLogout={requestLogout}
              onReopenVoicePanel={() => setVoicePanelMode('center')}
              callVisible={voiceConnected && voicePanelMode !== 'bubble'}
            />
            <>
              {/* Center (wide) voice view like original (figure 1) */}
              {voiceConnected && voicePanelMode === 'center' ? (
                <div className="flex-1 flex min-w-0">
                  <VoiceCallView
                    onOpenDM={(id: string) => navigate(`/channels/@me/${id}`)}
                    onMinimize={() => setVoicePanelMode('dock')}
                  />
                </div>
              ) : (
                <>
                  <ChatArea
                    onOpenDM={(id: string) => navigate(`/channels/@me/${id}`)}
                    membersOpen={membersVisible}
                    onToggleMembers={toggleMembers}
                  />
                  {currentServer && membersVisible && (
                    <MemberList onOpenDM={(id: string) => navigate(`/channels/@me/${id}`)} />
                  )}
                </>
              )}

              {/* Voice call dock: keep call running while navigating text channels/servers */}
              {voiceConnected && voicePanelMode !== 'center' && (
                <div
                  className="fixed z-30"
                  style={{
                    right: currentServer && membersVisible ? 256 : 16,
                    bottom: voicePanelMode === 'dock' ? 92 : 16,
                  }}
                >
                  {/* Bubble (small) */}
                  {voicePanelMode === 'bubble' && (
                    <button
                      type="button"
                      onClick={() => setVoicePanelMode('center')}
                      className="pop h-10 pl-3 pr-4 rounded-full text-fg hover:bg-surface-2 cursor-pointer flex items-center gap-2 transition-colors"
                      title="Open the call"
                    >
                      <span className="w-2 h-2 rounded-full bg-online" aria-hidden="true" />
                      <span className="text-sm font-semibold truncate max-w-[220px]">
                        {voiceChannelName || 'Voice channel'}
                      </span>
                      <Maximize2 className="w-3.5 h-3.5 text-fg-3" />
                    </button>
                  )}

                  {/* Dock (corner) */}
                  {voicePanelMode === 'dock' && (
                    <div className="pop w-[340px] h-[204px] rounded-xl overflow-hidden">
                      <div className="h-10 pl-3 pr-1.5 flex items-center justify-between bg-surface shadow-[0_1px_0_var(--line)] relative z-[2]">
                        <div className="flex items-center gap-2 text-sm min-w-0">
                          <span className="w-2 h-2 rounded-full bg-online shrink-0" aria-hidden="true" />
                          <span className="text-fg font-semibold truncate">{voiceChannelName || 'Voice channel'}</span>
                        </div>
                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            onClick={() => setVoicePanelMode('center')}
                            aria-label="Expand call"
                            title="Expand"
                            className="w-8 h-8 rounded-lg flex items-center justify-center text-fg-3 hover:text-fg hover:bg-surface-2 cursor-pointer"
                          >
                            <Maximize2 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setVoicePanelMode('bubble')}
                            aria-label="Shrink to a pill"
                            title="Shrink"
                            className="w-8 h-8 rounded-lg flex items-center justify-center text-fg-3 hover:text-fg hover:bg-surface-2 cursor-pointer"
                          >
                            <Minimize2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                      <div className="h-[164px] flex">
                        <VoiceCallView compact onOpenDM={(id: string) => navigate(`/channels/@me/${id}`)} />
                      </div>
                    </div>
                  )}
                </div>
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
                <VoiceCallView
                  onOpenDM={(id: string) => navigate(`/channels/@me/${id}`)}
                  onMinimize={() => setVoicePanelMode('bubble')}
                />
              </div>
            )}

            <ChatArea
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
            onSelectConversation={handleSelectConversation}
            onLogout={requestLogout}
          />
          {dmSubView === 'friends' ? (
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
