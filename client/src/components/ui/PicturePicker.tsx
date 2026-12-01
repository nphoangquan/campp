import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import { X, ZoomIn, ZoomOut } from './icons';
import { uploadFile, type UploadedFile } from '../../services/upload';

/**
 * Picking a picture for an avatar, banner or server icon: choose a file, frame it (drag to move,
 * zoom with the slider, wheel or +/-), and it's uploaded through /api/media, which cleans it
 * (no EXIF/GPS) and makes the sizes. GIFs skip framing so they keep moving; the server centres them.
 */
export type PictureKind = 'avatar' | 'banner' | 'server_icon' | 'server_banner';

interface KindSpec {
  title: string;
  aspect: number;
  mask: 'circle' | 'rounded' | 'rect';
  out: [number, number];
  maxBytes: number;
  /** Which size to keep: avatars and icons use 256 (sharp at every size they show) */
  pick: (u: UploadedFile) => string;
}

const MB = 1024 * 1024;
const SPECS: Record<PictureKind, KindSpec> = {
  avatar: {
    title: 'Frame your picture',
    aspect: 1,
    mask: 'circle',
    out: [1024, 1024],
    maxBytes: 8 * MB,
    pick: (u) => u.variants['256'] ?? u.url,
  },
  server_icon: {
    title: 'Frame the server icon',
    aspect: 1,
    mask: 'rounded',
    out: [1024, 1024],
    maxBytes: 8 * MB,
    pick: (u) => u.variants['256'] ?? u.url,
  },
  banner: {
    title: 'Frame your banner',
    aspect: 3,
    mask: 'rect',
    out: [1920, 640],
    maxBytes: 10 * MB,
    pick: (u) => u.url,
  },
  server_banner: {
    title: 'Frame the server banner',
    aspect: 16 / 9,
    mask: 'rect',
    out: [1920, 1080],
    maxBytes: 10 * MB,
    pick: (u) => u.url,
  },
};

const ACCEPT = 'image/png,image/jpeg,image/webp,image/gif,image/avif';
const MAX_ZOOM = 4;

/**
 * const picker = usePicturePicker('avatar', (url) => setAvatar(url));
 * <button onClick={picker.open} disabled={picker.busy}>…</button> {picker.ui}
 */
export function usePicturePicker(kind: PictureKind, onPicked: (url: string, upload: UploadedFile) => void) {
  const spec = SPECS[kind];
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const picked = useRef(onPicked);
  picked.current = onPicked;

  const send = useCallback(
    async (f: File, onProgress?: (p: number) => void) => {
      const up = await uploadFile(f, kind, { onProgress });
      picked.current(spec.pick(up), up);
    },
    [kind, spec]
  );

  const choose = async (f: File | undefined) => {
    if (!f) return;
    if (!ACCEPT.split(',').includes(f.type)) {
      toast.error('Pick a JPG, PNG, WebP, GIF or AVIF picture.');
      return;
    }
    if (f.size > spec.maxBytes) {
      toast.error(`That picture is over ${spec.maxBytes / MB} MB. Try a smaller one.`);
      return;
    }
    if (f.type === 'image/gif') {
      // framing would freeze the animation: send it whole, the server crops around the subject
      setBusy(true);
      try {
        await send(f);
      } catch (err) {
        toast.error((err as Error).message);
      } finally {
        setBusy(false);
      }
      return;
    }
    setFile(f);
  };

  const ui: ReactNode = (
    <>
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPT}
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          void choose(f);
        }}
      />
      {file && (
        <CropDialog
          file={file}
          spec={spec}
          onCancel={() => setFile(null)}
          onBusy={setBusy}
          onCropped={async (blob, onProgress) => {
            const name = file.name.replace(/\.[^.]*$/, '') + (blob.type === 'image/webp' ? '.webp' : '.jpg');
            await send(new File([blob], name, { type: blob.type }), onProgress);
            setFile(null);
          }}
        />
      )}
    </>
  );

  return { open: () => inputRef.current?.click(), busy: busy || !!file, ui };
}

// ------------------------------------------------------------------------------- framing

interface View {
  zoom: number;
  x: number;
  y: number;
}

