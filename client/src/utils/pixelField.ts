/* The pixel cloud's shape, shared by the moving AmbientField and the still server banner. */

/** Cheap smooth field: a few drifting sine waves, -1..1 */
export function field(x: number, y: number, t: number) {
  return (
    Math.sin(x * 0.011 + t * 0.21) * 0.5 +
    Math.sin(x * 0.023 - y * 0.017 - t * 0.13) * 0.3 +
    Math.sin((x + y) * 0.037 + t * 0.34) * 0.2
  );
}

/** Stable per-cell hash, 0..1, so the dither pattern holds still between ticks */
export function hash(i: number, j: number) {
  const s = Math.sin(i * 127.1 + j * 311.7) * 43758.5453;
  return s - Math.floor(s);
}
