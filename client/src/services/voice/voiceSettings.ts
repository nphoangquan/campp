import { create } from 'zustand';

/**
 * Voice & Video settings for this device: which mic / speakers / camera, the browser's audio
 * clean-up, and how the mic opens — on voice (optionally above a set loudness) or only while a
 * push-to-talk key is held. webrtcService reads these when it opens the mic and on every tick.
 */
export type InputMode = 'voice' | 'ptt';
/** isolation = all browser clean-up on; studio = all off (music, good mics); custom = pick */
export type InputProfile = 'isolation' | 'studio' | 'custom';
export interface PttKey {
  code: string;
  label: string;
}
export interface VoiceSettings {
  inputId: string;
  outputId: string;
  cameraId: string;
  echoCancellation: boolean;
  noiseSuppression: boolean;
  autoGainControl: boolean;
  inputProfile: InputProfile;
  mode: InputMode;
  pttKey: PttKey;
  /** 'auto' = always open while unmuted; a number = open only above this level (0–100) */
  sensitivity: 'auto' | number;
  /** How loud soundboard sounds play for you (0–1) */
  soundVolume: number;
}

const KEY = 'camp-voice-settings';
const DEFAULTS: VoiceSettings = {
  inputId: '',
  outputId: '',
  cameraId: '',
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
  inputProfile: 'isolation',
  mode: 'voice',
  pttKey: { code: 'Backquote', label: '`' },
  sensitivity: 'auto',
  soundVolume: 1,
};

function read(): VoiceSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || '{}') as Partial<VoiceSettings>;
    const s = { ...DEFAULTS, ...saved };
    if (!saved.inputProfile) {
      // saved before profiles existed: name what the switches already are
      const on = [s.echoCancellation, s.noiseSuppression, s.autoGainControl];
      s.inputProfile = on.every(Boolean) ? 'isolation' : on.some(Boolean) ? 'custom' : 'studio';
    }
    return s;
  } catch {
    return DEFAULTS;
  }
}

interface State extends VoiceSettings {
  set: (patch: Partial<VoiceSettings>) => void;
}

export const useVoiceSettings = create<State>((set, get) => ({
  ...read(),
  set: (patch) => {
    set(patch);
    const { set: _omit, ...rest } = get();
    void _omit;
    localStorage.setItem(KEY, JSON.stringify(rest));
  },
}));

/** Pick a profile: isolation and studio set the clean-up switches; custom keeps them as they are */
export function setInputProfile(p: InputProfile): void {
  const on = p === 'isolation';
  useVoiceSettings
    .getState()
    .set(
      p === 'custom'
        ? { inputProfile: p }
        : { inputProfile: p, echoCancellation: on, noiseSuppression: on, autoGainControl: on }
    );
}

export const INPUT_PROFILES: { value: InputProfile; label: string; hint: string }[] = [
  { value: 'isolation', label: 'Voice isolation', hint: 'Your voice, with background noise and echo cut out' },
  { value: 'studio', label: 'Studio', hint: 'Untouched sound, for music or a good mic' },
  { value: 'custom', label: 'Custom', hint: 'Choose each clean-up step yourself' },
];

/** getUserMedia audio constraints for the chosen mic and clean-up options */
export function micConstraints(s: VoiceSettings = useVoiceSettings.getState()): MediaTrackConstraints {
  return {
    ...(s.inputId ? { deviceId: { exact: s.inputId } } : {}),
    echoCancellation: s.echoCancellation,
    noiseSuppression: s.noiseSuppression,
    autoGainControl: s.autoGainControl,
  };
}

export function cameraConstraints(s: VoiceSettings = useVoiceSettings.getState()): MediaTrackConstraints | true {
  return s.cameraId ? { deviceId: { exact: s.cameraId } } : true;
}

/** Ask for a mic with the saved settings; if the saved device is gone, fall back to the default. */
export async function getMic(s: VoiceSettings = useVoiceSettings.getState()): Promise<MediaStream> {
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: micConstraints(s), video: false });
  } catch (err) {
    if (s.inputId && (err as DOMException)?.name === 'OverconstrainedError') {
      return navigator.mediaDevices.getUserMedia({ audio: micConstraints({ ...s, inputId: '' }), video: false });
    }
    throw err;
  }
}

export const canPickOutput = (): boolean =>
  typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype;

/** Route an <audio> element to the chosen speakers (where the browser allows it). */
export async function routeToOutput(el: HTMLMediaElement, outputId = useVoiceSettings.getState().outputId) {
  if (!canPickOutput()) return;
  try {
    await (el as HTMLMediaElement & { setSinkId: (id: string) => Promise<void> }).setSinkId(outputId || 'default');
  } catch {
    /* device unplugged: the browser keeps the default */
  }
}

/** A device list for a picker: "Default" first, then each device (named once access is allowed) */
export const deviceOptions = (list: MediaDeviceInfo[], fallback: string) => [
  { value: '', label: 'Default', hint: 'Whatever your system uses' },
  ...list
    .filter((d) => d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications')
    .map((d, i) => ({ value: d.deviceId, label: d.label || `${fallback} ${i + 1}` })),
];

/** Mic, speaker and camera lists. Labels only appear once the site has mic/camera access. */
export async function listDevices(): Promise<Record<'audioinput' | 'audiooutput' | 'videoinput', MediaDeviceInfo[]>> {
  const all = navigator.mediaDevices?.enumerateDevices ? await navigator.mediaDevices.enumerateDevices() : [];
  return {
    audioinput: all.filter((d) => d.kind === 'audioinput'),
    audiooutput: all.filter((d) => d.kind === 'audiooutput'),
    videoinput: all.filter((d) => d.kind === 'videoinput'),
  };
}

/**
 * Loudness of a mic stream on a 0–100 scale (≈ dBFS + 100), the same scale the sensitivity
 * threshold uses. Returns a function that reads it now.
 */
export function levelMeter(stream: MediaStream): { read: () => number; stop: () => void } {
  const ctx = new AudioContext();
  // made after waiting for the mic, Chrome may start it suspended: it would read 0 forever
  if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
  const src = ctx.createMediaStreamSource(stream);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  src.connect(analyser);
  const buf = new Float32Array(analyser.fftSize);
  return {
    read: () => {
      analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) sum += v * v;
      const rms = Math.sqrt(sum / buf.length);
      const db = rms > 0 ? 20 * Math.log10(rms) : -100;
      return Math.max(0, Math.min(100, db + 100));
    },
    stop: () => void ctx.close().catch(() => {}),
  };
}

/** A readable name for a key code ("Space", "F", "`", "Mouse 4"…) */
export function keyLabel(e: KeyboardEvent): string {
  if (e.code === 'Space') return 'Space';
  if (e.key.length === 1) return e.key.toUpperCase();
  return e.key.replace(/^Arrow/, '').replace('Control', 'Ctrl');
}
