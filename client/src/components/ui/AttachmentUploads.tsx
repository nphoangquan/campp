import { useRef, useState, type CSSProperties } from 'react';
import { toast } from 'sonner';
import { Eye, EyeOff, Trash2 } from './icons';
import { uploadFile } from '../../services/upload';
import { offerPlusFor } from '../../utils/plus';
import { changeDraft } from '../../hooks/useDraft';
import type { Attachment } from '../../types';

interface Uploading {
  id: number;
  /** the channel or conversation it was picked for */
  target: string;
  name: string;
  size: number;
  progress: number;
  /** a local preview while a picture is on its way up */
  preview?: string;
}

/**
 * Attachments for the composer: each file goes straight to storage (services/upload.ts) with its
 * own progress, and lands in that channel's or conversation's draft when it's ready, even if you
 * moved somewhere else meanwhile.
 */
export function useAttachmentUploads(target: string) {
  const [items, setItems] = useState<Uploading[]>([]);
  const next = useRef(0);

  const add = (files: File[]) => {
    for (const file of files) {
      const id = ++next.current;
      const preview = file.type.startsWith('image/') ? URL.createObjectURL(file) : undefined;
      setItems((list) => [...list, { id, target, name: file.name, size: file.size, progress: 0, preview }]);
      uploadFile(file, 'attachment', {
        onProgress: (p) => setItems((list) => list.map((u) => (u.id === id ? { ...u, progress: p } : u))),
      })
        .then((u) =>
          changeDraft(target, (d) => ({
            ...d,
            attachments: [
              ...d.attachments,
              {
                url: u.url,
                // audio plays from the file card (messages know image / video / file)
                type: u.fileKind === 'image' || u.fileKind === 'video' ? u.fileKind : 'file',
                name: u.name,
                size: u.size,
                thumb: u.variants.thumb,
                width: u.width,
                height: u.height,
                spoiler: false,
              },
            ],
          }))
        )
        .catch((err: Error & { plus?: string }) => {
          if (!offerPlusFor(err)) toast.error(`${file.name}: ${err.message}`);
        })
        .finally(() => {
          setItems((list) => list.filter((u) => u.id !== id));
          if (preview) URL.revokeObjectURL(preview);
        });
    }
  };

  return { items: items.filter((u) => u.target === target), add };
}

export const formatBytes = (n: number) =>
  n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;

const extOf = (name: string) => (/\.([a-z0-9]{1,5})$/i.exec(name)?.[1] ?? 'file').toUpperCase();
export const isAudioName = (name: string) => /\.(mp3|ogg|wav|m4a)$/i.test(name);

/** The file's type as a short label (PDF, ZIP…) on a quiet square, for anything without a picture */
function TypeBadge({ name, size = 40, onRaised }: { name: string; size?: number; onRaised?: boolean }) {
  return (
    <span
      className={`rounded-lg ${onRaised ? 'bg-surface text-fg-2' : 'bg-surface-2 text-fg-3'} font-bold tracking-wide flex items-center justify-center shrink-0`}
      style={{ width: size, height: size, fontSize: size < 40 ? 9 : 10 }}
    >
      {extOf(name)}
    </span>
  );
}

const TILE = 'relative w-[168px] shrink-0 rounded-xl bg-surface p-1.5 shadow-[var(--shadow-soft)]';
const MEDIA = 'w-full h-[112px] rounded-lg overflow-hidden bg-surface-2 flex items-center justify-center';

/**
 * The files waiting to be sent, above the composer: one tile per file, the same size whether
 * it's still uploading or ready. Actions (spoiler, remove) show on hover/focus, always on touch.
 */
