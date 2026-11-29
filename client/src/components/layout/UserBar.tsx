import { useEffect, useRef, useState } from 'react';
import { LogOut, Moon, Sun, SlidersHorizontal, UserCircle, Keyboard, Check } from '../ui/icons';
import { SHORTCUTS_EVENT } from '../ui/ShortcutSheet';
import { useAuthStore } from '../../stores/useAuthStore';
import { useUIStore } from '../../stores/useUIStore';
import { useVoiceStore } from '../../stores/useVoiceStore';
import { getSocket } from '../../services/socket/socketService';
import { setInputVolume } from '../../services/voice/webrtcService';
import { useTheme } from '../../hooks/useTheme';
import { avatarStyle } from '../../utils/identity';
import StatusDot from '../ui/StatusDot';

const STATUSES = [
  { key: 'online', label: 'Online' },
  { key: 'idle', label: 'Idle' },
  { key: 'dnd', label: 'Do Not Disturb' },
  { key: 'invisible', label: 'Invisible' },
] as const;

/**
 * The signed-in person's bar, pinned to the foot of every sidebar (servers and DMs alike):
 * avatar and name open status + settings; then input volume, theme, and log out.
 */
export default function UserBar({ onLogout }: { onLogout: () => void }) {
  const user = useAuthStore((s) => s.user);
  const setShowUserSettings = useUIStore((s) => s.setShowUserSettings);
  const inputVolume = useVoiceStore((s) => s.inputVolume);
  const { resolved, toggle } = useTheme();
  const [menu, setMenu] = useState<'status' | 'volume' | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setMenu(null);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMenu(null);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menu]);

  const iconBtn =
    'w-9 h-9 md:w-8 md:h-8 flex items-center justify-center rounded-lg text-fg-3 hover:text-fg hover:bg-raised transition-colors cursor-pointer shrink-0';
  const popover = 'pop absolute bottom-full mb-2 rounded-xl z-50';

  return (
    <div ref={ref} className="h-[56px] bg-surface-2/60 flex items-center pl-1.5 pr-1 gap-0 shrink-0 relative">
      <button
        type="button"
        onClick={() => setMenu(menu === 'status' ? null : 'status')}
        aria-haspopup="menu"
        aria-expanded={menu === 'status'}
        className="flex items-center gap-2.5 flex-1 min-w-0 h-11 px-1.5 rounded-lg cursor-pointer hover:bg-raised transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-link"
      >
        <span className="relative shrink-0">
          <span
            style={avatarStyle(user?._id)}
            className="w-8 h-8 rounded-full flex items-center justify-center overflow-hidden"
          >
            {user?.avatar ? (
              <img src={user.avatar} alt="" className="w-full h-full object-cover" />
            ) : (
              <span className="text-xs font-semibold">{user?.displayName?.charAt(0).toUpperCase() ?? 'U'}</span>
            )}
          </span>
          <StatusDot status={user?.status} className="absolute -bottom-0.5 -right-0.5" />
        </span>
        <span className="flex-1 min-w-0 text-left">
          <span className="block text-fg text-sm font-semibold truncate">{user?.displayName}</span>
          <span className="block text-fg-3 text-xs truncate">@{user?.username}</span>
        </span>
      </button>

      {menu === 'status' && (
        <div role="menu" className={`${popover} left-2 right-2 p-1`}>
          <button
            role="menuitem"
            onClick={() => {
              setShowUserSettings(true);
              setMenu(null);
            }}
            className="w-full rounded-lg flex items-center gap-2.5 px-3 h-9 text-left text-sm text-fg-2 hover:bg-surface-2 hover:text-fg cursor-pointer transition-colors"
          >
            <UserCircle className="w-4 h-4" />
            User Settings
          </button>
          <button
            role="menuitem"
            aria-label="Keyboard shortcuts"
            onClick={() => {
              window.dispatchEvent(new Event(SHORTCUTS_EVENT));
              setMenu(null);
            }}
            className="w-full rounded-lg flex items-center gap-2.5 px-3 h-9 text-left text-sm text-fg-2 hover:bg-surface-2 hover:text-fg cursor-pointer transition-colors"
          >
            <Keyboard className="w-4 h-4" aria-hidden="true" />
            <span className="flex-1">Keyboard shortcuts</span>
            <kbd aria-hidden="true" className="text-[11px] text-fg-4 font-sans">
              ?
            </kbd>
          </button>
          <div className="mx-2 my-1 border-t border-line" />
          {STATUSES.map((s) => (
            <button
              key={s.key}
              role="menuitemradio"
              aria-checked={user?.status === s.key}
              onClick={() => {
                getSocket()?.emit('updateStatus', s.key);
                useAuthStore.getState().setUserStatus(s.key);
                setMenu(null);
              }}
              className="w-full rounded-lg flex items-center gap-2.5 px-3 h-9 text-left text-sm text-fg-2 hover:bg-surface-2 hover:text-fg cursor-pointer transition-colors"
            >
              <StatusDot status={s.key} ringClass="ring-[var(--pop-bg)]" className="shrink-0" />
              <span className="flex-1">{s.label}</span>
              {user?.status === s.key && <Check className="w-4 h-4 text-fg" aria-hidden="true" />}
            </button>
          ))}
        </div>
      )}

      <div className="relative">
        <button
          type="button"
          onClick={() => setMenu(menu === 'volume' ? null : 'volume')}
          aria-expanded={menu === 'volume'}
          title="Input volume"
          aria-label="Input volume"
          className={`${iconBtn} ${menu === 'volume' ? 'bg-raised text-fg' : ''}`}
        >
          <SlidersHorizontal className="w-4 h-4" />
        </button>
        {menu === 'volume' && (
          <div className={`${popover} left-0 w-56 p-3`}>
            <label
              htmlFor="input-volume"
              className="block text-fg-2 text-xs font-semibold uppercase tracking-[0.08em] mb-1"
            >
              Input volume
            </label>
            <p className="text-fg-3 text-xs mb-2">How loud you sound to others</p>
            <input
              id="input-volume"
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={inputVolume}
              onChange={(e) => setInputVolume(parseFloat(e.target.value))}
              className="w-full cursor-pointer accent-[var(--fg)]"
            />
            <p className="text-fg-3 text-xs mt-1 tabular-nums">{Math.round(inputVolume * 100)}%</p>
          </div>
        )}
      </div>

      <button
        type="button"
        onClick={toggle}
        className={iconBtn}
        title={resolved === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
        aria-label={resolved === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
      >
        {resolved === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
      </button>
      <button
        type="button"
        onClick={onLogout}
        className={`${iconBtn} hover:text-mention`}
        title="Log out"
        aria-label="Log out"
      >
        <LogOut className="w-4 h-4" />
      </button>
    </div>
  );
}
