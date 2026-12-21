import { useState } from 'react';
import { usePicturePicker } from '../ui/PicturePicker';
import { avatarStyle } from '../../utils/identity';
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
  const serverPicture = useServerStore((s) => s.members.find((m) => m._id === me?._id)?.serverAvatar ?? '');
  const [picBusy, setPicBusy] = useState(false);
  const picker = usePicturePicker('avatar', (url) => void setPicture(url));
  const [value, setValue] = useState(current);
  const [saving, setSaving] = useState(false);
  if (!server || !me) return null;

  // a picture for this server only ('' = back to the account picture)
  const setPicture = async (url: string) => {
    if (!server || !me) return;
    setPicBusy(true);
    try {
      await serverApi.setServerAvatar(server._id, url);
      const st = useServerStore.getState();
      st.setMembers(st.members.map((m) => (m._id === me._id ? { ...m, serverAvatar: url } : m)));
      toast.success(url ? `New picture in ${server.name}` : `Back to your usual picture in ${server.name}`);
    } catch (err) {
      toast.error(
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error || "Couldn't change the picture."
      );
    } finally {
      setPicBusy(false);
    }
  };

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
        className="bg-surface rounded-xl shadow-[var(--shadow-pop)] w-full max-w-sm max-h-[88dvh] overflow-y-auto animate-[pop-in_160ms_ease-out] motion-reduce:animate-none"
      >
        <div className="p-6">
          <div className="flex items-center justify-between mb-1">
            <h3 id="nickname-title" className="text-fg font-bold text-[18px] tracking-[-0.01em]">
              Your profile here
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
            How you appear in {server.name} only. Everywhere else you stay {me.displayName}.
          </p>
          <div className="flex items-center gap-3 mb-5">
            <span
              style={avatarStyle(me._id)}
              className="w-14 h-14 rounded-full overflow-hidden flex items-center justify-center text-lg font-semibold shrink-0"
            >
              {serverPicture || me.avatar ? (
                <img src={serverPicture || me.avatar} alt="" className="w-full h-full object-cover" />
              ) : (
                me.displayName.charAt(0).toUpperCase()
              )}
            </span>
            <span className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={picBusy || picker.busy}
                onClick={picker.open}
                className="h-8 px-3 rounded-lg bg-surface-2 text-[13px] font-semibold text-fg hover:bg-raised cursor-pointer disabled:opacity-50"
              >
                {picBusy || picker.busy ? 'Uploading…' : serverPicture ? 'Change picture' : 'Picture for this server'}
              </button>
              {serverPicture && (
                <button
                  type="button"
                  disabled={picBusy}
                  onClick={() => void setPicture('')}
                  className="h-8 px-3 rounded-lg text-[13px] font-semibold text-fg-3 hover:text-fg cursor-pointer disabled:opacity-50"
                >
                  Use my usual picture
                </button>
              )}
            </span>
            {picker.ui}
          </div>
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
