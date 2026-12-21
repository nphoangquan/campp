import { useState } from 'react';
import { serverNotifyItem } from '../../utils/notifyMenu';
import { Plus, Compass, CheckCheck, UserPlus, Bell, BellOff, Settings, LogOut, Fingerprint } from '../ui/icons';
import { useLocation, useNavigate } from 'react-router-dom';
import { useServerStore } from '../../stores/useServerStore';
import { serverApi } from '../../services/api/server.api';
import CreateServerDialog from './CreateServerDialog';
import { getSocket } from '../../services/socket/socketService';
import { toast } from 'sonner';
import WelcomeScreen from './WelcomeScreen';
import { useServerSignals } from '../../hooks/useServerSignals';
import type { ServerData } from '../../types';
import { useDMStore } from '../../stores/useDMStore';
import { initials } from '../../utils/identity';
import { copyText, openContextMenu, type MenuSpec } from '../ui/CampMenu';
import { useAuthStore } from '../../stores/useAuthStore';
import { userApi } from '../../services/api/user.api';
import { SIGNALS_REFRESH_EVENT } from '../../hooks/useServerSignals';
import { INBOX_REFRESH_EVENT } from '../ui/InboxButton';
import { inviteUrl } from './InviteDialog';
import { LEAVE_SERVER_EVENT, OPEN_SERVER_SETTINGS_EVENT } from './ChannelSidebar';
import CampMark from '../ui/CampMark';

interface Props {
  onSelectServer: (serverId: string) => void;
  isHome?: boolean;
}

export default function ServerList({ onSelectServer, isHome }: Props) {
  const { servers, currentServer, addServer } = useServerStore();
  const navigate = useNavigate();
  const location = useLocation();
  const [showModal, setShowModal] = useState(false);
  const [welcomeServer, setWelcomeServer] = useState<ServerData | null>(null);
  const signals = useServerSignals(currentServer?._id);

  const extractInviteCode = (input: string): string => {
    const trimmed = input.trim();
    // Match patterns like: https://domain/invite/CODE or http://domain/invite/CODE
    const urlMatch = trimmed.match(/\/invite\/([a-zA-Z0-9]+)\/?$/);
    if (urlMatch) return urlMatch[1];
    // Otherwise treat entire input as the code
    return trimmed;
  };

  const handleJoin = async (input: string) => {
    if (!input.trim()) return;
    const code = extractInviteCode(input);
    if (!code) {
      toast.error('Paste an invite code or link first.');
      return;
    }
    try {
      const { server, alreadyMember } = await serverApi.joinByInvite(code);
      if (alreadyMember) {
        onSelectServer(server._id);
        setShowModal(false);
        toast.info('You are already a member of this server');
        return;
      }
      addServer(server);
      getSocket()?.emit('joinServer', server._id);
      onSelectServer(server._id);
      setShowModal(false);
      setWelcomeServer(server);
      toast.success('You joined the server');
    } catch {
      toast.error("That invite doesn't work. It may have expired; ask for a new one.");
    }
  };

  // Right-click a server on the rail
  const authUser = useAuthStore((s) => s.user);
  const setAuthUser = useAuthStore((s) => s.setUser);
  const serverMenu = (server: ServerData): MenuSpec => {
    const muted = !!authUser?.mutedServers?.includes(server._id);
    const isOwner = server.ownerId === authUser?._id;
    // Opens the server if needed; the sidebar acts only once this server is the open one
    const goThen = (eventName: string) => {
      if (currentServer?._id !== server._id) onSelectServer(server._id);
      window.dispatchEvent(new CustomEvent(eventName, { detail: { serverId: server._id } }));
    };
    const markRead = async () => {
      try {
        await serverApi.markServerRead(server._id);
        if (currentServer?._id === server._id) useServerStore.getState().setUnreadCounts({});
        window.dispatchEvent(new Event(SIGNALS_REFRESH_EVENT));
        window.dispatchEvent(new Event(INBOX_REFRESH_EVENT));
        toast.success(`${server.name} is all read`);
      } catch {
        toast.error("Couldn't mark it read. Try again.");
      }
    };
    const toggleMute = async () => {
      try {
        const { mutedServers } = await userApi.toggleMuteServer(server._id);
        if (authUser) setAuthUser({ ...authUser, mutedServers });
        toast.success(mutedServers.includes(server._id) ? `Muted ${server.name}` : `Unmuted ${server.name}`);
      } catch {
        toast.error("Couldn't change that. Try again.");
      }
    };
    const copyInvite = async () => {
      try {
        const { invite } = await serverApi.createInvite(server._id, 604800, 0);
        await copyText(inviteUrl(invite.code), 'Invite link');
      } catch {
        toast.error("Couldn't make an invite. Try again.");
      }
    };
    return {
      target: {
        title: server.name,
        subtitle: `${server.members?.length ?? 0} members${muted ? ' · muted' : ''}`,
        visual: (
          <span className="w-8 h-8 rounded-lg bg-surface overflow-hidden flex items-center justify-center text-[12px] font-semibold">
            {server.icon ? (
              <img src={server.icon} alt="" className="w-full h-full object-cover" />
            ) : (
              initials(server.name)
            )}
          </span>
        ),
      },
      quick: [
        { label: 'Mark as read', icon: CheckCheck, onSelect: markRead },
        { label: 'Copy invite link', icon: UserPlus, onSelect: copyInvite },
        {
          label: muted ? 'Unmute server' : 'Mute server',
          icon: muted ? Bell : BellOff,
          active: muted,
          onSelect: toggleMute,
        },
      ],
      items: [
        { label: 'Mark as read', icon: CheckCheck, onSelect: markRead },
        { label: 'Copy invite link', icon: UserPlus, onSelect: copyInvite },
        { label: muted ? 'Unmute server' : 'Mute server', icon: muted ? Bell : BellOff, onSelect: toggleMute },
        serverNotifyItem(server._id, server.name),
        'separator',
        { label: 'Server settings', icon: Settings, onSelect: () => goThen(OPEN_SERVER_SETTINGS_EVENT) },
        'separator',
        !isOwner && { label: 'Leave server', icon: LogOut, danger: true, onSelect: () => goThen(LEAVE_SERVER_EVENT) },
        { label: 'Copy server ID', icon: Fingerprint, dev: true, onSelect: () => copyText(server._id, 'Server ID') },
      ],
    };
  };

  // Unread DMs across conversations: the red count on the Direct messages button
  const dmUnread = useDMStore((st) => st.conversations.reduce((n, c) => n + (c.unreadCount ?? 0), 0));

  return (
    <>
      <nav
        aria-label="Servers"
        className="w-[72px] shrink-0 bg-rail flex flex-col items-center pt-3 pb-[var(--user-bar,76px)] gap-2 overflow-y-auto"
      >
        <RailItem label="Direct messages" active={!!isHome} mentions={dmUnread} onClick={() => onSelectServer('')}>
          <CampMark size={26} />
        </RailItem>

        <span aria-hidden="true" className="block w-6 h-px bg-line-strong my-1.5" />

        {servers.map((server) => {
          const active = currentServer?._id === server._id;
          const sig = active ? undefined : signals[server._id];
          return (
            <RailItem
              key={server._id}
              label={server.name}
              active={active}
              unread={!!sig?.unread}
              mentions={sig?.mentions ?? 0}
              onClick={() => onSelectServer(server._id)}
              onContextMenu={(e) => openContextMenu(e, serverMenu(server))}
            >
              {server.icon ? (
                <img src={server.icon} alt="" className="w-full h-full object-cover" />
              ) : (
                <span className="text-[15px] font-semibold tracking-tight">{initials(server.name)}</span>
              )}
            </RailItem>
          );
        })}

        <RailItem label="Create or join a server" onClick={() => setShowModal(true)} dashed>
          <Plus className="w-5 h-5" strokeWidth={1.75} />
        </RailItem>
        <RailItem
          label="Discover servers"
          active={location.pathname.startsWith('/channels/@discover')}
          onClick={() => navigate('/channels/@discover')}
          dashed
        >
          <Compass className="w-5 h-5" />
        </RailItem>
      </nav>

      {showModal && (
        <CreateServerDialog
          onClose={() => setShowModal(false)}
          onCreated={(server) => {
            addServer(server);
            getSocket()?.emit('joinServer', server._id);
            onSelectServer(server._id);
            setShowModal(false);
            toast.success(`${server.name} is ready. Invite people from its menu.`);
          }}
          onJoin={handleJoin}
        />
      )}

      {welcomeServer && <WelcomeScreen server={welcomeServer} onClose={() => setWelcomeServer(null)} />}
    </>
  );
}

