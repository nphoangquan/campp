import { useEffect, useState, type ReactNode } from 'react';
import { Switch } from '../settings/kit';
import VolumeSlider from '../ui/VolumeSlider';
import MicTest from './MicTest';
import { useVoiceSettings } from '../../services/voice/voiceSettings';
import { SOUNDS } from '../../services/voice/soundboard';
import { callQuality, sendSound, type CallQuality } from '../../services/voice/webrtcService';
import { useVoiceStore } from '../../stores/useVoiceStore';

/** The small panels that open above the call section of your bar (loaded when first opened) */
export type CallMenu = 'noise' | 'sounds' | 'quality';

const Panel = ({ title, children }: { title: string; children: ReactNode }) => (
  <div
    role="dialog"
    aria-label={title}
    className="pop absolute bottom-full mb-8 left-0 right-0 rounded-xl z-50 p-3.5 max-h-[calc(100vh-240px)] overflow-y-auto"
  >
    {children}
  </div>
);

export default function CallMenus({ menu }: { menu: CallMenu }) {
  return menu === 'noise' ? <NoisePanel /> : menu === 'sounds' ? <SoundPanel /> : <QualityPanel />;
}

/** Noise suppression on/off and a mic check, without leaving the call */
function NoisePanel() {
  const on = useVoiceSettings((s) => s.noiseSuppression);
  const set = useVoiceSettings((s) => s.set);
  return (
    <Panel title="Noise suppression">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold text-fg">Noise suppression</h3>
        {/* picking one clean-up step by hand is what the Custom input profile means */}
        <Switch
          checked={on}
          onChange={(noiseSuppression) => set({ noiseSuppression, inputProfile: 'custom' })}
          label="Noise suppression"
        />
      </div>
      <p className="text-[13px] text-fg-3 mt-1 mb-3.5 leading-snug">
        Cuts steady sounds like fans and keyboards, so people hear your voice.
      </p>
      <MicTest />
    </Panel>
  );
}

function SoundPanel() {
  const { suppressed, deafened } = useVoiceStore();
  const { soundVolume, set } = useVoiceSettings();
  const blocked = suppressed ? "You can't play sounds here." : deafened ? 'Undeafen to play sounds.' : null;
  return (
    <Panel title="Soundboard">
      <h3 className="text-sm font-semibold text-fg">Soundboard</h3>
      <p className="text-[13px] text-fg-3 mt-1 mb-3 leading-snug">{blocked ?? 'Everyone in the call hears it.'}</p>
      <div className="grid grid-cols-2 gap-1.5">
        {SOUNDS.map((s) => (
          <button
            key={s.id}
            type="button"
            disabled={!!blocked}
            onClick={() => sendSound(s.id)}
            className="h-10 px-2 rounded-lg bg-surface-2 text-[13px] font-semibold text-fg truncate cursor-pointer transition-colors hover:bg-raised active:scale-[.98] disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {s.label}
          </button>
        ))}
      </div>
      <div className="-mx-2.5 -mb-2 mt-2">
        <VolumeSlider label="Sounds, for you" value={soundVolume} onChange={(v) => set({ soundVolume: v })} />
      </div>
    </Panel>
  );
}

function QualityPanel() {
  const [q, setQ] = useState<CallQuality | null>(null);
  useEffect(() => {
    const look = () => void callQuality().then(setQ);
    look();
    const t = setInterval(look, 2000);
    return () => clearInterval(t);
  }, []);
  const rows: [string, string][] = !q
    ? []
    : [
        ['Connected to', `${q.linked} of ${q.others}`],
        ['Delay', q.ping === null ? 'Measuring' : `${q.ping} ms`],
        ['Lost sound', `${q.loss.toFixed(q.loss && q.loss < 10 ? 1 : 0)}%`],
        ['Route', q.relayed ? 'Through a relay' : 'Direct'],
      ];
  return (
    <Panel title="Connection">
      <h3 className="text-sm font-semibold text-fg">Connection</h3>
      {!q || q.others === 0 ? (
        <p className="text-[13px] text-fg-3 mt-1 leading-snug">
          {q ? "You're the only one here, so there's nothing to measure yet." : 'Checking…'}
        </p>
      ) : (
        <>
          <dl className="mt-2 space-y-1.5">
            {rows.map(([name, value]) => (
              <div key={name} className="flex justify-between gap-3 text-[13px]">
                <dt className="text-fg-3">{name}</dt>
                <dd className="text-fg font-medium tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
          <p className="text-xs text-fg-3 mt-2.5 leading-snug">
            Under 150 ms feels instant. Choppy sound? Turn off video or move closer to your Wi-Fi.
          </p>
        </>
      )}
    </Panel>
  );
}
