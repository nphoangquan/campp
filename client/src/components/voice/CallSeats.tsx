import { useState } from 'react';
import { HeadphoneOff, MicOff } from '../ui/icons';
import StatusDot from '../ui/StatusDot';
import VoiceUserMenu, { type VoiceUserMenuTarget } from './VoiceUserMenu';
import { useAuthStore } from '../../stores/useAuthStore';
import { useVoiceStore, type VoiceUser } from '../../stores/useVoiceStore';
import { useVoiceFace } from '../../hooks/useVoiceFace';
import { seatStyle } from '../../utils/identity';

const NOBODY: VoiceUser[] = [];

/** Everyone in your call, you first, the rest in the order they came in */
export function useCallPeople(): VoiceUser[] {
  const myId = useAuthStore((s) => s.user?._id);
  const users = useVoiceStore((s) => (s.channelId && s.voiceStates[s.channelId]) || NOBODY);
  if (!myId) return users;
  // you always have a seat, also in the moment before the server's list arrives
  const me = users.find((u) => u.userId === myId) ?? { socketId: '', userId: myId, muted: false, deafened: false };
  return [me, ...users.filter((u) => u.userId !== myId)];
}

/**
 * The people in your call, sitting along the top edge of your bar; whoever talks sits up and is
 * ringed in green. Your own seat opens your profile, anyone else's their volume and mute.
 * Seats share the width they're given, so a full room (8) still shows everyone.
 */
export default function CallSeats({ selfOpen, onSelf }: { selfOpen: boolean; onSelf: () => void }) {
  const me = useAuthStore((s) => s.user);
  const people = useCallPeople();
  const { speakingUsers, channelId, serverId, localMutes } = useVoiceStore();
  const faceOf = useVoiceFace();
  const [target, setTarget] = useState<VoiceUserMenuTarget | null>(null);
  const size = people.length > 5 ? 34 : 44;

  return (
    <div
      role="group"
      aria-label={`In this call: ${people.length}`}
      className="isolate flex-1 min-w-0 flex"
      style={{ marginTop: -size / 2 }}
    >
      {people.map((p, i) => {
        const isMe = p.userId === me?._id;
        const { displayName, avatar } = isMe && me ? me : faceOf(p, serverId);
        const speaking = speakingUsers.has(p.socketId) || speakingUsers.has(p.userId);
        const mutedForMe = !isMe && !!localMutes[p.userId];
        const state = p.deafened ? 'deafened' : p.muted ? 'muted' : mutedForMe ? 'muted for you' : '';
        const label = state ? `${displayName}, ${state}` : displayName;
        const openMenu = (el: HTMLElement) => {
          const r = el.getBoundingClientRect();
          if (channelId) setTarget({ userId: p.userId, displayName, channelId, x: r.left, y: r.top - 8, above: true });
        };
        return (
          <span key={p.userId} className="flex-1 min-w-0 max-w-[52px]">
            <button
              type="button"
              onClick={(e) => (isMe ? onSelf() : openMenu(e.currentTarget))}
              onContextMenu={(e) => {
                e.preventDefault();
                openMenu(e.currentTarget);
              }}
              aria-haspopup={isMe ? 'dialog' : 'menu'}
              aria-expanded={isMe ? selfOpen : target?.userId === p.userId}
              aria-label={isMe ? 'Your profile and status' : label}
              title={isMe ? `${displayName} (you)` : label}
              // squeezed seats overlap leftwards, so nobody's mute badge is covered; the talker is in front
              style={{
                ...seatStyle(p.userId),
                width: size,
                height: size,
                zIndex: speaking ? people.length + 1 : people.length - i,
              }}
              className={`relative block rounded-full cursor-pointer transition-[translate,box-shadow] duration-150 ease-out motion-reduce:transition-none animate-[pop-in_160ms_ease-out] motion-reduce:animate-none focus:outline-none focus-visible:shadow-[0_0_0_2px_var(--pop-bg),0_0_0_4px_var(--link)] ${
                speaking
                  ? '-translate-y-1 motion-reduce:translate-y-0 shadow-[0_0_0_2px_var(--pop-bg),0_0_0_4.5px_var(--online)]'
                  : 'shadow-[0_0_0_3px_var(--pop-bg)]'
              }`}
            >
              <span
                className={`w-full h-full rounded-full overflow-hidden flex items-center justify-center ${mutedForMe ? 'opacity-45' : ''}`}
              >
                {avatar ? (
                  <img src={avatar} alt="" className="w-full h-full object-cover" />
                ) : (
                  <span className="font-semibold" style={{ fontSize: Math.round(size * 0.38) }}>
                    {displayName.charAt(0).toUpperCase()}
                  </span>
                )}
              </span>
              {isMe ? (
                <StatusDot
                  status={me?.status}
                  ringClass="ring-[var(--pop-bg)]"
                  className="absolute -bottom-0.5 -right-0.5"
                />
              ) : (
                state && (
                  <span
                    className={`absolute -bottom-1 -right-1 w-[17px] h-[17px] rounded-full bg-pop flex items-center justify-center ${mutedForMe && !p.muted && !p.deafened ? 'text-fg-3' : 'text-mention'}`}
                  >
                    {p.deafened ? <HeadphoneOff className="w-3 h-3" /> : <MicOff className="w-3 h-3" />}
                  </span>
                )
              )}
            </button>
          </span>
        );
      })}
      {target && people.some((p) => p.userId === target.userId) && (
        <VoiceUserMenu key={target.userId} target={target} onClose={() => setTarget(null)} />
      )}
    </div>
  );
}
