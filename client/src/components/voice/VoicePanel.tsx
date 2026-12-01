import { Mic, MicOff, Headphones, HeadphoneOff, PhoneOff } from '../ui/icons';
import { useVoiceSettings } from '../../services/voice/voiceSettings';
import { useVoiceStore } from '../../stores/useVoiceStore';
import { toggleMute, toggleDeafen, leaveVoiceChannel } from '../../services/voice/webrtcService';

/**
 * Connected-call strip above the user bar. The name opens the call; mute and deafen stay here.
 * Leave shows only while the call view is closed, so there is one Leave on screen at a time.
 */
export default function VoicePanel({ callVisible = false, onOpen }: { callVisible?: boolean; onOpen?: () => void }) {
  const { connected, channelName, muted, deafened, pttActive, suppressed } = useVoiceStore();
  const { mode, pttKey } = useVoiceSettings();
  if (!connected) return null;

  const btn = (on: boolean) =>
    `w-8 h-8 rounded-lg flex items-center justify-center cursor-pointer transition-colors ${
      on ? 'bg-[var(--mention-tint)] text-mention' : 'text-fg-2 hover:text-fg hover:bg-raised'
    }`;

  return (
    <div
      className="mx-2 mb-2 rounded-xl bg-surface-2 p-1.5 flex items-center gap-1"
      role="region"
      aria-label="Voice connection"
    >
      <button
        type="button"
        onClick={onOpen}
        disabled={!onOpen || callVisible}
        title={callVisible ? undefined : 'Open the call'}
        className="flex-1 min-w-0 text-left px-1.5 py-1 rounded-lg enabled:hover:bg-raised enabled:cursor-pointer transition-colors"
      >
        <span className="block text-online text-[13px] font-semibold whitespace-nowrap truncate">In voice</span>
        <span className="block text-fg-3 text-xs truncate">
          {channelName}
          {mode === 'ptt' && !muted && !suppressed && (
            <span className={pttActive ? 'text-online font-semibold' : ''}>
              {' · '}
              {pttActive ? 'Talking' : `Hold ${pttKey.label} to talk`}
            </span>
          )}
        </span>
      </button>
      <button
        onClick={toggleMute}
        className={btn(muted)}
        aria-pressed={muted}
        aria-label={muted ? 'Unmute' : 'Mute'}
        title={muted ? 'Unmute' : 'Mute'}
      >
        {muted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
      </button>
      <button
        onClick={toggleDeafen}
        className={btn(deafened)}
        aria-pressed={deafened}
        aria-label={deafened ? 'Undeafen' : 'Deafen'}
        title={deafened ? 'Undeafen' : 'Deafen'}
      >
        {deafened ? <HeadphoneOff className="w-4 h-4" /> : <Headphones className="w-4 h-4" />}
      </button>
      {!callVisible && (
        <button
          onClick={leaveVoiceChannel}
          aria-label="Leave call"
          title="Leave call"
          className="w-8 h-8 rounded-lg flex items-center justify-center cursor-pointer transition-colors text-mention hover:bg-danger-500 hover:text-white"
        >
          <PhoneOff className="w-4 h-4" />
        </button>
      )}
    </div>
  );
}
