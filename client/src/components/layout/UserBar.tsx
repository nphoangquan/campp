import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Confetti,
  Copy,
  Headphones,
  HeadphoneOff,
  Keyboard,
  LogOut,
  Mic,
  MicOff,
  Maximize2,
  Monitor,
  MonitorOff,
  Moon,
  Pencil,
  PhoneOff,
  Settings,
  SignalGood,
  SignalWeak,
  Sun,
  Video,
  VideoOff,
  Waveform,
  X,
} from '../ui/icons';
import { SHORTCUTS_EVENT } from '../ui/ShortcutSheet';
import StatusDot from '../ui/StatusDot';
import VolumeSlider from '../ui/VolumeSlider';
import CallSeats, { useCallPeople } from '../voice/CallSeats';
import type { CallMenu } from '../voice/CallMenus';
import { bannerStyle } from '../ui/UserProfilePopup';
import { useAuthStore } from '../../stores/useAuthStore';
import { useUIStore } from '../../stores/useUIStore';
import { useVoiceStore } from '../../stores/useVoiceStore';
import { useServerStore } from '../../stores/useServerStore';
import { getSocket } from '../../services/socket/socketService';
import { userApi } from '../../services/api/user.api';
import {
  callQuality,
  leaveVoiceChannel,
  setInputVolume,
  setMasterVolume,
  toggleCamera,
  toggleDeafen,
  toggleMute,
  toggleScreenShare,
} from '../../services/voice/webrtcService';
import {
  canPickOutput,
  deviceOptions,
  INPUT_PROFILES,
  listDevices,
  setInputProfile,
  useVoiceSettings,
} from '../../services/voice/voiceSettings';
import { useTheme } from '../../hooks/useTheme';
import { useVoiceFace } from '../../hooks/useVoiceFace';
import { avatarStyle, seatStyle } from '../../utils/identity';
import type { User } from '../../types';
import { isPlus } from '../../utils/plus';
import { PlusBadge } from '../ui/PlusMark';

const CallMenus = lazy(() => import('../voice/CallMenus'));

type Status = 'online' | 'idle' | 'dnd' | 'invisible';
const STATUSES: { key: Status; label: string; hint?: string }[] = [
  { key: 'online', label: 'Online' },
  { key: 'idle', label: 'Idle', hint: 'Shown as away' },
  { key: 'dnd', label: 'Do Not Disturb', hint: 'No desktop notifications' },
  { key: 'invisible', label: 'Invisible', hint: 'Everyone else sees you offline' },
];
const statusLabel = (s?: string) => STATUSES.find((x) => x.key === s)?.label ?? 'Online';

type Menu = 'profile' | 'input' | 'output' | CallMenu | null;

/**
 * The signed-in person's bar, floating at the foot of every sidebar. Your picture sits on its top
 * edge, and in a call everyone else sits down beside you. Below: your name (opens your profile
 * card: status, custom status, profile, theme, log out), then mic and headphones, each with its
 * own device menu, and settings.
 */