function CropDialog({
  file,
  spec,
  onCancel,
  onCropped,
  onBusy,
}: {
  file: File;
  spec: KindSpec;
  onCancel: () => void;
  onCropped: (blob: Blob, onProgress: (p: number) => void) => Promise<void>;
  onBusy: (b: boolean) => void;
}) {
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [view, setView] = useState<View>({ zoom: 1, x: 0, y: 0 });
  const [progress, setProgress] = useState<number | null>(null);
  const drag = useRef<{ px: number; py: number; x: number; y: number } | null>(null);

  // the hole is the part that's kept; around it a margin shows what's left out
  const hw = Math.min(spec.aspect >= 1.5 ? 420 : 280, window.innerWidth - 96);
  const hh = Math.round(hw / spec.aspect);
  const pad = 24;

  useEffect(() => {
    let live = true;
    const url = URL.createObjectURL(file);
    const el = new Image();
    el.onload = () => live && setImg(el);
    el.onerror = () => {
      if (!live) return; // the link was let go on purpose (closed, or React re-running the effect)
      toast.error("That picture couldn't be opened. Try a different file.");
      onCancel();
    };
    el.src = url;
    return () => {
      live = false;
      URL.revokeObjectURL(url);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file]);

  const scaleOf = useCallback(
    (zoom: number) => (img ? Math.max(hw / img.naturalWidth, hh / img.naturalHeight) * zoom : 1),
    [img, hw, hh]
  );

  /** keep the picture covering the hole */
  const clamp = useCallback(
    (v: View): View => {
      if (!img) return v;
      const s = scaleOf(v.zoom);
      const dw = img.naturalWidth * s;
      const dh = img.naturalHeight * s;
      return {
        zoom: v.zoom,
        x: Math.min(0, Math.max(hw - dw, v.x)),
        y: Math.min(0, Math.max(hh - dh, v.y)),
      };
    },
    [img, scaleOf, hw, hh]
  );

  // start centred
  useEffect(() => {
    if (!img) return;
    const s = scaleOf(1);
    setView({ zoom: 1, x: (hw - img.naturalWidth * s) / 2, y: (hh - img.naturalHeight * s) / 2 });
  }, [img, scaleOf, hw, hh]);

  /** zoom around the middle of the hole */
  const zoomTo = useCallback(
    (z: number) =>
      setView((v) => {
        const zoom = Math.min(MAX_ZOOM, Math.max(1, z));
        const s0 = scaleOf(v.zoom);
        const s1 = scaleOf(zoom);
        const cx = (hw / 2 - v.x) / s0;
        const cy = (hh / 2 - v.y) / s0;
        return clamp({ zoom, x: hw / 2 - cx * s1, y: hh / 2 - cy * s1 });
      }),
    [scaleOf, clamp, hw, hh]
  );

  const uploading = progress !== null;

  const save = async () => {
    if (!img || uploading) return;
    const s = scaleOf(view.zoom);
    const [ow, oh] = spec.out;
    const canvas = document.createElement('canvas');
    // never upscale past the source pixels inside the hole (the server makes the final sizes)
    canvas.width = Math.max(1, Math.round(Math.min(ow, hw / s)));
    canvas.height = Math.max(1, Math.round((canvas.width * oh) / ow));
    const ctx = canvas.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, -view.x / s, -view.y / s, hw / s, hh / s, 0, 0, canvas.width, canvas.height);
    const blob =
      (await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/webp', 0.92))) ??
      (await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.92)));
    if (!blob) {
      toast.error("Couldn't prepare the picture. Try again.");
      return;
    }
    setProgress(0);
    onBusy(true);
    try {
      await onCropped(blob, setProgress);
    } catch (err) {
      toast.error((err as Error).message || 'Upload failed. Try again.');
      setProgress(null);
    } finally {
      onBusy(false);
    }
  };

  const close = () => !uploading && onCancel();
  const s = scaleOf(view.zoom);

  return createPortal(
    <div
      className="fixed inset-0 z-[120] bg-black/55 flex items-center justify-center px-4"
      onMouseDown={(e) => e.target === e.currentTarget && close()}
      onKeyDown={(e) => {
        if (e.key === 'Escape') close();
        if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) void save();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="crop-title"
        className="pop rounded-xl overflow-hidden"
        style={{ width: hw + pad * 2 + 2 }}
      >
        <div className="px-5 pt-4 pb-3 flex items-center gap-3">
          <h2 id="crop-title" className="flex-1 text-fg font-bold text-[17px]">
            {spec.title}
          </h2>
          <button
            type="button"
            onClick={close}
            disabled={uploading}
            aria-label="Close"
            className="-mr-1.5 w-8 h-8 rounded-lg flex items-center justify-center text-fg-3 hover:text-fg hover:bg-surface-2 cursor-pointer disabled:opacity-40 disabled:cursor-default"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div
          tabIndex={0}
          aria-label="Picture position. Drag, or use the arrow keys; + and - zoom."
          className="relative mx-auto overflow-hidden bg-[#0b0b0d] cursor-grab active:cursor-grabbing touch-none select-none outline-none focus-visible:ring-2 focus-visible:ring-[var(--fg)] focus-visible:ring-inset"
          style={{ width: hw + pad * 2, height: hh + pad * 2 }}
          onPointerDown={(e) => {
            if (uploading) return;
            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
            drag.current = { px: e.clientX, py: e.clientY, x: view.x, y: view.y };
          }}
          onPointerMove={(e) => {
            const d = drag.current;
            if (!d) return;
            setView((v) => clamp({ ...v, x: d.x + e.clientX - d.px, y: d.y + e.clientY - d.py }));
          }}
          onPointerUp={() => (drag.current = null)}
          onPointerCancel={() => (drag.current = null)}
          onWheel={(e) => !uploading && zoomTo(view.zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1))}
          onKeyDown={(e) => {
            if (uploading) return;
            const step = e.shiftKey ? 40 : 10;
            const moves: Record<string, [number, number]> = {
              ArrowLeft: [step, 0],
              ArrowRight: [-step, 0],
              ArrowUp: [0, step],
              ArrowDown: [0, -step],
            };
            if (moves[e.key]) {
              e.preventDefault();
              const [dx, dy] = moves[e.key];
              setView((v) => clamp({ ...v, x: v.x + dx, y: v.y + dy }));
            } else if (e.key === '+' || e.key === '=') zoomTo(view.zoom * 1.15);
            else if (e.key === '-') zoomTo(view.zoom / 1.15);
          }}
        >
          {img && (
            <img
              src={img.src}
              alt=""
              draggable={false}
              className="absolute max-w-none pointer-events-none"
              style={{
                left: pad + view.x,
                top: pad + view.y,
                width: img.naturalWidth * s,
                height: img.naturalHeight * s,
              }}
            />
          )}
          {/* everything outside the hole is dimmed: that part won't be kept */}
          <div
            aria-hidden
            className="absolute pointer-events-none"
            style={{
              left: pad,
              top: pad,
              width: hw,
              height: hh,
              borderRadius: spec.mask === 'circle' ? '50%' : spec.mask === 'rounded' ? '24%' : 8,
              boxShadow: '0 0 0 1px rgba(255,255,255,0.7), 0 0 0 9999px rgba(11,11,13,0.62)',
            }}
          />
          {!img && (
            <div className="absolute inset-0 flex items-center justify-center text-white/60 text-sm">Opening…</div>
          )}
        </div>

        <div className="px-5 pt-4 flex items-center gap-3">
          <button
            type="button"
            onClick={() => zoomTo(view.zoom / 1.25)}
            disabled={uploading || view.zoom <= 1}
            aria-label="Zoom out"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-fg-3 hover:text-fg hover:bg-surface-2 cursor-pointer disabled:opacity-40 disabled:cursor-default"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <input
            type="range"
            min={100}
            max={MAX_ZOOM * 100}
            value={Math.round(view.zoom * 100)}
            onChange={(e) => zoomTo(Number(e.target.value) / 100)}
            disabled={uploading}
            aria-label="Zoom"
            className="flex-1 accent-[var(--fg)] cursor-pointer disabled:cursor-default"
          />
          <button
            type="button"
            onClick={() => zoomTo(view.zoom * 1.25)}
            disabled={uploading || view.zoom >= MAX_ZOOM}
            aria-label="Zoom in"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-fg-3 hover:text-fg hover:bg-surface-2 cursor-pointer disabled:opacity-40 disabled:cursor-default"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
        </div>
        <p className="px-5 mt-1 text-fg-3 text-xs">Drag to move it. Only the bright part is kept.</p>

        <div className="px-5 py-4 flex items-center justify-end gap-2">
          {uploading && (
            <div className="mr-auto flex items-center gap-2 text-fg-3 text-[13px] tabular-nums" aria-live="polite">
              <span className="block w-24 h-1.5 rounded-full bg-surface-2 overflow-hidden">
                <span
                  className="block h-full bg-[var(--fg)] transition-[width] duration-150"
                  style={{ width: `${Math.round(progress * 100)}%` }}
                />
              </span>
              {progress < 1 ? `${Math.round(progress * 100)}%` : 'Finishing…'}
            </div>
          )}
          <button type="button" onClick={close} disabled={uploading} className="btn-secondary text-sm h-9 py-0">
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void save()}
            disabled={!img || uploading}
            className="btn-primary text-sm h-9 py-0"
            autoFocus
          >
            {uploading ? 'Uploading…' : 'Apply'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
