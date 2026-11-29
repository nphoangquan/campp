interface Props {
  message?: string;
}

/**
 * Full-screen loader. Mirrors the static one in index.html (shown before React starts) pixel for
 * pixel, page background and all, so the handover between the two is invisible in both themes.
 */
export default function AppLoader({ message }: Props) {
  return (
    <div
      className="fixed inset-0 h-full min-h-dvh w-full overflow-hidden bg-bg text-fg flex flex-col items-center justify-center gap-5"
      role="status"
      aria-live="polite"
      aria-label={message || 'Loading'}
    >
      <div className="flex items-center gap-3.5" aria-hidden="true">
        <span className="block w-px h-12 bg-current" />
        <span className="block w-7 h-[7px] border-y-2 border-tick-now animate-[al-pulse_1s_ease-in-out_infinite_alternate] motion-reduce:animate-none" />
        <span className="font-bold text-[20px] leading-none tracking-[-0.01em]">CAMP</span>
      </div>
      {message && <p className="text-fg-3 text-sm max-w-[32ch] text-center px-6">{message}</p>}
    </div>
  );
}