export default function UserBar({
  onLogout,
  overRail = false,
  callVisible = false,
  onOpenCall,
}: {
  onLogout: () => void;
  overRail?: boolean;
  /** the call view is already on screen (no "open call" button then) */
  callVisible?: boolean;
  onOpenCall?: () => void;
}) {
  const user = useAuthStore((s) => s.user);
  const muted = useVoiceStore((s) => s.muted);
  const deafened = useVoiceStore((s) => s.deafened);
  const suppressed = useVoiceStore((s) => s.suppressed);
  const connected = useVoiceStore((s) => s.connected);
  const [menu, setMenu] = useState<Menu>(null);
  const ref = useRef<HTMLDivElement>(null);
  // the spacer, the server rail and the profile card make room for the bar (it grows in a call)
  const [barHeight, setBarHeight] = useState(84);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      setBarHeight(el.offsetHeight);
      document.documentElement.style.setProperty('--user-bar', `${el.offsetHeight}px`);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const [weak, setWeak] = useState(false);
  useEffect(() => {
    if (!connected) return;
    const t = setInterval(() => void callQuality().then((q) => setWeak((q.ping ?? 0) > 300 || q.loss > 8)), 5000);
    return () => {
      clearInterval(t);
      setWeak(false);
    };
  }, [connected]);

  useEffect(() => {
    if (!menu) return;
    const onDown = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setMenu(null);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMenu(null);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menu]);

  const flip = (m: Exclude<Menu, null>) => setMenu((cur) => (cur === m ? null : m));
  const openVoiceSettings = () => {
    setMenu(null);
    useUIStore.getState().setShowUserSettings(true, 'voice');
  };

  // Beside the server rail it floats across the rail too (room for the name and both menus);
  // the spacer keeps the sidebar's own list clear of it.
  return (
    <>
      {overRail && <div aria-hidden="true" className="shrink-0" style={{ height: barHeight }} />}
      <div
        ref={ref}
        className={
          // the strip beside the pictures isn't part of the bar: clicks there reach the list behind
          `px-2 pb-2 pt-6 pointer-events-none *:pointer-events-auto ${overRail ? 'absolute bottom-0 -left-[72px] right-0 z-30' : 'relative shrink-0'}`
        }
      >
        <div className="pop rounded-xl overflow-visible">
          {connected && (
            <VoiceSection callVisible={callVisible} onOpenCall={onOpenCall} menu={menu} setMenu={setMenu} weak={weak} />
          )}
          <div className="h-[52px] flex items-center gap-0.5 px-1">
            <button
              type="button"
              onClick={() => flip('profile')}
              aria-haspopup="dialog"
              aria-expanded={menu === 'profile'}
              aria-label="Your profile and status"
              className={`flex items-center gap-2.5 flex-1 min-w-0 h-11 pl-1 pr-1.5 rounded-lg cursor-pointer transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-link ${menu === 'profile' ? 'bg-surface-2' : 'hover:bg-surface-2'}`}
            >
              {/* in a call your picture is at the table above */}
              {!connected && (
                <span className="relative shrink-0 -mt-7 ml-0.5 rounded-full shadow-[0_0_0_3px_var(--pop-bg)]">
                  <Avatar user={user} size={44} seat />
                  <StatusDot
                    status={user?.status}
                    ringClass="ring-[var(--pop-bg)]"
                    className="absolute -bottom-0.5 -right-0.5"
                  />
                </span>
              )}
              <span className="flex-1 min-w-0 text-left">
                <span className="block text-fg text-[13.5px] font-semibold leading-tight truncate">
                  {user?.displayName}
                </span>
                <span className="block text-fg-3 text-xs leading-tight truncate mt-0.5">
                  {connected ? <CallLine weak={weak} /> : user?.activityStatus || statusLabel(user?.status)}
                </span>
              </span>
            </button>

            <SplitButton
              on={muted}
              disabled={suppressed}
              label={muted ? 'Unmute' : 'Mute'}
              icon={muted ? <MicOff className="w-[18px] h-[18px]" /> : <Mic className="w-[18px] h-[18px]" />}
              onToggle={() => void toggleMute()}
              menuLabel="Microphone options"
              menuOpen={menu === 'input'}
              onMenu={() => flip('input')}
            >
              <InputMenu onSettings={openVoiceSettings} />
            </SplitButton>
            <SplitButton
              on={deafened}
              label={deafened ? 'Undeafen' : 'Deafen'}
              icon={
                deafened ? <HeadphoneOff className="w-[18px] h-[18px]" /> : <Headphones className="w-[18px] h-[18px]" />
              }
              onToggle={toggleDeafen}
              menuLabel="Speaker options"
              menuOpen={menu === 'output'}
              onMenu={() => flip('output')}
            >
              <OutputMenu onSettings={openVoiceSettings} />
            </SplitButton>
            <button
              type="button"
              onClick={() => useUIStore.getState().setShowUserSettings(true)}
              aria-label="User settings"
              title="User settings"
              className="w-8 h-8 rounded-lg flex items-center justify-center text-fg-3 hover:text-fg hover:bg-surface-2 cursor-pointer transition-colors shrink-0"
            >
              <Settings className="w-[18px] h-[18px]" />
            </button>
          </div>
        </div>
        {menu === 'profile' && user && (
          <ProfileCard user={user} barHeight={barHeight} onClose={() => setMenu(null)} onLogout={onLogout} />
        )}
      </div>
    </>
  );
}

