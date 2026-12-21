import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Maximize2, X } from '../ui/icons';
import { useVoiceStore } from '../../stores/useVoiceStore';

const VoiceCallView = lazy(() => import('./VoiceCallView'));

const KEY = 'camp-voice-popout';
const MIN_W = 320;
const MIN_H = 220;
type Box = { x: number; y: number; w: number; h: number };

/** Keep the window fully on screen (after a drag, a resize or a smaller browser window) */
function fit(b: Box): Box {
  const w = Math.min(Math.max(b.w, MIN_W), window.innerWidth - 16);
  const h = Math.min(Math.max(b.h, MIN_H), window.innerHeight - 16);
  return {
    w,
    h,
    x: Math.min(Math.max(8, b.x), window.innerWidth - w - 8),
    y: Math.min(Math.max(8, b.y), window.innerHeight - h - 8),
  };
}

function savedBox(): Box {
  try {
    const b = JSON.parse(localStorage.getItem(KEY) || 'null') as Box | null;
    if (b && [b.x, b.y, b.w, b.h].every(Number.isFinite)) return fit(b);
  } catch {
    /* fall through to the default corner */
  }
  return fit({ w: 420, h: 280, x: window.innerWidth - 420 - 24, y: window.innerHeight - 280 - 24 });
}

/**
 * The call in its own small window, opened with "Pop out": drag it by its bar, resize it from the
 * corner, and it stays where you leave it (remembered on this device). The call keeps running
 * whatever you open behind it.
 */
export default function VoicePopout({
  onExpand,
  onClose,
  onOpenDM,
}: {
  onExpand: () => void;
  onClose: () => void;
  onOpenDM?: (id: string) => void;
}) {
  const channelName = useVoiceStore((s) => s.channelName);
  const [box, setBox] = useState<Box>(savedBox);
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ px: number; py: number; x: number; y: number } | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(box));
    } catch {
      /* storage blocked: it just won't be remembered */
    }
  }, [box]);

  // resizing from the corner (CSS resize) and a smaller browser window both go through fit()
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() =>
      setBox((b) =>
        el.offsetWidth === b.w && el.offsetHeight === b.h ? b : fit({ ...b, w: el.offsetWidth, h: el.offsetHeight })
      )
    );
    ro.observe(el);
    const onWin = () => setBox((b) => fit(b));
    window.addEventListener('resize', onWin);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', onWin);
    };
  }, []);

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label={`Voice call: ${channelName ?? 'voice channel'}`}
      className="pop fixed z-40 rounded-xl overflow-hidden flex flex-col resize"
      style={{ left: box.x, top: box.y, width: box.w, height: box.h, minWidth: MIN_W, minHeight: MIN_H }}
    >
      <div
        className="h-9 shrink-0 pl-3 pr-1 flex items-center gap-2 bg-surface shadow-[0_1px_0_var(--line)] cursor-grab active:cursor-grabbing touch-none select-none"
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest('button')) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { px: e.clientX, py: e.clientY, x: box.x, y: box.y };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (d) setBox((b) => fit({ ...b, x: d.x + e.clientX - d.px, y: d.y + e.clientY - d.py }));
        }}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
      >
        <span className="w-2 h-2 rounded-full bg-online shrink-0" aria-hidden="true" />
        <span className="flex-1 min-w-0 text-fg text-[13px] font-semibold truncate">
          {channelName || 'Voice channel'}
        </span>
        <button
          type="button"
          onClick={onExpand}
          aria-label="Back to the call view"
          title="Back to the call view"
          className="w-7 h-7 rounded-lg flex items-center justify-center text-fg-3 hover:text-fg hover:bg-surface-2 cursor-pointer"
        >
          <Maximize2 className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close the pop-out (you stay in the call)"
          title="Close the pop-out (you stay in the call)"
          className="w-7 h-7 rounded-lg flex items-center justify-center text-fg-3 hover:text-fg hover:bg-surface-2 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
      <div className="flex-1 min-h-0 flex">
        <Suspense fallback={null}>
          <VoiceCallView headless onOpenDM={onOpenDM} />
        </Suspense>
      </div>
    </div>
  );
}