interface RailItemProps {
  label: string;
  active?: boolean;
  unread?: boolean;
  mentions?: number;
  dashed?: boolean;
  onClick: () => void;
  onContextMenu?: (e: React.MouseEvent) => void;
  children: React.ReactNode;
}

/**
 * One server on the rail. The notch on the left carries state by shape:
 * a short notch for unread, a tall one for the open server. Mentions add a
 * red count chip.
 */
function RailItem({ label, active, unread, mentions = 0, dashed, onClick, onContextMenu, children }: RailItemProps) {
  return (
    <div className="group relative w-full flex justify-center">
      <span
        aria-hidden="true"
        className={`absolute left-0 top-1/2 -translate-y-1/2 w-[3px] bg-fg transition-[height,opacity] duration-200 ease-out ${
          active
            ? 'h-7 opacity-100'
            : unread
              ? 'h-2 opacity-100 group-hover:h-4'
              : 'h-0 opacity-0 group-hover:h-4 group-hover:opacity-60'
        }`}
      />
      <button
        type="button"
        onClick={onClick}
        onContextMenu={onContextMenu}
        aria-label={
          label +
          (mentions ? `, ${mentions} ${mentions === 1 ? 'mention' : 'mentions'}` : unread ? ', unread messages' : '')
        }
        aria-current={active ? 'page' : undefined}
        title={label}
        className={`relative w-11 h-11 flex items-center justify-center overflow-visible rounded-xl cursor-pointer transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-link focus-visible:ring-offset-2 focus-visible:ring-offset-rail ${
          active
            ? 'bg-primary text-on-primary'
            : dashed
              ? 'bg-surface/60 text-fg-3 hover:text-fg hover:bg-surface'
              : 'bg-surface text-fg hover:bg-surface-2 shadow-[var(--shadow-soft)]'
        }`}
      >
        <span className="w-full h-full flex items-center justify-center overflow-hidden rounded-xl">{children}</span>
        {mentions > 0 && (
          <span className="absolute -bottom-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full flex items-center justify-center bg-chip-red text-white text-[11px] font-semibold tabular-nums ring-2 ring-rail">
            {mentions > 99 ? '99+' : mentions}
          </span>
        )}
      </button>
    </div>
  );
}
