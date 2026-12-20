import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { isPictureValue } from '../../utils/picture';
import { createPortal } from 'react-dom';
import { MessageSquare, UserPlus, X, Pencil, Check, Crown, Ban } from './icons';
import { useAuthStore } from '../../stores/useAuthStore';
import { useUIStore } from '../../stores/useUIStore';
import { useDMStore } from '../../stores/useDMStore';
import { dmApi } from '../../services/api/dm.api';
import { friendApi } from '../../services/api/friend.api';
import { toast } from 'sonner';
import type { User } from '../../types';
import { avatarStyle, identityColor, isDeletedUser, nameStyle } from '../../utils/identity';
import { useServerStore } from '../../stores/useServerStore';
import { rolesFor } from '../../hooks/usePermissions';
import type { Role } from '../../types';
import StatusDot from './StatusDot';
import { useServerNames } from '../../hooks/useServerNames';
import { safetyApi } from '../../services/api/safety.api';
import { userApi } from '../../services/api/user.api';
import { isPlus } from '../../utils/plus';
import { PlusBadge } from './PlusMark';

const POPUP_WIDTH = 340;
const GAP = 16;
const BANNER_HEIGHT = 112;

const STATUS_LABEL: Record<string, string> = {
  online: 'Online',
  idle: 'Idle',
  dnd: 'Do not disturb',
  offline: 'Offline',
  invisible: 'Offline',
};

export function bannerStyle(user: User): React.CSSProperties {
  const b = user.banner;
  if (isPictureValue(b)) {
    return { backgroundImage: `url(${b})`, backgroundSize: 'cover', backgroundPosition: 'center' };
  }
  if (b) return { backgroundColor: b };
  // No banner: a quiet wash of the person's own identity colour.
  const c = identityColor(user._id);
  return {
    background: `linear-gradient(135deg, color-mix(in oklab, ${c} 72%, var(--surface)) 0%, color-mix(in oklab, ${c} 46%, var(--surface)) 100%)`,
  };
}

export interface ProfileAnchor {
  x: number;
  y: number;
  /** The row or name the card belongs to; the card sits beside it, Discord-style. */
  rect?: { left: number; right: number; top: number; bottom: number };
}

/** Anchor a profile card to the element that opened it (or its closest [data-profile-anchor]). */
export function profileAnchor(e: React.MouseEvent): ProfileAnchor {
  const t = e.currentTarget as HTMLElement;
  const el = (t.closest('[data-profile-anchor]') as HTMLElement | null) ?? t;
  const r = el.getBoundingClientRect();
  return { x: e.clientX, y: e.clientY, rect: { left: r.left, right: r.right, top: r.top, bottom: r.bottom } };
}

interface Props {
  user: User;
  position?: ProfileAnchor;
  onClose: () => void;
  onOpenDM?: (conversationId: string) => void;
  onAddFriend?: () => void;
  isServerOwner?: boolean;
}

