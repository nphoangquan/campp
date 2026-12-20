import { useId } from 'react';

const OUTER =
  'M12 1.5c1.6 3.3 6.3 6 6.3 12.2a6.3 6.3 0 0 1-12.6 0c0-2.9 1.4-4.9 2.9-6.4.2 1.8 1 3 2.1 3.5C10.3 7.3 10.9 4.2 12 1.5Z';
const INNER =
  'M12 7.8c1.1 2.3 4.7 4.2 4.7 8.6a4.7 4.7 0 0 1-9.4 0c0-2 1-3.5 2.1-4.6.2 1.2.8 2 1.6 2.4-.1-2.6.2-4.7 1-6.4Z';

/**
 * The Camp Plus mark: a campfire flame with a plus carved into its bright inner flame, showing the
 * deep orange behind. Ember colours are fixed (DESIGN.md, Camp Plus). `live` makes the two flame
 * layers sway out of step; leave it off for small marks so lists don't flicker.
 */
export function PlusMark({ className = 'w-4 h-4', live = false }: { className?: string; live?: boolean }) {
  const id = useId();
  const outer = `${id}o`;
  const inner = `${id}i`;
  const cut = `${id}c`;
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className={`shrink-0 ${className}`}>
      <defs>
        <linearGradient id={outer} x1="0" y1="1" x2="0" y2="0">
          <stop offset="0" stopColor="var(--color-ember-deep)" />
          <stop offset=".45" stopColor="var(--color-ember)" />
          <stop offset="1" stopColor="var(--color-ember-gold)" />
        </linearGradient>
        <linearGradient id={inner} x1="0" y1="1" x2="0" y2="0">
          <stop offset="0" stopColor="var(--color-ember-light)" />
          <stop offset="1" stopColor="var(--color-ember-pale)" />
        </linearGradient>
        <mask id={cut} maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
          <rect width="24" height="24" fill="#fff" />
          <path d="M12 13.1v5.6M9.2 15.9h5.6" stroke="#000" strokeWidth="2.2" strokeLinecap="round" />
        </mask>
      </defs>
      <path fill={`url(#${outer})`} d={OUTER} className={live ? 'plus-flame' : undefined} />
      <path fill={`url(#${inner})`} mask={`url(#${cut})`} d={INNER} className={live ? 'plus-core' : undefined} />
    </svg>
  );
}

/** The chip next to the name of someone who has Camp Plus. */
export function PlusBadge() {
  return (
    <span
      title="Camp Plus member"
      className="shrink-0 inline-flex items-center gap-1.5 h-6 pl-1.5 pr-2 rounded-md bg-surface-2 text-fg text-[11px] font-semibold"
    >
      <PlusMark />
      Plus
    </span>
  );
}

/** Where the sparks start and how they drift. Fixed, so the fire looks the same on every open. */
const SPARKS = Array.from({ length: 30 }, (_, i) => {
  const r = (n: number) => (((Math.sin(i * 12.9898 + n * 78.233) * 43758.5453) % 1) + 1) % 1;
  return {
    x: r(1),
    size: r(2) > 0.7 ? 2 : 3,
    duration: `${2.4 + r(3) * 2.2}s`,
    delay: `${-r(4) * 4}s`,
    drift: `${(r(5) - 0.5) * 90}px`,
  };
});

/** Night sky dots; fixed like the sparks. */
const STARS = Array.from({ length: 40 }, (_, i) => {
  const r = (n: number) => (((Math.sin(i * 39.3467 + n * 11.135) * 24634.6345) % 1) + 1) % 1;
  return {
    left: `${r(1) * 100}%`,
    top: `${r(2) * 100}%`,
    size: r(5) > 0.8 ? 3 : 2,
    delay: `${-r(3) * 5}s`,
    duration: `${3 + r(4) * 3}s`,
  };
});

/** A twinkling night sky filling its box. Decorative. */
export function PlusStars({ className = 'absolute inset-0' }: { className?: string }) {
  return (
    <div aria-hidden="true" className={className}>
      {STARS.map((s, i) => (
        <i
          key={i}
          className="plus-star absolute rounded-full bg-white"
          style={{
            left: s.left,
            top: s.top,
            width: s.size,
            height: s.size,
            animationDelay: s.delay,
            animationDuration: s.duration,
          }}
        />
      ))}
    </div>
  );
}

/**
 * Firelight rising from the bottom of its box: a flickering warm wash, a breathing glow and sparks
 * that drift up `rise` px. Decorative; it stands still for people who ask for reduced motion.
 */
export function PlusFirelight({
  className = 'absolute inset-0',
  glowClassName = 'w-[340px] h-[200px] -bottom-[70px]',
  rise,
  wide = false,
}: {
  className?: string;
  glowClassName?: string;
  rise?: number;
  /** Sparks across the whole width (a fire wider than what sits on it), not just the middle. */
  wide?: boolean;
}) {
  return (
    <div aria-hidden="true" className={`overflow-hidden ${className}`}>
      <div className="plus-wash absolute inset-0" />
      <div className={`plus-glow absolute left-1/2 -translate-x-1/2 rounded-full ${glowClassName}`} />
      {(wide ? SPARKS : SPARKS.slice(0, 18)).map((s, i) => (
        <i
          key={i}
          className="plus-spark absolute -bottom-1.5 rounded-full motion-reduce:hidden"
          style={{
            left: `${wide ? 6 + s.x * 88 : 36 + s.x * 28}%`,
            width: s.size,
            height: s.size,
            animationDuration: s.duration,
            animationDelay: s.delay,
            ['--drift' as string]: s.drift,
            ['--rise' as string]: rise ? `${rise}px` : undefined,
          }}
        />
      ))}
    </div>
  );
}

/** The campfire strip at the top of the Plus page card and the Plus offer dialog. */
export function PlusCampfire({
  className = 'h-[200px]',
  markClassName = 'w-[88px] h-[88px]',
}: {
  className?: string;
  markClassName?: string;
}) {
  return (
    <div className={`relative isolate overflow-hidden bg-ember-night grid place-items-center ${className}`}>
      <PlusFirelight className="absolute inset-0 -z-[1]" />
      <PlusMark live className={`plus-mark-in ${markClassName}`} />
    </div>
  );
}
