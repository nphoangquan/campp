/**
 * Scrollbars stay hidden until something scrolls: while an element (or the page) is scrolling it
 * gets `data-scrolling`, which globals.css uses to show the thumb, and the mark is cleared shortly
 * after scrolling stops. One capturing listener covers every scroll container in the app.
 * A data attribute, not a class, because React rewrites className on re-render.
 */
const HIDE_AFTER_MS = 900;

export function installAutoHideScrollbars(): void {
  const timers = new WeakMap<Element, number>();
  document.addEventListener(
    'scroll',
    (e) => {
      const el = e.target === document ? document.documentElement : (e.target as Element);
      if (!(el instanceof Element)) return;
      if (!el.hasAttribute('data-scrolling')) el.setAttribute('data-scrolling', '');
      window.clearTimeout(timers.get(el));
      timers.set(
        el,
        window.setTimeout(() => el.removeAttribute('data-scrolling'), HIDE_AFTER_MS)
      );
    },
    { capture: true, passive: true }
  );
}
