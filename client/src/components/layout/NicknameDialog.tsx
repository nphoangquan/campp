import { useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import { X } from '../ui/icons';
import { serverApi } from '../../services/api/server.api';
import { useServerStore } from '../../stores/useServerStore';
import { useAuthStore } from '../../stores/useAuthStore';

/** Set your own nickname in the open server. Empty restores your display name. */
export default function NicknameDialog({ onClose }: { onClose: () => void }) {
  const server = useServerStore((s) => s.currentServer);
  const me = useAuthStore((s) => s.user);
  const current = useServerStore((s) => s.members.find((m) => m._id === me?._id)?.nickname ?? '');
  const [value, setValue] = useState(current);
  const [saving, setSaving] = useState(false);
  if (!server || !me) return null;

  const save = async () => {
    setSaving(true);
    try {
      const { nickname } = await serverApi.setNickname(server._id, value);
      const st = useServerStore.getState();
      st.setMembers(st.members.map((m) => (m._id === me._id ? { ...m, nickname } : m)));
      toast.success(nickname ? `You're "${nickname}" in ${server.name}` : `Nickname cleared in ${server.name}`);
      onClose();
    } catch (err) {
      toast.error(
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
          "Couldn't change your nickname. Try again."
      );
    } finally {
      setSaving(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 px-4" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="nickname-title"
        onMouseDown={(e) => e.stopPropagation()}
        className="bg-surface rounded-xl shadow-[var(--shadow-pop)] w-full max-w-sm overflow-hidden animate-[pop-in_160ms_ease-out] motion-reduce:animate-none"
      >
        <div className="p-6">
          <div className="flex items-center justify-between mb-1">
            <h3 id="nickname-title" className="text-fg font-bold text-[18px] tracking-[-0.01em]">
              Change nickname
            </h3>
            <button
              onClick={onClose}
              aria-label="Close"
              className="w-8 h-8 -mr-1.5 rounded-lg flex items-center justify-center text-fg-3 hover:text-fg hover:bg-surface-2 cursor-pointer transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <p className="text-fg-3 text-sm mb-4">
            How you appear in {server.name} only. Leave it empty to use {me.displayName}.
          </p>
          <label
            className="block text-[11px] font-semibold text-fg-3 uppercase tracking-[0.08em] mb-1.5"
            htmlFor="nick"
          >
            Nickname
          </label>
          <input
            id="nick"
            autoFocus
            value={value}
            maxLength={32}
            placeholder={me.displayName}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') save();
              if (e.key === 'Escape') onClose();
            }}
            className="w-full input text-sm px-3 py-2"
          />
          <p className="text-fg-4 text-xs mt-1.5 text-right tabular-nums">{value.length}/32</p>
        </div>
        <div className="bg-surface-2 px-6 py-4 flex gap-3 justify-end">
          <button
            onClick={onClose}
            className="h-9 px-4 rounded-lg text-sm font-medium text-fg-2 hover:text-fg hover:bg-raised cursor-pointer transition-colors"
          >
            Cancel
          </button>
          <button
            onClick={save}
            disabled={saving || value.trim() === current}
            className="btn-primary text-sm h-9 py-0 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
