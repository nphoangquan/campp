import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Page, Card } from './kit';
import { Trash2, Upload } from '../ui/icons';
import { serverApi, type CustomEmoji } from '../../services/api/server.api';
import { useEmojiStore } from '../../stores/useEmojiStore';
import { useServerStore } from '../../stores/useServerStore';

const NAME_RE = /^[a-zA-Z0-9_]{2,32}$/;
const MAX_BYTES = 256 * 1024;
const SIZE = 128;

const errorText = (err: unknown, fallback: string) =>
  (err as { response?: { data?: { error?: string } } })?.response?.data?.error || fallback;

/** "Party Parrot!.gif" → "party_parrot" */
function nameFromFile(file: string): string {
  const base = file
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-zA-Z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  return base.length >= 2 ? base.toLowerCase() : 'emoji';
}

const readAsDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });

/**
 * GIFs under 256 KB go up as they are, so they stay animated. Everything else is scaled
 * to fit 128×128 (transparent padding keeps the shape) and saved as PNG.
 */
async function prepareImage(file: File): Promise<string> {
  if (file.type === 'image/gif') {
    if (file.size > MAX_BYTES) throw new Error('GIFs must be under 256 KB to stay animated.');
    return readAsDataUrl(file);
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("That file isn't an image we can read."));
      i.src = url;
    });
    const scale = Math.min(1, SIZE / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, w, h);
    const data = canvas.toDataURL('image/png');
    if (data.length * 0.75 > MAX_BYTES) throw new Error('That image is still over 256 KB after resizing.');
    return data;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export default function ServerEmojiPage({ serverId }: { serverId: string }) {
  const list = useEmojiStore((s) => s.byServer[serverId]);
  const limit = useEmojiStore((s) => s.limits[serverId] ?? 50);
  const loadServer = useEmojiStore((s) => s.loadServer);
  const upsert = useEmojiStore((s) => s.upsert);
  const remove = useEmojiStore((s) => s.remove);
  const members = useServerStore((s) => s.members);
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(0);
  const [loaded, setLoaded] = useState(!!list);

  useEffect(() => {
    loadServer(serverId, true).finally(() => setLoaded(true));
  }, [serverId, loadServer]);

  const emojis = list ?? [];
  const full = emojis.length >= limit;

  const onFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    const room = limit - emojis.length;
    const picked = [...files].slice(0, Math.max(0, room));
    if (files.length > picked.length)
      toast.error(
        `Only ${room} slot${room === 1 ? '' : 's'} left, so ${files.length - picked.length} file${files.length - picked.length === 1 ? ' was' : 's were'} skipped.`
      );
    const taken = new Set(emojis.map((e) => e.name.toLowerCase()));
    setUploading((n) => n + picked.length);
    for (const f of picked) {
      try {
        let name = nameFromFile(f.name);
        for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${nameFromFile(f.name).slice(0, 29)}_${i}`;
        taken.add(name.toLowerCase());
        const image = await prepareImage(f);
        const { emoji } = await serverApi.createEmoji(serverId, name, image);
        upsert(emoji);
      } catch (err) {
        toast.error(
          `${f.name}: ${err instanceof Error && !(err as { response?: unknown }).response ? err.message : errorText(err, "couldn't upload it.")}`
        );
      } finally {
        setUploading((n) => n - 1);
      }
    }
    if (fileRef.current) fileRef.current.value = '';
  };

  const uploaderName = (id: string) => {
    const m = members.find((u) => u._id === id);
    return m ? m.displayName || m.username : 'A former member';
  };

  return (
    <Page
      title="Emoji"
      description={
        <>
          Add up to {limit} emoji for everyone here to use in messages and reactions. Type{' '}
          <span className="text-fg font-semibold">:name:</span> to use one.
        </>
      }
    >
      <Card
        title="Upload emoji"
        description="PNG, JPEG, WebP or GIF. Square images look best; they're shrunk to 128 px. GIFs under 256 KB stay animated."
        action={
          <>
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              multiple
              className="hidden"
              onChange={(e) => onFiles(e.target.files)}
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={full || uploading > 0}
              className="btn-primary text-sm h-9 py-0 inline-flex items-center gap-1.5 shrink-0 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {uploading > 0 ? (
                <>
                  <span className="w-3.5 h-3.5 border-2 border-bg/40 border-t-bg rounded-full animate-spin" />
                  Uploading {uploading}…
                </>
              ) : (
                <>
                  <Upload className="w-4 h-4" />
                  Upload
                </>
              )}
            </button>
          </>
        }
      >
        <div className="flex items-center gap-3">
          <div className="flex-1 h-1.5 rounded-full bg-surface-2 overflow-hidden" aria-hidden="true">
            <div
              className="h-full rounded-full bg-fg-3 transition-[width] duration-300"
              style={{ width: `${Math.min(100, (emojis.length / limit) * 100)}%` }}
            />
          </div>
          <span className="text-xs text-fg-3 tabular-nums shrink-0">
            {full ? 'All slots used' : `${limit - emojis.length} of ${limit} slots left`}
          </span>
        </div>
      </Card>

      {!loaded ? (
        <div
          className="h-40 rounded-xl bg-surface animate-pulse motion-reduce:animate-none"
          aria-label="Loading emoji"
        />
      ) : emojis.length === 0 ? (
        <Card>
          <div className="flex flex-col items-center text-center py-6 gap-1.5">
            <img src="/twemoji/1f3a8.svg" alt="" className="w-11 h-11 mb-1" />
            <p className="text-fg font-semibold">No emoji yet</p>
            <p className="text-fg-3 text-sm max-w-[44ch]">
              Inside jokes, the server mascot, a teammate's face: upload a few and they'll show up in everyone's picker.
            </p>
          </div>
        </Card>
      ) : (
        <Card title={`${emojis.length} emoji`}>
          <ul className="-mx-2">
            {emojis.map((e) => (
              <EmojiRow
                key={e._id}
                emoji={e}
                serverId={serverId}
                uploader={uploaderName(e.createdBy)}
                taken={emojis}
                onSaved={upsert}
                onRemoved={() => remove(serverId, e._id)}
              />
            ))}
          </ul>
        </Card>
      )}
    </Page>
  );
}

function EmojiRow({
  emoji,
  serverId,
  uploader,
  taken,
  onSaved,
  onRemoved,
}: {
  emoji: CustomEmoji;
  serverId: string;
  uploader: string;
  taken: CustomEmoji[];
  onSaved: (e: CustomEmoji) => void;
  onRemoved: () => void;
}) {
  const [name, setName] = useState(emoji.name);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => setName(emoji.name), [emoji.name]);

  const invalid = !NAME_RE.test(name)
    ? 'Use 2 to 32 letters, numbers or underscores.'
    : taken.some((t) => t._id !== emoji._id && t.name.toLowerCase() === name.toLowerCase())
      ? 'Another emoji already has this name.'
      : null;

  const save = async () => {
    if (name === emoji.name) return;
    if (invalid) {
      toast.error(invalid);
      setName(emoji.name);
      return;
    }
    try {
      const { emoji: saved } = await serverApi.renameEmoji(serverId, emoji._id, name);
      onSaved(saved);
      toast.success(`Renamed to :${saved.name}:`);
    } catch (err) {
      toast.error(errorText(err, "Couldn't rename it. Try again."));
      setName(emoji.name);
    }
  };

  const del = async () => {
    setBusy(true);
    try {
      await serverApi.deleteEmoji(serverId, emoji._id);
      onRemoved();
      toast.success(`Removed :${emoji.name}:`);
    } catch (err) {
      toast.error(errorText(err, "Couldn't remove it. Try again."));
      setBusy(false);
      setConfirming(false);
    }
  };

  return (
    <li className="group flex items-center gap-3 px-2 h-14 rounded-lg hover:bg-surface-2/70">
      <img src={emoji.url} alt={`:${emoji.name}:`} className="w-8 h-8 object-contain shrink-0" />
      <label className="flex-1 min-w-0 max-w-[260px]">
        <span className="sr-only">Name for :{emoji.name}:</span>
        <span
          className={`flex items-center h-9 px-2 rounded-lg bg-surface-2 cursor-text focus-within:shadow-[inset_0_0_0_2px_var(--fg-4)] ${invalid && name !== emoji.name ? 'shadow-[inset_0_0_0_2px_var(--color-danger-500)]' : ''}`}
        >
          <span className="text-fg-4 text-sm">:</span>
          <input
            value={name}
            maxLength={32}
            onChange={(ev) => setName(ev.target.value.replace(/\s+/g, '_'))}
            onBlur={save}
            onKeyDown={(ev) => {
              if (ev.key === 'Enter') (ev.target as HTMLInputElement).blur();
              if (ev.key === 'Escape') {
                ev.stopPropagation();
                setName(emoji.name);
              }
            }}
            aria-invalid={!!invalid && name !== emoji.name}
            title={invalid ?? undefined}
            className="min-w-[2ch] max-w-full [field-sizing:content] bg-transparent text-sm text-fg font-semibold outline-none"
          />
          <span className="text-fg-4 text-sm">:</span>
        </span>
      </label>
      <span className="hidden md:block flex-1 min-w-0 text-sm text-fg-3 truncate">Added by {uploader}</span>
      {confirming ? (
        <span className="flex items-center gap-1.5 shrink-0">
          <button type="button" onClick={() => setConfirming(false)} className="btn-secondary text-sm h-8 py-0">
            Keep
          </button>
          <button
            type="button"
            onClick={del}
            disabled={busy}
            autoFocus
            className="btn-danger text-sm h-8 py-0 px-3 disabled:opacity-60"
          >
            {busy ? 'Removing…' : 'Remove'}
          </button>
        </span>
      ) : (
        <button
          type="button"
          onClick={() => setConfirming(true)}
          aria-label={`Remove :${emoji.name}:`}
          title="Remove"
          className="w-8 h-8 rounded-lg flex items-center justify-center text-fg-3 hover:text-danger-500 hover:bg-surface-2 cursor-pointer shrink-0 md:opacity-0 md:group-hover:opacity-100 focus-visible:opacity-100"
        >
          <Trash2 className="w-4 h-4" />
        </button>
      )}
    </li>
  );
}
