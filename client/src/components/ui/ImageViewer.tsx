import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Link2,
  MoreHorizontal,
  X,
  ZoomIn,
  ZoomOut,
} from './icons';
import { avatarStyle, initials } from '../../utils/identity';
import { formatClock } from '../../utils/appearance';
import { formatBytes } from './AttachmentUploads';
import type { Attachment } from '../../types';

export interface ViewerState {
  /** Every picture of the message, so ← / → go through them */
  items: Attachment[];
  index: number;
  author?: { _id: string; displayName: string; avatar?: string };
  sentAt?: string;
}

const absolute = (url: string) => new URL(url, window.location.origin).toString();

/**
 * Full-screen picture viewer: who sent it and when at the top, the picture in the middle, and
 * one bar of actions at the bottom centre (zoom, save, open, copy, details, close).
 * Keys: Esc closes, ← / → move between the message's pictures, + / - zoom.
 */
export default function ImageViewer({ state, onClose }: { state: ViewerState; onClose: () => void }) {
  const [index, setIndex] = useState(state.index);
  const [zoomed, setZoomed] = useState(false);
  const [menu, setMenu] = useState(false);
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const pan = useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const item = state.items[index];
  const many = state.items.length > 1;

  const go = (step: number) => {
    if (!many) return;
    setIndex((i) => (i + step + state.items.length) % state.items.length);
    setZoomed(false);
    setNatural(null);
    setMenu(false);
  };

  useEffect(() => {
    dialog.current?.focus(); // keys work at once; no button lights up its tooltip
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (menu) setMenu(false);
        else onClose();
      } else if (e.key === 'ArrowLeft') go(-1);
      else if (e.key === 'ArrowRight') go(1);
      else if (e.key === '+' || e.key === '=') setZoomed(true);
      else if (e.key === '-') setZoomed(false);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  // zoomed in: start from the middle of the picture
  useEffect(() => {
    const el = scroller.current;
    if (zoomed && el) {
      el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2;
      el.scrollTop = (el.scrollHeight - el.clientHeight) / 2;
    }
  }, [zoomed]);

  const blobOf = async () => {
    const res = await fetch(item.url);
    if (!res.ok) throw new Error('fetch');
    return res.blob();
  };

  const save = async () => {
    try {
      const url = URL.createObjectURL(await blobOf());
      const a = document.createElement('a');
      a.href = url;
      a.download = item.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      window.open(item.url, '_blank', 'noopener');
    }
  };

  const copyImage = async () => {
    setMenu(false);
    try {
      let blob = await blobOf();
      if (blob.type !== 'image/png') {
        // the clipboard takes PNG everywhere
        const bmp = await createImageBitmap(blob);
        const c = document.createElement('canvas');
        c.width = bmp.width;
        c.height = bmp.height;
        c.getContext('2d')!.drawImage(bmp, 0, 0);
        blob = await new Promise<Blob>((r, j) => c.toBlob((b) => (b ? r(b) : j(new Error('png'))), 'image/png'));
      }
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      toast.success('Picture copied');
    } catch {
      toast.error("Couldn't copy the picture. Try Save instead.");
    }
  };

  const copyLink = async () => {
    setMenu(false);
    try {
      await navigator.clipboard.writeText(absolute(item.url));
      toast.success('Link copied');
    } catch {
      toast.error("Couldn't copy the link.");
    }
  };

  const w = item.width ?? natural?.w;
  const h = item.height ?? natural?.h;
  // zoomed: the real size, or twice the fitted size for small pictures
  const zoomWidth = w ? Math.max(w, Math.min(w * 2, window.innerWidth * 1.6)) : undefined;

  return createPortal(
    <div
      ref={dialog}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={`Picture: ${item.name}`}
      className="fixed inset-0 z-[130] bg-black/[0.94] text-white select-none outline-none"
      onMouseDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (menu) setMenu(false);
        else onClose();
      }}
    >
      {/* who sent it */}
      {state.author && (
        <div className="absolute top-0 left-0 z-10 flex items-center gap-3 px-5 py-4 pointer-events-none">
          <span
            className="w-9 h-9 rounded-full overflow-hidden flex items-center justify-center text-[13px] font-bold shrink-0"
            style={avatarStyle(state.author._id)}
          >
            {state.author.avatar ? (
              <img src={state.author.avatar} alt="" className="w-full h-full object-cover" />
            ) : (
              initials(state.author.displayName)
            )}
          </span>
          <span className="min-w-0">
            <span className="block text-[15px] font-semibold leading-tight truncate">{state.author.displayName}</span>
            {state.sentAt && <span className="block text-xs text-white/60 mt-0.5">{formatClock(state.sentAt)}</span>}
          </span>
        </div>
      )}

      {/* the picture */}
      {zoomed ? (
        <div
          ref={scroller}
          className="absolute inset-0 overflow-auto cursor-grab active:cursor-grabbing"
          onPointerDown={(e) => {
            const el = scroller.current!;
            pan.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop, moved: false };
            el.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            const p = pan.current;
            if (!p) return;
            const dx = e.clientX - p.x;
            const dy = e.clientY - p.y;
            if (Math.abs(dx) + Math.abs(dy) > 4) p.moved = true;
            scroller.current!.scrollLeft = p.left - dx;
            scroller.current!.scrollTop = p.top - dy;
          }}
          onPointerUp={() => {
            // a click (not a drag) zooms back out
            if (pan.current && !pan.current.moved) setZoomed(false);
            pan.current = null;
          }}
        >
          <div className="min-w-full min-h-full flex items-center justify-center p-16">
            <img src={item.url} alt={item.name} draggable={false} style={{ width: zoomWidth, maxWidth: 'none' }} />
          </div>
        </div>
      ) : (
        <div
          className="absolute inset-x-0 top-[72px] bottom-[88px] flex items-center justify-center px-16 pointer-events-none"
          aria-live="polite"
        >
          <img
            key={item.url}
            src={item.url}
            alt={item.name}
            draggable={false}
            onLoad={(e) => setNatural({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
            onClick={() => setZoomed(true)}
            className="max-w-full max-h-full object-contain rounded-md cursor-zoom-in pointer-events-auto shadow-[0_24px_64px_-16px_rgba(0,0,0,0.6)]"
          />
        </div>
      )}

      {/* previous / next */}
      {many && !zoomed && (
        <>
          <SideButton label="Previous picture" onClick={() => go(-1)} side="left">
            <ChevronLeft className="w-5 h-5" />
          </SideButton>
          <SideButton label="Next picture" onClick={() => go(1)} side="right">
            <ChevronRight className="w-5 h-5" />
          </SideButton>
        </>
      )}

      {/* actions, bottom centre */}
      <div className="absolute bottom-5 left-1/2 -translate-x-1/2 z-10 flex items-center gap-2">
        <div className="flex items-center gap-0.5 p-1 rounded-xl bg-[rgb(24_25_28/0.92)] ring-1 ring-white/10 shadow-[0_12px_32px_-8px_rgba(0,0,0,0.6)]">
          {many && (
            <span className="px-2.5 text-[13px] text-white/60 tabular-nums" aria-label="Picture number">
              {index + 1} / {state.items.length}
            </span>
          )}
          <BarButton label={zoomed ? 'Zoom out' : 'Zoom in'} onClick={() => setZoomed((z) => !z)}>
            {zoomed ? <ZoomOut className="w-[18px] h-[18px]" /> : <ZoomIn className="w-[18px] h-[18px]" />}
          </BarButton>
          <BarButton label="Save picture" onClick={() => void save()}>
            <Download className="w-[18px] h-[18px]" />
          </BarButton>
          <BarButton label="Open in browser" onClick={() => window.open(item.url, '_blank', 'noopener')}>
            <ExternalLink className="w-[18px] h-[18px]" />
          </BarButton>
          <div className="relative">
            <BarButton label="More" onClick={() => setMenu((m) => !m)} pressed={menu} noTip={menu}>
              <MoreHorizontal className="w-[18px] h-[18px]" />
            </BarButton>
            {menu && (
              <div
                role="menu"
                className="absolute bottom-full mb-2 left-1/2 -translate-x-1/2 w-60 p-1.5 rounded-xl bg-[rgb(24_25_28)] ring-1 ring-white/10 shadow-[0_12px_32px_-8px_rgba(0,0,0,0.6)]"
              >
                <MenuRow icon={<Copy className="w-4 h-4" />} label="Copy picture" onClick={() => void copyImage()} />
                <MenuRow icon={<Link2 className="w-4 h-4" />} label="Copy link" onClick={() => void copyLink()} />
                <div className="my-1.5 h-px bg-white/10" />
                <dl className="px-2.5 py-1.5 space-y-2 text-[13px]">
                  <div>
                    <dt className="text-white/50 text-xs">File name</dt>
                    <dd className="truncate select-text" title={item.name}>
                      {item.name}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-white/50 text-xs">Size</dt>
                    <dd className="tabular-nums">
                      {w && h ? `${w} × ${h} · ` : ''}
                      {formatBytes(item.size)}
                    </dd>
                  </div>
                </dl>
              </div>
            )}
          </div>
        </div>
        <div className="p-1 rounded-xl bg-[rgb(24_25_28/0.92)] ring-1 ring-white/10 shadow-[0_12px_32px_-8px_rgba(0,0,0,0.6)]">
          <BarButton label="Close (Esc)" onClick={onClose}>
            <X className="w-[18px] h-[18px]" />
          </BarButton>
        </div>
      </div>
    </div>,
    document.body
  );
}

function BarButton({
  label,
  onClick,
  children,
  pressed,
  noTip,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
  pressed?: boolean;
  noTip?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-pressed={pressed}
      className={`group relative w-9 h-9 rounded-lg flex items-center justify-center cursor-pointer transition-colors outline-none focus-visible:ring-2 focus-visible:ring-white/70 ${pressed ? 'bg-white/15 text-white' : 'text-white/75 hover:text-white hover:bg-white/10'}`}
    >
      {children}
      {!noTip && (
        <span
          role="tooltip"
          className="pointer-events-none absolute bottom-full mb-2.5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-lg bg-[rgb(24_25_28)] ring-1 ring-white/10 px-2.5 py-1.5 text-xs font-semibold text-white opacity-0 translate-y-1 transition-[opacity,transform] duration-150 group-hover:opacity-100 group-hover:translate-y-0 group-focus-visible:opacity-100 group-focus-visible:translate-y-0"
        >
          {label}
        </span>
      )}
    </button>
  );
}

function SideButton({
  label,
  onClick,
  side,
  children,
}: {
  label: string;
  onClick: () => void;
  side: 'left' | 'right';
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className={`absolute top-1/2 -translate-y-1/2 ${side === 'left' ? 'left-4' : 'right-4'} z-10 w-11 h-11 rounded-full bg-[rgb(24_25_28/0.8)] ring-1 ring-white/10 text-white/80 hover:text-white hover:bg-[rgb(40_41_45/0.9)] flex items-center justify-center cursor-pointer transition-colors outline-none focus-visible:ring-2 focus-visible:ring-white/70`}
    >
      {children}
    </button>
  );
}

function MenuRow({ icon, label, onClick }: { icon: ReactNode; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className="w-full h-9 px-2.5 rounded-lg flex items-center gap-2.5 text-[14px] text-white/85 hover:text-white hover:bg-white/10 cursor-pointer outline-none focus-visible:bg-white/10"
    >
      <span className="text-white/60">{icon}</span>
      {label}
    </button>
  );
}
