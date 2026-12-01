/**
 * Camp's notification ping, synthesized (no audio file to load): two soft sine notes, a little
 * brighter for mentions than for "all messages". Rate-limited so a busy channel doesn't chatter.
 */
let ctx: AudioContext | null = null;
let last = 0;

export function playPing(kind: 'mention' | 'everyone' | 'here' | 'keyword' | 'all' | 'dm' = 'mention'): void {
  const now = Date.now();
  if (now - last < 1200) return;
  last = now;
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
    const notes = kind === 'all' ? [660, 880] : [880, 1320];
    const t0 = ctx.currentTime;
    notes.forEach((freq, i) => {
      const osc = ctx!.createOscillator();
      const gain = ctx!.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const start = t0 + i * 0.09;
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(kind === 'all' ? 0.06 : 0.1, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.22);
      osc.connect(gain).connect(ctx!.destination);
      osc.start(start);
      osc.stop(start + 0.25);
    });
  } catch {
    /* audio unavailable (autoplay rules before any click): stay silent */
  }
}
