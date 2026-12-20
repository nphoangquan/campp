/**
 * The soundboard: short sounds made on the spot with Web Audio (no files to load or license).
 * The server only passes the id on, so each app plays it at that person's own volume.
 */
import { useVoiceSettings } from './voiceSettings';

interface Kit {
  /** A note sliding from `from` to `to` Hz */
  tone: (at: number, length: number, from: number, to: number, loud: number, type?: OscillatorType) => void;
  /** A burst of hiss around `pitch` Hz (claps, cymbals) */
  hiss: (at: number, length: number, pitch: number, loud: number, kind?: BiquadFilterType) => void;
}

export const SOUNDS: { id: string; label: string; make: (k: Kit) => void }[] = [
  {
    id: 'quack',
    label: 'Quack',
    make: ({ tone }) =>
      [0, 0.22].forEach((t) => {
        tone(t, 0.16, 480, 260, 0.22, 'sawtooth');
        tone(t, 0.14, 960, 620, 0.1, 'square');
      }),
  },
  {
    id: 'air-horn',
    label: 'Air horn',
    make: ({ tone }) =>
      [
        [0, 0.14],
        [0.2, 0.14],
        [0.4, 0.75],
      ].forEach(([t, len]) => [466, 587, 698].forEach((f) => tone(t, len, f, f * 0.98, 0.11, 'sawtooth'))),
  },
  {
    id: 'applause',
    label: 'Applause',
    make: ({ hiss }) => {
      for (let i = 0; i < 46; i++)
        hiss(i * 0.04 + (i % 3) * 0.012, 0.05, 1100 + ((i * 397) % 1500), 0.5 * (1 - i / 60), 'bandpass');
    },
  },
  {
    id: 'crickets',
    label: 'Crickets',
    make: ({ tone }) => {
      for (let chirp = 0; chirp < 3; chirp++)
        for (let i = 0; i < 4; i++) tone(chirp * 0.6 + i * 0.055, 0.04, 4300, 4500, 0.2);
    },
  },
  {
    id: 'sad-trombone',
    label: 'Sad trombone',
    make: ({ tone }) =>
      [
        [0, 0.3, 294],
        [0.34, 0.3, 277],
        [0.68, 0.3, 262],
        [1.02, 0.95, 247],
      ].forEach(([t, len, f], i) => {
        tone(t, len, f, i === 3 ? f * 0.86 : f * 0.97, 0.2, 'sawtooth');
        tone(t, len, f / 2, (f / 2) * 0.97, 0.12, 'triangle');
      }),
  },
  {
    id: 'ba-dum-tss',
    label: 'Ba dum tss',
    make: ({ tone, hiss }) => {
      tone(0, 0.18, 210, 110, 0.5);
      tone(0.2, 0.2, 150, 70, 0.55);
      tone(0.46, 0.2, 110, 50, 0.4);
      hiss(0.46, 0.9, 6500, 0.35, 'highpass');
    },
  },
];

let ctx: AudioContext | null = null;

/** Play one at `volume` (0–1) and return its name, or null when this version doesn't know it. */
export function playSound(id: string, volume: number): string | null {
  const sound = SOUNDS.find((s) => s.id === id);
  if (!sound) return null;
  const { outputId, soundVolume } = useVoiceSettings.getState();
  const level = volume * soundVolume;
  if (level <= 0) return sound.label;
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
    const c = ctx as AudioContext & { setSinkId?: (id: string) => Promise<void> };
    void c.setSinkId?.(outputId).catch(() => {}); // unplugged speakers: the default plays it
    const out = c.createGain();
    out.gain.value = level * 0.6;
    out.connect(c.destination);
    const t0 = c.currentTime + 0.02;
    // quick in, smooth out, so nothing clicks
    const shape = (at: number, length: number, loud: number) => {
      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, t0 + at);
      g.gain.exponentialRampToValueAtTime(loud, t0 + at + 0.008);
      g.gain.setValueAtTime(loud, t0 + at + length * 0.6);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + length);
      g.connect(out);
      return g;
    };
    sound.make({
      tone: (at, length, from, to, loud, type = 'sine') => {
        const o = c.createOscillator();
        o.type = type;
        o.frequency.setValueAtTime(from, t0 + at);
        o.frequency.exponentialRampToValueAtTime(to, t0 + at + length);
        o.connect(shape(at, length, loud));
        o.start(t0 + at);
        o.stop(t0 + at + length);
      },
      hiss: (at, length, pitch, loud, kind = 'bandpass') => {
        const buf = c.createBuffer(1, Math.ceil(c.sampleRate * length), c.sampleRate);
        const data = buf.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
        const src = c.createBufferSource();
        src.buffer = buf;
        const f = c.createBiquadFilter();
        f.type = kind;
        f.frequency.value = pitch;
        src.connect(f).connect(shape(at, length, loud));
        src.start(t0 + at);
      },
    });
  } catch {
    /* no audio output: stay silent */
  }
  return sound.label;
}