/** Under your name in a call: a sound just played, a weak connection, push-to-talk, or the room */
function CallLine({ weak }: { weak: boolean }) {
  const { channelName, channelId, serverId, muted, suppressed, pttActive, lastSound, voiceStates } = useVoiceStore();
  const { mode, pttKey } = useVoiceSettings();
  const serverName = useServerStore((s) => s.servers.find((x) => x._id === serverId)?.name);
  const faceOf = useVoiceFace();
  if (lastSound) {
    const player = voiceStates[channelId ?? '']?.find((u) => u.userId === lastSound.userId);
    return `${player ? faceOf(player, serverId).displayName : 'Someone'} played ${lastSound.label}`;
  }
  if (weak) return <span className="text-unread font-semibold">Weak connection</span>;
  if (mode === 'ptt' && !muted && !suppressed && !pttActive) return `Hold ${pttKey.label} to talk`;
  return (
    <span className="text-online font-semibold" title={serverName ? `${channelName} / ${serverName}` : undefined}>
      {mode === 'ptt' && pttActive ? 'Talking' : `In ${channelName}`}
    </span>
  );
}

/**
 * While you're in a call, the top of the bar: the people in it, then connection, noise
 * suppression and leave; then camera, screen share, soundboard and the call itself.
 * Up to three people share a row with the buttons. From the fourth they get their own above:
 * the bar only grows upward, so no button moves when someone joins.
 */
