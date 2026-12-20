import { useRef } from 'react';
import { create } from 'zustand';

/** Channel / DM sidebar width: drag its edge between these, double-click (or Home) for the default */
export const SIDEBAR_MIN = 200;
export const SIDEBAR_MAX = 380;
export const SIDEBAR_DEFAULT = 240;
const KEY = 'camp-sidebar-width';

const clamp = (w: number) => Math.round(Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, w)));
const saved = () => {
  const n = Number(localStorage.getItem(KEY));
  return Number.isFinite(n) && n > 0 ? clamp(n) : SIDEBAR_DEFAULT;
};

/** One width for both sidebars (servers and DMs), kept on this device */
export const useSidebarWidth = create<{ width: number; setWidth: (w: number) => void }>((set) => ({
  width: saved(),
  setWidth: (w) => {
    const width = clamp(w);
    try {
      localStorage.setItem(KEY, String(width));
    } catch {
      /* storage blocked: it just won't be remembered */
    }
    set({ width });
  },
}));

/**
 * The grab strip on the sidebar's right edge: drag to resize (mouse or touch), or focus it and
 * use the arrow keys. Sits over the edge, so it takes no room in the layout.
 */
export default function SidebarResizer() {
  const width = useSidebarWidth((s) => s.width);
  const setWidth = useSidebarWidth((s) => s.setWidth);
  const drag = useRef<{ x: number; w: number } | null>(null);

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize sidebar"
      aria-valuemin={SIDEBAR_MIN}
      aria-valuemax={SIDEBAR_MAX}
      aria-valuenow={width}
      tabIndex={0}
      title="Drag to resize · double-click to reset"
      className="group/resize absolute top-0 bottom-0 -right-1 w-2 z-20 cursor-col-resize touch-none outline-none"
      onPointerDown={(e) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, w: width };
        document.body.style.userSelect = 'none';
      }}
      onPointerMove={(e) => {
        if (drag.current) setWidth(drag.current.w + e.clientX - drag.current.x);
      }}
      onPointerUp={() => {
        drag.current = null;
        document.body.style.userSelect = '';
      }}
      onPointerCancel={() => {
        drag.current = null;
        document.body.style.userSelect = '';
      }}
      onDoubleClick={() => setWidth(SIDEBAR_DEFAULT)}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 40 : 10;
        if (e.key === 'ArrowLeft') setWidth(width - step);
        else if (e.key === 'ArrowRight') setWidth(width + step);
        else if (e.key === 'Home') setWidth(SIDEBAR_DEFAULT);
        else return;
        e.preventDefault();
      }}
    >
      {/* a thin line that shows on hover, while dragging and on keyboard focus */}
      <span className="absolute top-0 bottom-0 left-1/2 -translate-x-1/2 w-0.5 rounded-full bg-transparent transition-colors group-hover/resize:bg-line-strong group-active/resize:bg-link group-focus-visible/resize:bg-link" />
    </div>
  );
}
