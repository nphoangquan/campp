import { useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import { Folder, Hash, Lock, Volume2, X } from '../ui/icons';
import EmojiPicker from '../emoji/EmojiPicker';
import { AnyEmoji } from '../emoji/Emoji';
import { Switch } from '../settings/kit';
import { CheckMark } from '../ui/controls/Checkbox';
import { serverApi } from '../../services/api/server.api';
import { useServerStore } from '../../stores/useServerStore';
import type { Category, Channel } from '../../types';

/**
 * Create or edit a category. Creating can also make it private (staff can see it; fine-tune in
 * Permissions) and move existing channels in, which then follow the category's permissions.
 */
export default function CategoryDialog({
  serverId,
  editing,
  onDone,
  onClose,
}: {
  serverId: string;
  editing?: Category | null;
  onDone: () => void;
  onClose: () => void;
}) {
  const categories = useServerStore((s) => s.categories);
  const uncategorized = useServerStore((s) => s.uncategorizedChannels);
  const [name, setName] = useState(editing?.name ?? '');
  const [emoji, setEmoji] = useState(editing?.emoji ?? '');
  const [isPrivate, setIsPrivate] = useState(false);
  const [moving, setMoving] = useState<Set<string>>(new Set());
  const [picker, setPicker] = useState<DOMRect | null>(null);
  const [saving, setSaving] = useState(false);

  const groups: { label: string; channels: Channel[] }[] = [
    { label: 'No category', channels: uncategorized },
    ...categories.map((c) => ({ label: c.name, channels: c.channels })),
  ].filter((g) => g.channels.length);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    try {
      if (editing) {
        await serverApi.updateCategory(editing._id, { name: name.trim(), emoji });
        toast.success('Category saved');
      } else {
        await serverApi.createCategory(serverId, {
          name: name.trim(),
          emoji,
          private: isPrivate,
          channelIds: [...moving],
        });
        toast.success(
          moving.size ? `Category added with ${moving.size} channel${moving.size === 1 ? '' : 's'}` : 'Category added'
        );
      }
      onDone();
    } catch (err) {
      toast.error(
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error || "Couldn't save. Try again."
      );
      setSaving(false);
    }
  };

  const label = 'block text-[11px] font-semibold text-fg-3 uppercase tracking-[0.08em] mb-1.5';
  return createPortal(
    <div
      className="fixed inset-0 z-[90] bg-black/50 flex items-center justify-center px-4"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
      onKeyDown={(e) => e.key === 'Escape' && !picker && onClose()}
    >
      <form
        onSubmit={submit}
        role="dialog"
        aria-modal="true"
        aria-labelledby="cat-title"
        className="w-full max-w-md max-h-[88dvh] flex flex-col bg-surface rounded-xl shadow-[var(--shadow-pop)] overflow-hidden animate-[pop-in_160ms_ease-out] motion-reduce:animate-none"
      >
        <div className="px-6 pt-5 pb-3 flex items-start gap-3 shrink-0">
          <h2 id="cat-title" className="flex-1 text-fg font-bold text-[18px] tracking-[-0.01em]">
            {editing ? 'Edit category' : 'Create a category'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="-mr-2 w-8 h-8 rounded-lg flex items-center justify-center text-fg-3 hover:text-fg hover:bg-surface-2 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-6 pb-5 overflow-y-auto space-y-5">
          <div>
            <label htmlFor="cat-name" className={label}>
              Name
            </label>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={(e) => setPicker(picker ? null : (e.currentTarget as HTMLElement).getBoundingClientRect())}
                aria-label={emoji ? 'Change the emoji' : 'Add an emoji'}
                title={emoji ? 'Change the emoji' : 'Add an emoji'}
                className="w-10 h-10 shrink-0 rounded-lg bg-surface-2 hover:bg-raised flex items-center justify-center cursor-pointer text-fg-3"
              >
                {emoji ? <AnyEmoji value={emoji} className="w-5 h-5" /> : <Folder className="w-[18px] h-[18px]" />}
              </button>
              <input
                id="cat-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={100}
                placeholder="e.g. Study rooms"
                autoFocus
                className="flex-1 min-w-0 input text-sm px-3 h-10"
              />
            </div>
            {emoji && (
              <button
                type="button"
                onClick={() => setEmoji('')}
                className="mt-1.5 text-xs text-fg-3 hover:text-fg cursor-pointer"
              >
                Remove emoji
              </button>
            )}
          </div>

          {!editing && (
            <>
              <div className="flex items-start gap-3 rounded-xl bg-surface-2 p-4">
                <span className="w-9 h-9 rounded-lg bg-surface flex items-center justify-center text-fg-2 shrink-0">
                  <Lock className="w-4 h-4" />
                </span>
                <div className="flex-1 min-w-0">
                  <p className="text-fg font-semibold text-sm">Private category</p>
                  <p className="text-fg-3 text-[13px] mt-0.5">
                    Only admins and moderators see it. Let other roles in later from its Permissions.
                  </p>
                </div>
                <Switch checked={isPrivate} onChange={setIsPrivate} label="Private category" />
              </div>

              {groups.length > 0 && (
                <fieldset>
                  <legend className={label}>
                    Move channels in{' '}
                    <span className="normal-case tracking-normal font-normal text-fg-4">(optional)</span>
                  </legend>
                  <p className="text-[13px] text-fg-3 -mt-0.5 mb-2">They take the category’s permissions.</p>
                  <div className="max-h-48 overflow-y-auto rounded-xl bg-surface-2 p-1">
                    {groups.map((g) => (
                      <div key={g.label}>
                        <p className="px-2.5 pt-2 pb-1 text-[10.5px] font-bold uppercase tracking-[0.08em] text-fg-4">
                          {g.label}
                        </p>
                        {g.channels.map((ch) => {
                          const on = moving.has(ch._id);
                          const Icon = ch.type === 'voice' ? Volume2 : Hash;
                          return (
                            <label
                              key={ch._id}
                              className={`flex items-center gap-2.5 h-9 px-2.5 rounded-lg cursor-pointer text-sm ${
                                on ? 'bg-surface text-fg' : 'text-fg-2 hover:bg-surface/60'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={on}
                                onChange={() =>
                                  setMoving((s) => {
                                    const n = new Set(s);
                                    if (n.has(ch._id)) n.delete(ch._id);
                                    else n.add(ch._id);
                                    return n;
                                  })
                                }
                                className="peer sr-only"
                              />
                              <CheckMark checked={on} />
                              <Icon className="w-4 h-4 text-fg-3" />
                              <span className="truncate">{ch.name}</span>
                            </label>
                          );
                        })}
                      </div>
                    ))}
                  </div>
                </fieldset>
              )}
            </>
          )}
        </div>

        <div className="bg-surface-2 px-6 py-4 flex justify-end gap-2 shrink-0">
          <button type="button" onClick={onClose} className="btn-secondary text-sm">
            Cancel
          </button>
          <button type="submit" disabled={!name.trim() || saving} className="btn-primary text-sm disabled:opacity-40">
            {saving ? 'Saving…' : editing ? 'Save' : 'Create category'}
          </button>
        </div>
      </form>
      {picker && (
        <EmojiPicker
          anchor={picker}
          label="Pick an emoji for the category"
          onSelect={(e: string) => {
            setEmoji(e);
            setPicker(null);
          }}
          onClose={() => setPicker(null)}
        />
      )}
    </div>,
    document.body
  );
}