function VoiceSection({
  callVisible,
  onOpenCall,
  menu,
  setMenu,
  weak,
}: {
  callVisible: boolean;
  onOpenCall?: () => void;
  menu: Menu;
  setMenu: (m: Menu) => void;
  weak: boolean;
}) {
  const { cameraEnabled, screenShareEnabled } = useVoiceStore();
  const people = useCallPeople().length;
  const crowded = people > 3;
  const canOpen = !!onOpenCall && !callVisible;
  // the call ended with one of its panels open: don't greet the next call with it
  useEffect(() => () => setMenu(null), [setMenu]);
  const open = menu === 'noise' || menu === 'sounds' || menu === 'quality' ? menu : null;
  const panel = (m: CallMenu, label: string) => ({
    type: 'button' as const,
    onClick: () => setMenu(menu === m ? null : m),
    'aria-haspopup': 'dialog' as const,
    'aria-expanded': menu === m,
    'aria-label': label,
    title: label,
  });
  const small = (m: CallMenu) =>
    `w-8 h-8 rounded-lg flex items-center justify-center cursor-pointer transition-colors shrink-0 ${menu === m ? 'bg-surface-2' : 'hover:bg-surface-2'}`;
  const tool = (on: boolean) =>
    `h-9 rounded-lg flex items-center justify-center cursor-pointer transition-colors ${
      on ? 'bg-fg text-bg' : 'bg-surface-2 text-fg-2 hover:text-fg hover:bg-raised'
    }`;
  return (
    <div className="relative px-2 pb-1" role="region" aria-label="Voice connection">
      {open && (
        <Suspense fallback={null}>
          <CallMenus menu={open} />
        </Suspense>
      )}
      <div className={crowded ? '' : 'flex items-start gap-1'}>
        <CallSeats selfOpen={menu === 'profile'} onSelf={() => setMenu(menu === 'profile' ? null : 'profile')} />
        <div className="flex items-center gap-1 shrink-0 pt-1">
          {crowded && <span className="flex-1 min-w-0 pl-1 text-fg-3 text-[13px] truncate">{people} people</span>}
          <button
            {...panel('quality', weak ? 'Weak connection: details' : 'Connection details')}
            className={`${small('quality')} ${weak ? 'text-unread' : 'text-online'}`}
          >
            {weak ? <SignalWeak className="w-[18px] h-[18px]" /> : <SignalGood className="w-[18px] h-[18px]" />}
          </button>
          <button
            {...panel('noise', 'Noise suppression and mic test')}
            className={`${small('noise')} text-fg-2 hover:text-fg`}
          >
            <Waveform className="w-[18px] h-[18px]" />
          </button>
          <button
            type="button"
            onClick={leaveVoiceChannel}
            aria-label="Leave call"
            title="Leave call"
            className="w-8 h-8 rounded-lg flex items-center justify-center cursor-pointer transition-colors text-mention hover:bg-danger-500 hover:text-white shrink-0"
          >
            <PhoneOff className="w-[18px] h-[18px]" />
          </button>
        </div>
      </div>
      <div className={`mt-1.5 grid gap-1.5 ${canOpen ? 'grid-cols-4' : 'grid-cols-3'}`}>
        <button
          type="button"
          onClick={() => void toggleCamera()}
          aria-pressed={cameraEnabled}
          aria-label={cameraEnabled ? 'Turn camera off' : 'Turn camera on'}
          title={cameraEnabled ? 'Turn camera off' : 'Turn camera on'}
          className={tool(cameraEnabled)}
        >
          {cameraEnabled ? <Video className="w-[18px] h-[18px]" /> : <VideoOff className="w-[18px] h-[18px]" />}
        </button>
        <button
          type="button"
          onClick={() => void toggleScreenShare()}
          aria-pressed={screenShareEnabled}
          aria-label={screenShareEnabled ? 'Stop sharing' : 'Share your screen'}
          title={screenShareEnabled ? 'Stop sharing' : 'Share your screen'}
          className={tool(screenShareEnabled)}
        >
          {screenShareEnabled ? (
            <MonitorOff className="w-[18px] h-[18px]" />
          ) : (
            <Monitor className="w-[18px] h-[18px]" />
          )}
        </button>
        <button {...panel('sounds', 'Soundboard')} className={tool(menu === 'sounds')}>
          <Confetti className="w-[18px] h-[18px]" />
        </button>
        {canOpen && (
          <button
            type="button"
            onClick={onOpenCall}
            aria-label="Open the call"
            title="Open the call"
            className={tool(false)}
          >
            <Maximize2 className="w-[18px] h-[18px]" />
          </button>
        )}
      </div>
    </div>
  );
}

function Avatar({ user, size, seat }: { user: User | null; size: number; seat?: boolean }) {
  return (
    <span
      style={{ ...(seat ? seatStyle : avatarStyle)(user?._id), width: size, height: size }}
      className="rounded-full flex items-center justify-center overflow-hidden"
    >
      {user?.avatar ? (
        <img src={user.avatar} alt="" className="w-full h-full object-cover" />
      ) : (
        <span className="font-semibold" style={{ fontSize: Math.round(size * 0.38) }}>
          {user?.displayName?.charAt(0).toUpperCase() ?? 'U'}
        </span>
      )}
    </span>
  );
}