export function AttachmentTray({
  uploading,
  pending,
  onRemove,
  onToggleSpoiler,
  onOpen,
}: {
  uploading: Uploading[];
  pending: Attachment[];
  onRemove: (index: number) => void;
  onToggleSpoiler?: (index: number) => void;
  onOpen: (index: number) => void;
}) {
  if (!uploading.length && !pending.length) return null;
  return (
    <ul className="px-4 pt-3 pb-1 flex gap-2.5 overflow-x-auto" aria-label="Files to send">
      {pending.map((att, i) => (
        <li key={att.url} className={`${TILE} group`}>
          <button
            type="button"
            onClick={() => (att.type === 'image' ? onOpen(i) : undefined)}
            className={`${MEDIA} ${att.type === 'image' ? 'cursor-zoom-in' : 'cursor-default'}`}
            aria-label={att.type === 'image' ? `View ${att.name}` : att.name}
          >
            {att.type === 'image' ? (
              <img
                src={att.thumb || att.url}
                alt=""
                className={`w-full h-full object-cover transition-[filter] ${att.spoiler ? 'blur-xl scale-110' : ''}`}
              />
            ) : att.type === 'video' ? (
              <video src={`${att.url}#t=0.1`} preload="metadata" muted className="w-full h-full object-cover" />
            ) : (
              <TypeBadge name={att.name} size={48} onRaised />
            )}
            {att.spoiler && (
              <span className="absolute top-[52px] left-1/2 -translate-x-1/2 px-2 py-0.5 rounded-md bg-black/70 text-white text-[10px] font-bold tracking-wider">
                SPOILER
              </span>
            )}
          </button>
          <Caption name={att.name} meta={formatBytes(att.size)} />
          <div className="absolute top-2.5 right-2.5 flex gap-1 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity">
            {onToggleSpoiler && (
              <TileAction
                label={att.spoiler ? 'Show normally' : 'Mark as spoiler'}
                onClick={() => onToggleSpoiler(i)}
                pressed={!!att.spoiler}
              >
                {att.spoiler ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </TileAction>
            )}
            <TileAction label={`Remove ${att.name}`} onClick={() => onRemove(i)} danger>
              <Trash2 className="w-3.5 h-3.5" />
            </TileAction>
          </div>
        </li>
      ))}
      {uploading.map((u) => (
        <li key={`up-${u.id}`} className={TILE} aria-live="polite">
          <div className={MEDIA}>
            {u.preview ? (
              <img src={u.preview} alt="" className="w-full h-full object-cover opacity-60" />
            ) : (
              <TypeBadge name={u.name} size={48} onRaised />
            )}
            <span className="absolute inset-x-3.5 top-[96px] h-1 rounded-full bg-black/25 overflow-hidden">
              <span
                className="block h-full rounded-full bg-[var(--fg)] transition-[width] duration-150"
                style={{ width: `${Math.max(4, Math.round(u.progress * 100))}%` }}
              />
            </span>
          </div>
          <Caption
            name={u.name}
            meta={u.progress < 1 ? `Uploading · ${Math.round(u.progress * 100)}%` : 'Finishing…'}
          />
        </li>
      ))}
    </ul>
  );
}

function Caption({ name, meta }: { name: string; meta: string }) {
  return (
    <div className="px-1 pt-1.5 pb-0.5 min-w-0">
      <p className="text-fg-2 text-[13px] font-medium truncate" title={name}>
        {name}
      </p>
      <p className="text-fg-4 text-[11px] tabular-nums">{meta}</p>
    </div>
  );
}

function TileAction({
  label,
  onClick,
  children,
  pressed,
  danger,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
  pressed?: boolean;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      className={`w-7 h-7 rounded-lg bg-surface/95 shadow-[var(--shadow-soft)] flex items-center justify-center cursor-pointer transition-colors ${danger ? 'text-fg-2 hover:text-white hover:bg-mention' : pressed ? 'text-fg' : 'text-fg-2 hover:text-fg'}`}
    >
      {children}
    </button>
  );
}

/** A non-picture attachment in a message: type, name, size; audio plays in place. */
export function FileCard({ att }: { att: Attachment }) {
  return (
    <div className="inline-flex flex-col gap-2 max-w-[400px] w-full bg-surface rounded-xl px-3 py-2.5 shadow-[var(--shadow-soft)]">
      <div className="flex items-center gap-3 min-w-0">
        <TypeBadge name={att.name} size={36} />
        <div className="min-w-0 flex-1">
          <a
            href={att.url}
            target="_blank"
            rel="noopener noreferrer"
            className="text-link text-sm font-medium hover:underline block truncate"
            title={att.name}
          >
            {att.name}
          </a>
          <span className="text-fg-4 text-xs tabular-nums">{formatBytes(att.size)}</span>
        </div>
      </div>
      {isAudioName(att.name) && <audio src={att.url} controls preload="none" className="w-full h-9" />}
    </div>
  );
}

/**
 * Room for a picture before it loads (no jump in the message list): its own shape, at most
 * maxW × maxH, narrower on small screens.
 */
export function pictureBox(att: Attachment, maxW: number, maxH: number): CSSProperties | undefined {
  if (!att.width || !att.height) return undefined;
  const scale = Math.min(1, maxW / att.width, maxH / att.height);
  return { width: Math.round(att.width * scale), maxWidth: '100%', aspectRatio: `${att.width} / ${att.height}` };
}
