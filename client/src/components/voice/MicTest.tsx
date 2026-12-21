import { useEffect, useRef, useState } from 'react';
import { Mic } from '../ui/icons';
import { getMic, levelMeter, useVoiceSettings } from '../../services/voice/voiceSettings';

/** Live mic check: a level bar with the sensitivity line on it; plays nothing back. */
export default function MicTest() {
  const s = useVoiceSettings();
  const [on, setOn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  const [level, setLevel] = useState(0);

  useEffect(() => {
    if (!on) return;
    let stop = () => {};
    let raf = 0;
    let stream: MediaStream | null = null;
    let alive = true;
    getMic(s)
      .then((st) => {
        if (!alive) return st.getTracks().forEach((t) => t.stop());
        stream = st;
        const meter = levelMeter(st);
        stop = meter.stop;
        const tick = () => {
          setLevel(meter.read());
          raf = requestAnimationFrame(tick);
        };
        tick();
      })
      .catch(() => {
        setError('Camp can’t use your microphone. Allow it in the browser’s site settings.');
        setOn(false);
      });
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      stop();
      stream?.getTracks().forEach((t) => t.stop());
    };
    // reopen when the mic or its clean-up changes
  }, [on, s.inputId, s.echoCancellation, s.noiseSuppression, s.autoGainControl]); // eslint-disable-line react-hooks/exhaustive-deps

  const threshold = s.sensitivity === 'auto' ? null : s.sensitivity;
  // shortcut: automatic mode shows the lowest line a call uses (45); a call also learns the room's noise, which this short test doesn't
  const passes = threshold === null ? level >= 45 : level >= threshold;
  return (
    <div>
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => {
            setError(null);
            setOn(!on);
          }}
          className={`h-9 px-3 rounded-lg text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0 ${
            on ? 'bg-fg text-bg' : 'bg-surface-2 text-fg hover:bg-raised'
          }`}
        >
          <Mic className="w-4 h-4" /> {on ? 'Stop test' : 'Test mic'}
        </button>
        <div
          ref={bar}
          role="meter"
          aria-label="Microphone level"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(level)}
          className="relative flex-1 h-3 rounded-full bg-surface-2 overflow-hidden"
        >
          <div
            className={`absolute inset-y-0 left-0 rounded-full transition-[width] duration-75 ${passes ? 'bg-online' : 'bg-fg-4'}`}
            style={{ width: `${on ? level : 0}%` }}
          />
          {threshold !== null && (
            <div
              className="absolute inset-y-[-2px] w-[2px] bg-fg"
              style={{ left: `${threshold}%` }}
              aria-hidden="true"
            />
          )}
        </div>
      </div>
      <p className="text-xs text-fg-3 mt-2" aria-live="polite">
        {error ??
          (on ? (passes ? 'Others would hear this.' : 'Too quiet to come through.') : 'Speak to see how loud you are.')}
      </p>
    </div>
  );
}