/** A toggle (mic / headphones) joined to a small arrow that opens its device menu. */
function SplitButton({
  on,
  label,
  icon,
  onToggle,
  menuLabel,
  menuOpen,
  onMenu,
  disabled,
  children,
}: {
  on: boolean;
  label: string;
  icon: ReactNode;
  onToggle: () => void;
  menuLabel: string;
  menuOpen: boolean;
  onMenu: () => void;
  disabled?: boolean;
  /** its menu, shown just above the button while open */
  children: ReactNode;
}) {
  const tone = on ? 'text-mention bg-mention/12 hover:bg-mention/20' : 'text-fg-2 hover:text-fg hover:bg-surface-2';
  return (
    <div className="relative max-md:static flex items-center shrink-0">
      <button
        type="button"
        onClick={onToggle}
        aria-label={label}
        aria-pressed={on}
        title={disabled ? "You can't speak here" : label}
        disabled={disabled}
        className={`w-8 h-8 rounded-l-lg flex items-center justify-center cursor-pointer transition-colors disabled:cursor-not-allowed ${tone}`}
      >
        {icon}
      </button>
      <button
        type="button"
        onClick={onMenu}
        aria-label={menuLabel}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        className={`w-4 h-8 rounded-r-lg flex items-center justify-center cursor-pointer transition-colors ${menuOpen ? 'bg-surface-2 text-fg' : on ? 'text-mention hover:bg-mention/20' : 'text-fg-4 hover:text-fg hover:bg-surface-2'}`}
      >
        <ChevronDown className={`w-3 h-3 transition-transform ${menuOpen ? 'rotate-180' : ''}`} />
      </button>
      {menuOpen && children}
    </div>
  );
}

/** Opens above its button, as wide as it needs to be (the sidebar stays visible); on a phone, across the bar */
const sheet =
  'pop absolute bottom-full mb-2 left-0 w-64 rounded-xl z-50 p-1.5 max-md:mb-1 max-md:inset-x-2 max-md:w-auto max-md:max-h-[60vh] max-md:overflow-y-auto';
// the padding (not a margin) joins the list to its row, so the pointer never crosses a gap;
// on a phone there's no room beside, so the list opens under its row
const flyoutFrame = 'absolute left-full top-0 pl-1.5 z-50 max-md:static max-md:pl-3';
const flyout =
  'pop w-64 rounded-xl p-1.5 max-h-[min(320px,calc(100vh-120px))] overflow-y-auto max-md:w-auto max-md:shadow-none max-md:p-0';

/**
 * Mics and speakers. Browsers keep device names hidden until the site may use the mic, so
 * `askAccess` asks once (and lets the mic go again) to show the real list.
 */
function useDevices() {
  const [devices, setDevices] = useState<Awaited<ReturnType<typeof listDevices>> | null>(null);
  useEffect(() => {
    void listDevices().then(setDevices);
  }, []);
  const hidden = !!devices && devices.audioinput.every((d) => !d.label);
  const askAccess = async () => {
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: true });
      s.getTracks().forEach((t) => t.stop());
    } catch {
      toast.error('Microphone access was blocked. Allow it in the address bar to see your devices.');
    }
    setDevices(await listDevices());
  };
  return { devices, hidden, askAccess };
}

function ShowDevices({ onClick }: { onClick: () => void }) {
  return (
    <Row onClick={onClick}>
      <span className="flex-1 min-w-0">
        <span className="block text-fg">Show my devices</span>
        <span className="block text-[11.5px] text-fg-4 leading-snug">Your browser asks once before naming them</span>
      </span>
    </Row>
  );
}

/**
 * One row that names the current choice; hovering it (or Enter / Right arrow) opens the full
 * list beside the menu, like a submenu.
 */
/** Only one side list open at a time: opening one closes the last at once */
let closeOpenPicker: (() => void) | null = null;

