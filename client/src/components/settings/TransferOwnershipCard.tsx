import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import { Card } from './kit';
import { Crown } from '../ui/icons';
import Select from '../ui/controls/Select';
import { useServerStore } from '../../stores/useServerStore';
import { useAuthStore } from '../../stores/useAuthStore';
import { serverApi } from '../../services/api/server.api';
import { avatarStyle } from '../../utils/identity';

/**
 * Owner-only: hand the server to another member. The new owner gets Admin and full control
 * (including deleting the server); the current owner keeps Admin. Confirmed by typing the
 * server's name, since only the new owner can give it back.
 */
export default function TransferOwnershipCard() {
  const server = useServerStore((s) => s.currentServer);
  const members = useServerStore((s) => s.members);
  const updateServer = useServerStore((s) => s.updateServer);
  const me = useAuthStore((s) => s.user);
  const [targetId, setTargetId] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);

  const candidates = useMemo(
    () =>
      members
        .filter((m) => m._id !== me?._id && server?.members.some((sm) => sm.userId === m._id))
        .sort((a, b) => (a.displayName || a.username).localeCompare(b.displayName || b.username)),
    [members, me?._id, server?.members]
  );

  if (!server || !me || server.ownerId !== me._id) return null;
  const target = candidates.find((m) => m._id === targetId);

  const transfer = async () => {
    if (!target || typed.trim() !== server.name) return;
    setBusy(true);
    try {
      const { server: updated } = await serverApi.transferOwnership(server._id, target._id);
      updateServer(updated);
      toast.success(`${target.displayName || target.username} now owns ${server.name}`);
      setConfirming(false);
      setTargetId('');
      setTyped('');
    } catch (err) {
      toast.error(
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
          "Couldn't transfer ownership. Try again."
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Card
        danger
        title="Transfer ownership"
        description="Hand this server to another member. They get full control, including deleting it; you keep the Admin role."
      >
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="flex-1 min-w-0">
            <Select
              ariaLabel="New owner"
              placeholder="Choose a member…"
              value={targetId || null}
              onChange={setTargetId}
              options={candidates.map((m) => ({
                value: m._id,
                label: m.displayName || m.username,
                hint: `@${m.username}`,
              }))}
            />
          </div>
          <button
            type="button"
            disabled={!target}
            onClick={() => setConfirming(true)}
            className="btn-danger text-sm h-10 py-0 shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            Transfer…
          </button>
        </div>
      </Card>

      {confirming &&
        target &&
        createPortal(
          <div
            data-settings-modal
            className="fixed inset-0 z-[90] bg-black/50 flex items-center justify-center px-4"
            onMouseDown={() => !busy && setConfirming(false)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="transfer-title"
              onMouseDown={(e) => e.stopPropagation()}
              className="bg-surface rounded-xl shadow-[var(--shadow-pop)] w-full max-w-sm max-h-[88dvh] overflow-y-auto animate-[pop-in_160ms_ease-out] motion-reduce:animate-none"
            >
              <div className="p-6">
                <div className="flex items-center gap-3 mb-3">
                  <span
                    style={avatarStyle(target._id)}
                    className="w-10 h-10 rounded-full flex items-center justify-center font-semibold shrink-0 overflow-hidden"
                  >
                    {target.avatar ? (
                      <img src={target.avatar} alt="" className="w-full h-full object-cover" />
                    ) : (
                      (target.displayName || target.username).charAt(0).toUpperCase()
                    )}
                  </span>
                  <Crown className="w-5 h-5 text-unread" aria-hidden="true" />
                </div>
                <h3 id="transfer-title" className="text-fg font-bold text-[18px] tracking-[-0.01em]">
                  Make {target.displayName || target.username} the owner?
                </h3>
                <p className="text-fg-2 text-sm mt-1.5">
                  You can't undo this yourself: only the new owner can give {server.name} back.
                </p>
                <label className="block mt-4">
                  <span className="block text-[11px] font-semibold text-fg-3 uppercase tracking-[0.08em] mb-1.5">
                    Type <span className="normal-case tracking-normal text-fg">{server.name}</span> to confirm
                  </span>
                  <input
                    autoFocus
                    value={typed}
                    onChange={(e) => setTyped(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') transfer();
                      if (e.key === 'Escape') setConfirming(false);
                    }}
                    className="w-full input text-sm px-3 py-2"
                  />
                </label>
              </div>
              <div className="bg-surface-2 px-6 py-4 flex gap-3 justify-end">
                <button
                  onClick={() => setConfirming(false)}
                  disabled={busy}
                  className="h-9 px-4 rounded-lg text-sm font-medium text-fg-2 hover:text-fg hover:bg-raised cursor-pointer transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={transfer}
                  disabled={busy || typed.trim() !== server.name}
                  className="btn-danger text-sm h-9 py-0 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  {busy ? 'Transferring…' : 'Transfer ownership'}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
