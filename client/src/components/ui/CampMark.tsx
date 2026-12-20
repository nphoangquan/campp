/**
 * Camp's mark: a C that talks (speech-bubble tail) with a gold dot for the one speaking.
 * The C follows the text colour, the dot the gold tick token, so it fits both themes.
 * The same drawing, on its dark tile, is public/favicon.svg and public/icon-192.png.
 */
export default function CampMark({
  size = 24,
  className,
  dotClassName,
}: {
  size?: number;
  className?: string;
  /** e.g. the loaders' pulse */
  dotClassName?: string;
}) {
  return (
    <svg width={size} height={size} viewBox="5 5 22 22" aria-hidden="true" className={className}>
      <path
        d="M22.1 10.9A8 8 0 1 0 22.1 21.1"
        fill="none"
        stroke="currentColor"
        strokeWidth="4.4"
        strokeLinecap="round"
      />
      <path d="M8.6 20.4 6.6 26.2 12.6 23.6Z" fill="currentColor" />
      <circle cx="22.4" cy="16" r="2.3" fill="var(--tick-now)" className={dotClassName} />
    </svg>
  );
}