function PickerRow<T extends string>({
  title,
  options,
  value,
  onPick,
}: {
  title: string;
  options: { value: T; label: string; hint?: string }[];
  value: T;
  onPick: (v: T) => void;
}) {
  const [open, setOpen] = useState(false);
  const closing = useRef<ReturnType<typeof setTimeout> | null>(null);
  const current = options.find((o) => o.value === value)?.label ?? options[0]?.label;
  const stay = () => {
    if (closing.current) clearTimeout(closing.current);
    closing.current = null;
  };
  const hide = useRef(() => {
    stay();
    setOpen(false);
  }).current;
  const show = () => {
    stay();
    if (closeOpenPicker && closeOpenPicker !== hide) closeOpenPicker();
    closeOpenPicker = hide;
    setOpen(true);
  };
  useEffect(
    () => () => {
      stay();
      if (closeOpenPicker === hide) closeOpenPicker = null;
    },
    [hide]
  );
  return (
    <div
      className="relative"
      // a tap also "enters": only a mouse opens by hovering, so the tap's click isn't a second toggle
      onPointerEnter={(e) => e.pointerType === 'mouse' && show()}
      // a short grace period: moving toward the list on a slant may brush past its edge
      onPointerLeave={(e) => {
        if (e.pointerType !== 'mouse') return;
        stay();
        closing.current = setTimeout(hide, 250);
      }}
    >
      <button
        type="button"
        role="menuitem"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => (open ? hide() : show())}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') {
            e.preventDefault();
            show();
          } else if (e.key === 'ArrowLeft' || e.key === 'Escape') {
            if (open) e.stopPropagation();
            hide();
          }
        }}
        className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-left cursor-pointer transition-colors focus:outline-none ${open ? 'bg-surface-2' : 'hover:bg-surface-2 focus-visible:bg-surface-2'}`}
      >
        <span className="flex-1 min-w-0">
          <span className="block text-[13.5px] text-fg font-medium">{title}</span>
          <span className="block text-xs text-fg-3 truncate">{current}</span>
        </span>
        <ChevronRight className="w-3.5 h-3.5 text-fg-4 shrink-0" />
      </button>
      {open && (
        <div className={flyoutFrame}>
          <div role="menu" aria-label={title} className={flyout}>
            {options.map((o) => (
              <Row
                key={o.value || 'default'}
                role="menuitemradio"
                checked={value === o.value}
                onClick={() => onPick(o.value)}
              >
                <span className="flex-1 min-w-0">
                  <span className="block truncate">{o.label}</span>
                  {o.hint && <span className="block text-[11.5px] text-fg-4 leading-snug">{o.hint}</span>}
                </span>
                {value === o.value && <Check className="w-4 h-4 text-fg shrink-0" />}
              </Row>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

const Divider = () => <div role="separator" className="mx-2 my-1 h-px bg-line" />;

function SettingsLink({ onClick }: { onClick: () => void }) {
  return (
    <Row onClick={onClick}>
      <Settings className="w-4 h-4 text-fg-3" />
      <span className="flex-1">Voice & Video settings</span>
    </Row>
  );
}

function InputMenu({ onSettings }: { onSettings: () => void }) {
  const { devices, hidden, askAccess } = useDevices();
  const s = useVoiceSettings();
  const inputVolume = useVoiceStore((x) => x.inputVolume);
  return (
    <div role="menu" aria-label="Microphone options" className={sheet}>
      <PickerRow
        title="Microphone"
        options={deviceOptions(devices?.audioinput ?? [], 'Microphone')}
        value={s.inputId}
        onPick={(inputId) => s.set({ inputId })}
      />
      {hidden && <ShowDevices onClick={() => void askAccess()} />}
      <PickerRow title="Input profile" options={INPUT_PROFILES} value={s.inputProfile} onPick={setInputProfile} />
      <Divider />
      <VolumeSlider label="Input volume" value={inputVolume} onChange={setInputVolume} />
      <Divider />
      <SettingsLink onClick={onSettings} />
    </div>
  );
}

function OutputMenu({ onSettings }: { onSettings: () => void }) {
  const { devices, hidden, askAccess } = useDevices();
  const s = useVoiceSettings();
  const masterVolume = useVoiceStore((x) => x.masterVolume);
  return (
    <div role="menu" aria-label="Speaker options" className={sheet}>
      {canPickOutput() ? (
        <>
          <PickerRow
            title="Speakers"
            options={deviceOptions(devices?.audiooutput ?? [], 'Speakers')}
            value={s.outputId}
            onPick={(outputId) => s.set({ outputId })}
          />
          {hidden && <ShowDevices onClick={() => void askAccess()} />}
        </>
      ) : (
        <p className="px-2.5 py-2 text-xs text-fg-3">This browser always plays through the system speakers.</p>
      )}
      <Divider />
      <VolumeSlider label="Output volume" value={masterVolume} onChange={setMasterVolume} />
      <Divider />
      <SettingsLink onClick={onSettings} />
    </div>
  );
}

function Row({
  children,
  onClick,
  role = 'menuitem',
  checked,
  danger,
}: {
  children: ReactNode;
  onClick: () => void;
  role?: 'menuitem' | 'menuitemradio';
  checked?: boolean;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      role={role}
      aria-checked={role === 'menuitemradio' ? !!checked : undefined}
      onClick={onClick}
      className={`w-full flex items-center gap-2.5 px-2.5 min-h-[34px] py-1 rounded-lg text-[13.5px] text-left cursor-pointer transition-colors focus:outline-none ${
        danger
          ? 'text-mention hover:bg-mention hover:text-white focus-visible:bg-mention focus-visible:text-white'
          : 'text-fg-2 hover:text-fg hover:bg-surface-2 focus-visible:bg-surface-2'
      }`}
    >
      {children}
    </button>
  );
}

/**
 * Your card, opened from the bar: banner and picture, a custom status you can set right here,
 * then status, profile, theme, shortcuts, your ID and log out.
 */
function ProfileCard({
  user,
  barHeight,
  onClose,
  onLogout,
}: {
  user: User;
  barHeight: number;
  onClose: () => void;
  onLogout: () => void;
}) {
  const { resolved, toggle } = useTheme();
  const [statusOpen, setStatusOpen] = useState(false);
  const [custom, setCustom] = useState(user.activityStatus ?? '');
  const [saving, setSaving] = useState(false);
  const dirty = custom.trim() !== (user.activityStatus ?? '');

  const saveCustom = async (value: string) => {
    setSaving(true);
    try {
      const { user: updated } = await userApi.updateProfile({ activityStatus: value });
      useAuthStore.getState().setUser({ ...user, ...updated });
      useServerStore.getState().updateMemberProfile(updated._id, { activityStatus: updated.activityStatus });
      setCustom(updated.activityStatus ?? '');
    } catch {
      toast.error("Couldn't save your status. Try again.");
    } finally {
      setSaving(false);
    }
  };

  const setStatus = (key: Status) => {
    getSocket()?.emit('updateStatus', key);
    useAuthStore.getState().setUserStatus(key);
    setStatusOpen(false);
  };

  return (
    <div
      role="dialog"
      aria-label="Your profile"
      className="pop absolute bottom-full mb-1 left-2 right-2 rounded-xl z-50 overflow-y-auto overflow-x-hidden"
      style={{ maxHeight: `calc(100vh - ${barHeight + 12}px)` }}
    >
      <div className="h-14" style={bannerStyle(user)} />
      <div className="px-3 -mt-7">
        <span className="inline-block rounded-full ring-4 ring-[var(--pop-bg)] relative">
          <Avatar user={user} size={56} />
          <StatusDot
            status={user.status}
            ringClass="ring-[var(--pop-bg)]"
            className="absolute bottom-0.5 right-0.5 scale-125"
          />
        </span>
        <div className="mt-1.5 flex items-center gap-2 min-w-0">
          <p className="text-fg font-bold text-[16px] leading-tight truncate">{user.displayName}</p>
          {isPlus(user) && <PlusBadge />}
        </div>
        <p className="text-fg-3 text-[13px] truncate">@{user.username}</p>

        <form
          className="mt-2.5 flex items-center gap-1 rounded-lg bg-surface-2 pl-2.5 pr-1 h-9"
          onSubmit={(e) => {
            e.preventDefault();
            if (dirty) void saveCustom(custom.trim());
          }}
        >
          <input
            value={custom}
            onChange={(e) => setCustom(e.target.value.slice(0, 128))}
            placeholder="Đang làm gì? Đặt trạng thái…"
            aria-label="Custom status"
            maxLength={128}
            className="flex-1 min-w-0 bg-transparent text-[13px] text-fg placeholder:text-fg-4 outline-none"
          />
          {dirty ? (
            <button
              type="submit"
              disabled={saving}
              className="h-7 px-2.5 rounded-md bg-fg text-bg text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              Save
            </button>
          ) : (
            custom && (
              <button
                type="button"
                onClick={() => void saveCustom('')}
                aria-label="Clear custom status"
                className="w-7 h-7 rounded-md flex items-center justify-center text-fg-3 hover:text-fg hover:bg-surface cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )
          )}
        </form>
      </div>

      <div className="p-1.5 mt-1.5">
        <Row onClick={() => setStatusOpen((o) => !o)}>
          <StatusDot status={user.status} ringClass="ring-[var(--pop-bg)]" className="shrink-0" />
          <span className="flex-1">{statusLabel(user.status)}</span>
          <ChevronRight className={`w-3.5 h-3.5 text-fg-4 transition-transform ${statusOpen ? 'rotate-90' : ''}`} />
        </Row>
        {statusOpen && (
          <div role="radiogroup" aria-label="Status" className="ml-4 pl-1.5 shadow-[inset_1px_0_0_var(--line)]">
            {STATUSES.map((s) => (
              <Row key={s.key} role="menuitemradio" checked={user.status === s.key} onClick={() => setStatus(s.key)}>
                <StatusDot status={s.key} ringClass="ring-[var(--pop-bg)]" className="shrink-0" />
                <span className="flex-1 min-w-0">
                  <span className="block">{s.label}</span>
                  {s.hint && <span className="block text-[11.5px] text-fg-4">{s.hint}</span>}
                </span>
                {user.status === s.key && <Check className="w-4 h-4 text-fg shrink-0" />}
              </Row>
            ))}
          </div>
        )}
        <Row
          onClick={() => {
            onClose();
            useUIStore.getState().setShowUserSettings(true, 'profile');
          }}
        >
          <Pencil className="w-4 h-4 text-fg-3" />
          <span className="flex-1">Edit profile</span>
        </Row>
        <Row onClick={toggle}>
          {resolved === 'dark' ? <Sun className="w-4 h-4 text-fg-3" /> : <Moon className="w-4 h-4 text-fg-3" />}
          <span className="flex-1">{resolved === 'dark' ? 'Light theme' : 'Dark theme'}</span>
        </Row>
        <Row
          onClick={() => {
            onClose();
            window.dispatchEvent(new Event(SHORTCUTS_EVENT));
          }}
        >
          <Keyboard className="w-4 h-4 text-fg-3" />
          <span className="flex-1">Keyboard shortcuts</span>
          <kbd className="text-[11px] text-fg-4 font-sans">?</kbd>
        </Row>
        <Row
          onClick={() => {
            void navigator.clipboard.writeText(user._id).then(() => toast.success('User ID copied'));
            onClose();
          }}
        >
          <Copy className="w-4 h-4 text-fg-3" />
          <span className="flex-1">Copy user ID</span>
        </Row>
        <div role="separator" className="mx-2 my-1 h-px bg-line" />
        <Row danger onClick={onLogout}>
          <LogOut className="w-4 h-4" />
          <span className="flex-1">Log out</span>
        </Row>
      </div>
    </div>
  );
}