export default function UserProfilePopup({ user, position, onClose, onOpenDM, onAddFriend, isServerOwner }: Props) {
  const currentUser = useAuthStore((s) => s.user);
  const nameOf = useServerNames();
  const shownName = nameOf(user);
  const hasNickname = shownName !== user.displayName;
  const setShowUserSettings = useUIStore((s) => s.setShowUserSettings);
  const { friends, outgoing, setConversations, setCurrentConversation, setFriends } = useDMStore();
  const popupRef = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  const [busy, setBusy] = useState(false);

  const isSelf = currentUser?._id === user._id;
  const deleted = isDeletedUser(user);
  const isFriend = friends.some((f) => f._id === user._id);
  const isPending = outgoing.some((f) => f._id === user._id);

  // Camp Plus badge: your own from your account, anyone else's asked for when the card opens
  const [otherPlus, setOtherPlus] = useState(false);
  useEffect(() => {
    if (isSelf || deleted) return;
    let alive = true;
    userApi
      .badges(user._id)
      .then((b) => alive && setOtherPlus(b.plus))
      .catch(() => {
        /* no badge then */
      });
    return () => {
      alive = false;
    };
  }, [user._id, isSelf, deleted]);
  const plus = isSelf ? isPlus(currentUser) : otherPlus;

  // Roles this person holds in the open server, highest first (Member is implied and left out).
  const currentServer = useServerStore((st) => st.currentServer);
  const [roles, setRoles] = useState<Role[]>([]);
  useEffect(() => {
    let alive = true;
    const sm = currentServer?.members.find((m) => m.userId === user._id);
    if (!currentServer || !sm) {
      setRoles([]);
      return;
    }
    rolesFor(currentServer._id).then((all) => {
      if (!alive) return;
      const held = all.filter((r) =>
        r.isSystemRole ? r.type === sm.role && r.type !== 'member' : (sm.customRoleIds ?? []).includes(r._id)
      );
      setRoles(held.sort((a, b) => (b.position ?? 0) - (a.position ?? 0)));
    });
    return () => {
      alive = false;
    };
  }, [currentServer, user._id]);

  // Sit beside the anchor row, top-aligned with it: to its left when the anchor is on the right
  // half of the screen (member list), to its right otherwise (chat). Always inside the viewport.
  // Sit beside the anchor, top-aligned with it, and stay fully on screen. The card grows after it
  // opens (roles load in), so it is re-placed whenever its height changes.
  useLayoutEffect(() => {
    const el = popupRef.current;
    const place = () => {
      const h = el?.offsetHeight ?? 320;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const r = position?.rect ?? {
        left: position?.x ?? vw - 260,
        right: position?.x ?? vw - 260,
        top: position?.y ?? 80,
        bottom: position?.y ?? 80,
      };
      let left = r.left > vw / 2 ? r.left - POPUP_WIDTH - GAP : r.right + GAP;
      left = Math.max(8, Math.min(left, vw - POPUP_WIDTH - 8));
      const top = Math.max(8, Math.min(r.top, vh - h - 8));
      setPlace((prev) => (prev && prev.left === left && prev.top === top ? prev : { left, top }));
    };
    place();
    const ro = el ? new ResizeObserver(place) : null;
    if (el) ro!.observe(el);
    window.addEventListener('resize', place);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', place);
    };
  }, [position?.x, position?.y, position?.rect?.top, position?.rect?.left]);

  // Focus moves into the card when it opens and returns to whatever opened it when it closes.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    popupRef.current?.focus();
    return () => {
      if (opener && document.contains(opener)) opener.focus();
    };
  }, []);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (popupRef.current && !popupRef.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  const handleMessage = async () => {
    if (isSelf || busy) return;
    setBusy(true);
    try {
      const { conversation } = await dmApi.getOrCreateConversation(user._id);
      const { conversations } = await dmApi.getConversations();
      setConversations(conversations);
      setCurrentConversation(conversation);
      onOpenDM?.(conversation._id);
      onClose();
    } catch {
      toast.error("Couldn't open the conversation. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const handleAddFriend = async () => {
    if (isSelf || isFriend || busy) return;
    setBusy(true);
    try {
      await friendApi.sendRequestByUsername(user.username);
      toast.success(`Friend request sent to ${user.displayName}`);
      const data = await friendApi.getFriends();
      setFriends(data.friends, data.incoming, data.outgoing);
      onAddFriend?.();
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error || "Couldn't send the request.";
      toast.error(msg);
    } finally {
      setBusy(false);
    }
  };

  const memberSince = user.createdAt
    ? new Date(user.createdAt).toLocaleDateString(undefined, { month: 'short', year: 'numeric' })
    : null;
  const status = user.status === 'invisible' ? 'offline' : user.status;

  const isBlocked = !!currentUser?.blockedUsers?.includes(user._id);
  const toggleBlock = async () => {
    try {
      if (isBlocked) {
        await safetyApi.unblock(user._id);
        toast.success(`Unblocked ${user.displayName}`);
      } else {
        // No confirm step: blocking is quiet and fully undoable
        await safetyApi.block(user._id);
        toast.success(`Blocked ${user.displayName}. Their messages are hidden and they can't DM you.`, {
          action: { label: 'Undo', onClick: () => void safetyApi.unblock(user._id) },
        });
      }
      onClose();
    } catch {
      toast.error("Couldn't change that. Try again.");
    }
  };

  return createPortal(
    <div
      ref={popupRef}
      role="dialog"
      tabIndex={-1}
      aria-label={`${user.displayName}'s profile`}
      className="pop fixed z-50 rounded-lg overflow-hidden flex flex-col animate-[pop-in_140ms_ease-out] motion-reduce:animate-none"
      style={{
        left: place?.left ?? -9999,
        top: place?.top ?? 0,
        width: POPUP_WIDTH,
        maxHeight: 'calc(100vh - 16px)',
      }}
    >
      <div className="relative shrink-0" style={{ ...bannerStyle(user), height: BANNER_HEIGHT }}>
        <button
          onClick={onClose}
          aria-label="Close profile"
          className="absolute top-3 right-3 w-8 h-8 rounded-full bg-black/35 backdrop-blur-sm text-white hover:bg-black/55 flex items-center justify-center cursor-pointer transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="px-4 -mt-12">
        <span className="relative inline-block">
          <span
            style={avatarStyle(user._id)}
            className="w-[84px] h-[84px] rounded-full flex items-center justify-center overflow-hidden ring-[6px] ring-[var(--pop-bg)]"
          >
            {user.avatar ? (
              <img src={user.avatar} alt="" className="w-full h-full object-cover" />
            ) : (
              <span className="text-[30px] font-bold">{user.displayName?.charAt(0).toUpperCase() || '?'}</span>
            )}
          </span>
          <StatusDot status={status} ringClass="ring-[var(--pop-bg)]" size={18} className="absolute bottom-1 right-1" />
        </span>
      </div>

      <div className="flex-1 overflow-y-auto px-4 pt-3 pb-4">
        {/* a long name takes the whole line and the chips go under it, instead of squeezing it */}
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <h3
            title={shownName}
            style={nameStyle(user._id)}
            className="max-w-full font-bold text-[20px] leading-tight tracking-[-0.01em] truncate"
          >
            {shownName}
          </h3>
          {plus && <PlusBadge />}
          {isServerOwner && (
            <span
              title="Server owner"
              className="shrink-0 inline-flex items-center gap-1 h-6 px-2 rounded-md bg-[color-mix(in_oklab,var(--color-unread)_22%,transparent)] text-fg text-[11px] font-semibold"
            >
              <Crown className="w-3 h-3" />
              Owner
            </span>
          )}
        </div>
        <p className="text-fg-2 text-sm mt-1 truncate">
          {deleted ? (
            'This account was deleted.'
          ) : (
            <>
              {hasNickname && <span className="text-fg">{user.displayName} · </span>}@{user.username}
            </>
          )}
        </p>

        {user.activityStatus && (
          <p className="mt-3 text-fg-2 text-sm leading-snug break-words">{user.activityStatus}</p>
        )}

        {roles.length > 0 && (
          <div className="mt-4">
            <p className="text-[11px] font-semibold text-fg-3 uppercase tracking-[0.08em] mb-1.5">Roles</p>
            <ul className="flex flex-wrap gap-1.5" aria-label="Roles">
              {roles.map((r) => (
                <li
                  key={r._id}
                  className="inline-flex items-center gap-1.5 h-6 px-2 rounded-md bg-surface-2 text-[13px] font-medium text-fg"
                >
                  <span
                    aria-hidden="true"
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: r.color }}
                  />
                  {r.name}
                </li>
              ))}
            </ul>
          </div>
        )}

        <dl className="mt-4 rounded-lg bg-surface-2 px-3.5 py-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 text-sm">
          <dt className="text-fg-3">Status</dt>
          <dd className="text-fg-2 flex items-center gap-1.5 justify-self-end">
            <StatusDot status={status} ringClass="ring-surface-2" className="w-2.5 h-2.5" />
            {STATUS_LABEL[status] ?? 'Offline'}
          </dd>
          {memberSince && (
            <>
              <dt className="text-fg-3">Member since</dt>
              <dd className="text-fg-2 justify-self-end tabular-nums">{memberSince}</dd>
            </>
          )}
        </dl>

        <div className={`mt-4 flex gap-2 ${deleted ? 'hidden' : ''}`}>
          {isSelf ? (
            <button
              onClick={() => {
                setShowUserSettings(true);
                onClose();
              }}
              className="flex-1 h-10 inline-flex items-center justify-center gap-2 rounded-lg bg-fg text-bg font-semibold text-sm hover:opacity-90 active:scale-[0.98] cursor-pointer transition"
            >
              <Pencil className="w-4 h-4" />
              Edit profile
            </button>
          ) : (
            <>
              <button
                onClick={handleMessage}
                disabled={busy}
                className="flex-1 h-10 inline-flex items-center justify-center gap-2 rounded-lg bg-fg text-bg font-semibold text-sm hover:opacity-90 active:scale-[0.98] cursor-pointer transition disabled:opacity-60"
              >
                <MessageSquare className="w-4 h-4" />
                Message
              </button>
              {isFriend ? (
                <span
                  title="You're friends"
                  className="h-10 px-3.5 inline-flex items-center gap-1.5 rounded-lg bg-surface-2 text-fg-3 text-sm font-medium"
                >
                  <Check className="w-4 h-4" />
                  Friends
                </span>
              ) : (
                <button
                  onClick={handleAddFriend}
                  disabled={busy || isPending}
                  aria-label={isPending ? 'Friend request pending' : 'Add friend'}
                  title={isPending ? 'Request sent' : 'Add friend'}
                  className="h-10 w-10 inline-flex items-center justify-center rounded-lg bg-surface-2 text-fg-2 hover:bg-raised hover:text-fg cursor-pointer transition-colors disabled:cursor-default disabled:text-fg-4 disabled:hover:bg-surface-2"
                >
                  {isPending ? <Check className="w-4 h-4" /> : <UserPlus className="w-4 h-4" />}
                </button>
              )}
              <button
                onClick={toggleBlock}
                disabled={busy}
                aria-label={isBlocked ? `Unblock ${user.displayName}` : `Block ${user.displayName}`}
                title={isBlocked ? 'Unblock' : 'Block'}
                className={`h-10 w-10 inline-flex items-center justify-center rounded-lg cursor-pointer transition-colors disabled:opacity-60 ${
                  isBlocked
                    ? 'bg-[var(--mention-tint)] text-mention'
                    : 'bg-surface-2 text-fg-3 hover:bg-raised hover:text-mention'
                }`}
              >
                <Ban className="w-4 h-4" />
              </button>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
