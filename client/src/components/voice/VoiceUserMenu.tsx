import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, Volume2 } from '../ui/icons';
import { useVoiceStore } from '../../stores/useVoiceStore';
import { useServerStore } from '../../stores/useServerStore';
import { usePermissions } from '../../hooks/usePermissions';
import {
  leaveVoiceChannel,
  moderateVoice,
  setLocalMute,
  setUserVolume,
  toggleDeafen,
  toggleMute,
} from '../../services/voice/webrtcService';
import { useAuthStore } from '../../stores/useAuthStore';
import { useUIStore } from '../../stores/useUIStore';
import { Permissions } from '../../types';

export interface VoiceUserMenuTarget {
  userId: string;
  displayName: string;
  /** The voice channel they're in */
  channelId: string;
  x: number;
  y: number;
  /** open upward from y (for something at the foot of the screen) */
  above?: boolean;
}

/**
 * Right-click on someone in voice, like Discord: their volume and a mute just for you, then
 * (with the permissions, on people ranked below you; the server checks) server mute, server
 * deafen, move to another voice channel and disconnect.
 */
export default function VoiceUserMenu({ target, onClose }: { target: VoiceUserMenuTarget; onClose: () => void }) {
  const isMe = useAuthStore((s) => s.user?._id === target.userId);
  return isMe ? <SelfMenu target={target} onClose={onClose} /> : <OtherMenu target={target} onClose={onClose} />;
}

/** Clicks outside or Escape close a menu; it stays on screen once its size is known */
function useMenuFrame({ x, y, above }: VoiceUserMenuTarget, onClose: () => void, deps: unknown[] = []) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });
  useEffect(() => {
    const away = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && onClose();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({
      left: Math.max(8, Math.min(x, window.innerWidth - r.width - 8)),
      top: Math.max(8, Math.min(above ? y - r.height : y, window.innerHeight - r.height - 8)),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [x, y, above, ...deps]);
  return { ref, pos };
}

/** Right-click on yourself: your own mute and deafen, voice settings, leave. */
function SelfMenu({ target, onClose }: { target: VoiceUserMenuTarget; onClose: () => void }) {
  const muted = useVoiceStore((s) => s.muted);
  const deafened = useVoiceStore((s) => s.deafened);
  const suppressed = useVoiceStore((s) => s.suppressed);
  const { ref, pos } = useMenuFrame(target, onClose);
  return createPortal(
    <div
      ref={ref}
      role="menu"
      aria-label="You in voice"
      className="pop fixed z-[100] w-60 p-1.5 rounded-xl animate-[pop-in_140ms_ease-out] motion-reduce:animate-none"
      style={pos}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
    >
      <p className="px-2.5 pt-1.5 pb-1 text-fg text-[13px] font-semibold truncate">{target.displayName}</p>
      <Toggle
        on={muted}
        disabled={suppressed}
        onClick={() => void toggleMute()}
        hint={suppressed ? 'Not allowed here' : undefined}
      >
        Mute
      </Toggle>
      <Toggle on={deafened} onClick={toggleDeafen}>
        Deafen
      </Toggle>
      <div role="separator" className="mx-2 my-1 h-px bg-line" />
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onClose();
          useUIStore.getState().setShowUserSettings(true, 'voice');
        }}
        className="w-full flex items-center px-2.5 h-[34px] rounded-lg text-[13.5px] text-left text-fg-2 hover:text-fg hover:bg-surface-2 cursor-pointer focus:outline-none focus-visible:bg-surface-2"
      >
        Voice & Video settings
      </button>
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onClose();
          leaveVoiceChannel();
        }}
        className="w-full flex items-center px-2.5 h-[34px] rounded-lg text-[13.5px] text-left text-mention hover:bg-mention hover:text-white cursor-pointer focus:outline-none focus-visible:bg-mention focus-visible:text-white"
      >
        Disconnect
      </button>
    </div>,
    document.body
  );
}

