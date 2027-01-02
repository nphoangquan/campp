import { memo } from 'react';
import { identityColor } from '../../utils/identity';
import { isPictureValue } from '../../utils/picture';
import { field, hash } from '../../utils/pixelField';

const CELL = 12;
const COLS = 72; // 864px, wider than any card or dialog that shows a banner
const ROWS = 8;
const TONES = [0.14, 0.24, 0.36, 0.5];
const DUST = 22;

/** One still frame of Camp's pixel cloud, shaped by the server's id so each server keeps its own. */
function pixels(id: string) {
  let seed = 0;
  for (const ch of id) seed = (seed * 31 + ch.charCodeAt(0)) % 997;
  const cloud = TONES.map(() => '');
  for (let j = 0; j < ROWS; j++) {
    for (let i = 0; i < COLS; i++) {
      const v = field(i * 14, j * 14, seed) * 0.5 + 0.5;
      const over = v - (0.26 + (j / ROWS) * 0.72 + (hash(i + seed, j) - 0.5) * 0.35);
      if (over < 0) continue;
      const tone = Math.min(TONES.length - 1, Math.floor(over * 7));
      cloud[tone] += `M${i * CELL} ${j * CELL}h${CELL - 1}v${CELL - 1}h-${CELL - 1}z`;
    }
  }
  const dust = Array.from({ length: DUST }, (_, k) => ({
    x: Math.round(((k + hash(k, seed)) / DUST) * COLS * CELL),
    y: Math.round(20 + hash(seed, k) * 68),
    size: 2 + Math.floor(hash(k, seed + 1) * 3),
    gold: k % 3 === 0,
  }));
  return { cloud, dust };
}

const isLight = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return r * 0.299 + g * 0.587 + b * 0.114 > 150;
};

/**
 * Fills its box with the server's banner. Without a picture it draws Camp's pixel cloud: on the
 * colour the server picked, or on a quiet tint of the server's own colour when it picked none.
 */
function ServerBanner({ id, banner }: { id: string; banner?: string }) {
  if (isPictureValue(banner)) return <img src={banner} alt="" className="block w-full h-full object-cover" />;
  const { cloud, dust } = pixels(id);
  const own = identityColor(id);
  return (
    <svg
      aria-hidden="true"
      className="block w-full h-full"
      shapeRendering="crispEdges"
      style={
        banner
          ? { backgroundColor: banner, color: isLight(banner) ? '#121314' : '#ffffff' }
          : { backgroundColor: `color-mix(in oklab, ${own} 16%, var(--surface))`, color: own }
      }
    >
      {cloud.map((d, i) => (
        <path key={i} d={d} fill="currentColor" opacity={TONES[i] * (banner ? 0.6 : 1)} />
      ))}
      {dust.map((m, i) => (
        <rect
          key={i}
          x={m.x}
          y={m.y}
          width={m.size}
          height={m.size}
          fill={m.gold ? 'var(--tick-now)' : 'currentColor'}
          opacity={m.gold ? 1 : 0.5}
        />
      ))}
    </svg>
  );
}

export default memo(ServerBanner);
