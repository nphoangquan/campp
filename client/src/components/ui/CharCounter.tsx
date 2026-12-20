import { usePlus } from '../../utils/plus';

/** Longest message the server accepts: 2000, or 4000 with Camp Plus (server/src/config/plus.ts). */
export const MESSAGE_MAX = 2000;
export const PLUS_MESSAGE_MAX = 4000;

export const useMessageMax = (): number => (usePlus() ? PLUS_MESSAGE_MAX : MESSAGE_MAX);

/** Shows how many characters are left once a draft nears the limit; red (and announced) once it's over. */
export default function CharCounter({ length, max }: { length: number; max?: number }) {
  const fallback = useMessageMax();
  const left = (max ?? fallback) - length;
  if (left > 200) return null;
  const over = left < 0;
  return (
    <span
      role={over ? 'alert' : undefined}
      aria-live="polite"
      title={over ? `Too long: remove ${-left} characters to send` : `${left} characters left`}
      className={`shrink-0 text-xs tabular-nums font-medium px-1 ${over ? 'text-danger-500' : 'text-fg-3'}`}
    >
      {left}
    </span>
  );
}
