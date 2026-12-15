import { useEffect, useRef, useState } from 'react';
import { RadioRow } from '../ui/controls/Checkbox';
import { Card, Page, SettingRow, Switch, labelCls } from './kit';
import { Mic, Video } from '../ui/icons';
import Select from '../ui/controls/Select';
import Segmented from '../ui/controls/Segmented';
import { useVoiceStore } from '../../stores/useVoiceStore';
import {
  cameraConstraints,
  canPickOutput,
  getMic,
  keyLabel,
  levelMeter,
  listDevices,
  INPUT_PROFILES,
  deviceOptions,
  setInputProfile,
  useVoiceSettings,
} from '../../services/voice/voiceSettings';
import { setInputVolume, setMasterVolume } from '../../services/voice/webrtcService';

type Devices = Awaited<ReturnType<typeof listDevices>>;

/** Live mic check: a level bar with the sensitivity line on it; plays nothing back. */
function MicTest() {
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

function CameraPreview() {
  const cameraId = useVoiceSettings((x) => x.cameraId);
  const [on, setOn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (!on) return;
    let stream: MediaStream | null = null;
    let alive = true;
    navigator.mediaDevices
      .getUserMedia({ video: cameraConstraints(useVoiceSettings.getState()) })
      .then((st) => {
        if (!alive) return st.getTracks().forEach((t) => t.stop());
        stream = st;
        if (video.current) video.current.srcObject = st;
      })
      .catch(() => {
        setError('Camp can’t use your camera. Allow it in the browser’s site settings.');
        setOn(false);
      });
    return () => {
      alive = false;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [on, cameraId]);
  return (
    <div>
      <div className="aspect-video max-w-[360px] rounded-xl bg-bg overflow-hidden flex items-center justify-center">
        {on ? (
          <video ref={video} autoPlay muted playsInline className="w-full h-full object-cover -scale-x-100" />
        ) : (
          <Video className="w-8 h-8 text-fg-4" />
        )}
      </div>
      <button
        type="button"
        onClick={() => {
          setError(null);
          setOn(!on);
        }}
        className="mt-3 btn-secondary text-sm h-9 py-0"
      >
        {on ? 'Stop preview' : 'Preview camera'}
      </button>
      {error && <p className="text-xs text-mention mt-2">{error}</p>}
    </div>
  );
}

/** Records the next key press as the push-to-talk key (Esc cancels). */
function KeyRecorder() {
  const { pttKey, set } = useVoiceSettings();
  const [recording, setRecording] = useState(false);
  useEffect(() => {
    if (!recording) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key !== 'Escape') set({ pttKey: { code: e.code, label: keyLabel(e) } });
      setRecording(false);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [recording, set]);
  return (
    <button
      type="button"
      onClick={() => setRecording(true)}
      aria-live="polite"
      className={`h-9 min-w-[120px] px-3 rounded-lg text-sm font-semibold cursor-pointer ${
        recording ? 'bg-fg text-bg' : 'bg-surface-2 text-fg hover:bg-raised'
      }`}
    >
      {recording ? 'Press a key…' : <kbd className="font-sans">{pttKey.label}</kbd>}
    </button>
  );
}

export default function VoiceVideoPage() {
  const s = useVoiceSettings();
  const inputVolume = useVoiceStore((x) => x.inputVolume);
  const masterVolume = useVoiceStore((x) => x.masterVolume);
  const [devices, setDevices] = useState<Devices>({ audioinput: [], audiooutput: [], videoinput: [] });

  useEffect(() => {
    const load = () => void listDevices().then(setDevices);
    load();
    navigator.mediaDevices?.addEventListener?.('devicechange', load);
    return () => navigator.mediaDevices?.removeEventListener?.('devicechange', load);
  }, []);
  const unnamed = devices.audioinput.length > 0 && devices.audioinput.every((d) => !d.label);

  return (
    <Page
      title="Voice & Video"
      description="Your mic, speakers and camera on this device. Changes apply to a call you’re in right away."
    >
      <Card title="Devices">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <span className={labelCls}>Microphone</span>
            <Select
              ariaLabel="Microphone"
              value={s.inputId}
              onChange={(inputId) => s.set({ inputId })}
              options={deviceOptions(devices.audioinput, 'Microphone')}
            />
          </div>
          <div>
            <span className={labelCls}>Speakers</span>
            <Select
              ariaLabel="Speakers"
              value={s.outputId}
              disabled={!canPickOutput()}
              onChange={(outputId) => s.set({ outputId })}
              options={deviceOptions(devices.audiooutput, 'Speakers')}
            />
            {!canPickOutput() && (
              <p className="text-xs text-fg-3 mt-1.5">This browser always uses the system speakers.</p>
            )}
          </div>
        </div>
        {unnamed && (
          <p className="text-xs text-fg-3 mt-3">
            Device names show once you allow the microphone (try the mic test below).
          </p>
        )}
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            <span className={labelCls}>Input volume · {Math.round(inputVolume * 100)}%</span>
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round(inputVolume * 100)}
              onChange={(e) => setInputVolume(Number(e.target.value) / 100)}
              aria-label="Input volume"
              className="w-full accent-[var(--fg)] cursor-pointer"
            />
          </div>
          <div>
            <span className={labelCls}>Output volume · {Math.round(masterVolume * 100)}%</span>
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round(masterVolume * 100)}
              onChange={(e) => setMasterVolume(Number(e.target.value) / 100)}
              aria-label="Output volume"
              className="w-full accent-[var(--fg)] cursor-pointer"
            />
          </div>
        </div>
        <div className="mt-4">
          <MicTest />
        </div>
      </Card>

      <Card title="How your mic opens">
        <Segmented
          ariaLabel="Input mode"
          value={s.mode}
          onChange={(mode) => s.set({ mode })}
          options={[
            { value: 'voice', label: 'When I speak' },
            { value: 'ptt', label: 'Push to talk' },
          ]}
        />
        {s.mode === 'voice' ? (
          <div className="mt-4">
            <SettingRow
              title="Set sensitivity myself"
              description="Only sounds louder than the line come through, so keyboard clicks and fans stay out. Off = Camp sets the line itself from your room's background noise."
              control={
                <Switch
                  checked={s.sensitivity !== 'auto'}
                  onChange={(on) => s.set({ sensitivity: on ? 55 : 'auto' })}
                  label="Set sensitivity myself"
                />
              }
            />
            {s.sensitivity !== 'auto' && (
              <input
                type="range"
                min={20}
                max={90}
                value={s.sensitivity}
                onChange={(e) => s.set({ sensitivity: Number(e.target.value) })}
                aria-label="Sensitivity"
                className="mt-3 w-full accent-[var(--fg)] cursor-pointer"
              />
            )}
          </div>
        ) : (
          <div className="mt-4">
            <SettingRow
              title="Push-to-talk key"
              description="Hold it to talk, in any Camp window. Letters still type normally inside a text box."
              control={<KeyRecorder />}
            />
          </div>
        )}
      </Card>

      <Card
        title="Input profile"
        description="How your mic sounds to others. Done by your browser before anyone hears you."
      >
        <div className="space-y-1" role="radiogroup" aria-label="Input profile">
          {INPUT_PROFILES.map((p) => (
            <RadioRow
              key={p.value}
              name="input-profile"
              value={p.value}
              checked={s.inputProfile === p.value}
              onChange={() => setInputProfile(p.value)}
              label={p.label}
              description={p.hint}
            />
          ))}
        </div>
        {s.inputProfile === 'custom' && (
          <div className="divide-y divide-line mt-4 pt-1">
            {(
              [
                ['noiseSuppression', 'Noise suppression', 'Cuts steady background noise like fans.'],
                ['echoCancellation', 'Echo cancellation', 'Stops others hearing themselves through your speakers.'],
                ['autoGainControl', 'Automatic volume', 'Keeps your voice at an even level.'],
              ] as const
            ).map(([key, title, description]) => (
              <div key={key} className="py-3 first:pt-0 last:pb-0">
                <SettingRow
                  title={title}
                  description={description}
                  control={<Switch checked={s[key]} onChange={(v) => s.set({ [key]: v })} label={title} />}
                />
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card title="Camera">
        <div className="max-w-[360px] mb-4">
          <span className={labelCls}>Camera</span>
          <Select
            ariaLabel="Camera"
            value={s.cameraId}
            onChange={(cameraId) => s.set({ cameraId })}
            options={deviceOptions(devices.videoinput, 'Camera')}
          />
        </div>
        <CameraPreview />
      </Card>
    </Page>
  );
}