function OtherMenu({ target, onClose }: { target: VoiceUserMenuTarget; onClose: () => void }) {
  const { userId, displayName, channelId } = target;
  const volume = useVoiceStore((s) => s.userVolumes[userId] ?? 1);
  const localMuted = useVoiceStore((s) => !!s.localMutes[userId]);
  const state = useVoiceStore((s) => s.voiceStates[channelId]?.find((u) => u.userId === userId));
  const server = useServerStore((s) => s.currentServer);
  // the sidebar's channel list: kept current when channels or their permissions change
  const uncategorized = useServerStore((s) => s.uncategorizedChannels);
  const categories = useServerStore((s) => s.categories);
  const allChannels = [...uncategorized, ...categories.flatMap((c) => c.channels ?? [])];
  const perms = usePermissions();
  const [busy, setBusy] = useState(false);

  const channel = allChannels.find((c) => c._id === channelId);
  // in a call in another server: what you may do here says nothing about there
  const can = channel ? perms.inChannel(channel) : () => false;
  const isOwner = server?.ownerId === userId;
  const canMute = !isOwner && can(Permissions.MUTE_MEMBERS);
  const canDeafen = !isOwner && can(Permissions.DEAFEN_MEMBERS);
  const canMove = !isOwner && can(Permissions.MOVE_MEMBERS);
  const otherRooms = canMove
    ? allChannels.filter(
        (c) => c.type === 'voice' && c._id !== channelId && perms.inChannel(c)(Permissions.MOVE_MEMBERS)
      )
    : [];

  const { ref, pos } = useMenuFrame(target, onClose, [canMove, otherRooms.length]);

  const act = async (action: Parameters<typeof moderateVoice>[1], to?: string) => {
    setBusy(true);
    const ok = await moderateVoice(userId, action, to);
    setBusy(false);
    if (ok && (action === 'disconnect' || action === 'move')) onClose();
  };

  return createPortal(
    <div
      ref={ref}
      role="menu"
      aria-label={`${displayName} in voice`}
      className="pop fixed z-[100] w-72 p-1.5 rounded-xl animate-[pop-in_140ms_ease-out] motion-reduce:animate-none"
      style={pos}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="px-2.5 pt-1.5 pb-2">
        <div className="flex items-baseline justify-between gap-2 mb-1.5">
          <label htmlFor={`vol-${userId}`} className="text-fg text-[13px] font-semibold truncate" title={displayName}>
            {displayName}
          </label>
          <span className="text-fg-3 text-xs tabular-nums shrink-0">
            {localMuted ? 'Muted' : `${Math.round(volume * 100)}%`}
          </span>
        </div>
        <input
          id={`vol-${userId}`}
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={volume}
          disabled={localMuted}
          onChange={(e) => setUserVolume(userId, parseFloat(e.target.value))}
          className="w-full cursor-pointer accent-[var(--fg)] disabled:opacity-40 disabled:cursor-default"
          aria-label="User volume"
          autoFocus
        />
      </div>
      <Toggle on={localMuted} onClick={() => setLocalMute(userId, !localMuted)} hint="Only for you">
        Mute
      </Toggle>

      {(canMute || canDeafen || canMove) && (
        <>
          <div role="separator" className="mx-2 my-1 h-px bg-line" />
          <p className="px-2.5 pt-1 pb-1 text-[10.5px] font-bold uppercase tracking-[0.08em] text-fg-4">Moderation</p>
        </>
      )}
      {canMute && (
        <Toggle
          on={!!state?.serverMuted}
          disabled={busy}
          onClick={() => void act(state?.serverMuted ? 'unmute' : 'mute')}
          hint="For everyone"
        >
          Server mute
        </Toggle>
      )}
      {canDeafen && (
        <Toggle
          on={!!state?.serverDeafened}
          disabled={busy}
          onClick={() => void act(state?.serverDeafened ? 'undeafen' : 'deafen')}
          hint="They hear nothing"
        >
          Server deafen
        </Toggle>
      )}
      {otherRooms.length > 0 && (
        <>
          <p className="px-2.5 pt-2 pb-1 text-[10.5px] font-bold uppercase tracking-[0.08em] text-fg-4">Move to</p>
          <div className="max-h-40 overflow-y-auto">
            {otherRooms.map((c) => (
              <button
                key={c._id}
                type="button"
                role="menuitem"
                disabled={busy}
                onClick={() => void act('move', c._id)}
                className="w-full flex items-center gap-2.5 px-2.5 h-[34px] rounded-lg text-[13.5px] text-left text-fg-2 hover:text-fg hover:bg-surface-2 cursor-pointer disabled:opacity-40 disabled:cursor-default focus:outline-none focus-visible:bg-surface-2"
              >
                <Volume2 className="w-4 h-4 text-fg-3 shrink-0" />
                <span className="truncate">{c.name}</span>
              </button>
            ))}
          </div>
        </>
      )}
      {canMove && (
        <button
          type="button"
          role="menuitem"
          disabled={busy}
          onClick={() => void act('disconnect')}
          className="w-full flex items-center px-2.5 h-[34px] rounded-lg text-[13.5px] text-left text-mention hover:bg-mention hover:text-white cursor-pointer disabled:opacity-40 disabled:cursor-default focus:outline-none focus-visible:bg-mention focus-visible:text-white"
        >
          Disconnect
        </button>
      )}
    </div>,
    document.body
  );
}

function Toggle({
  on,
  onClick,
  children,
  hint,
  disabled,
}: {
  on: boolean;
  onClick: () => void;
  children: ReactNode;
  hint?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="menuitemcheckbox"
      aria-checked={on}
      disabled={disabled}
      onClick={onClick}
      className="w-full flex items-center gap-2.5 px-2.5 h-[34px] rounded-lg text-[13.5px] text-left text-fg-2 hover:text-fg hover:bg-surface-2 cursor-pointer disabled:opacity-40 disabled:cursor-default focus:outline-none focus-visible:bg-surface-2"
    >
      <span className="flex-1 min-w-0 truncate">{children}</span>
      {hint && <span className="text-fg-4 text-xs shrink-0">{hint}</span>}
      <span
        aria-hidden="true"
        className={`w-[18px] h-[18px] rounded-md flex items-center justify-center shrink-0 ${on ? 'bg-fg text-bg' : 'bg-surface-2 shadow-[inset_0_0_0_1.5px_var(--line-strong)]'}`}
      >
        {on && <Check className="w-3 h-3" />}
      </span>
    </button>
  );
}
