/** Longest message the server accepts (Message / DirectMessage content). */
export const MESSAGE_MAX = 2000;

/** Shows how many characters are left once a draft nears the limit; red (and announced) once it's over. */
export default function CharCounter({ length, max = MESSAGE_MAX }: { length: number; max?: number }) {
  const left = max - length;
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
