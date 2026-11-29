import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react';

/**
 * For controlled inputs changed in code: call `placeCaret(pos)` together with the value
 * update and the caret lands at `pos` once React has written the new value. Uses a layout
 * effect rather than requestAnimationFrame, which stalls in background tabs.
 */
export function usePendingCaret(inputRef: RefObject<HTMLInputElement | null>, value: string) {
  const pending = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (pending.current === null || !el) return;
    const pos = Math.min(pending.current, el.value.length);
    pending.current = null;
    el.focus({ preventScroll: true });
    el.setSelectionRange(pos, pos);
  }, [value, inputRef]);
  return useCallback((pos: number) => {
    pending.current = pos;
  }, []);
}
