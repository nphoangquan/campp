import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import { Copy, X } from '../ui/icons';
import Select from '../ui/controls/Select';
import { serverApi, type InviteInfo } from '../../services/api/server.api';
import { useServerStore } from '../../stores/useServerStore';

export const EXPIRY_OPTIONS: { seconds: number; label: string }[] = [
  { seconds: 1800, label: '30 minutes' },
  { seconds: 3600, label: '1 hour' },
  { seconds: 21600, label: '6 hours' },
  { seconds: 43200, label: '12 hours' },
  { seconds: 86400, label: '1 day' },
  { seconds: 604800, label: '7 days' },
  { seconds: 0, label: 'Never' },
];
export const USES_OPTIONS: { uses: number; label: string }[] = [
  { uses: 0, label: 'No limit' },
  { uses: 1, label: '1 use' },
  { uses: 5, label: '5 uses' },
  { uses: 10, label: '10 uses' },
  { uses: 25, label: '25 uses' },
  { uses: 50, label: '50 uses' },
  { uses: 100, label: '100 uses' },
];

const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
/** "expires in 7 days", "never expires", "expired". */
export function expiryText(expiresAt: string | null): string {
  if (!expiresAt) return 'never expires';
  const ms = new Date(expiresAt).getTime() - Date.now();
  if (ms <= 0) return 'expired';
  const mins = Math.round(ms / 60000);
  if (mins < 60) return `expires ${rtf.format(mins, 'minute')}`;
  const hours = Math.round(mins / 60);
  if (hours < 48) return `expires ${rtf.format(hours, 'hour')}`;
  return `expires ${rtf.format(Math.round(hours / 24), 'day')}`;
}

export const inviteUrl = (code: string) => `${window.location.origin}/invite/${code}`;

/**
 * "Invite people": makes a fresh link (7 days, no use limit) as it opens, ready to copy.
 * Any member can invite; the limits can be changed before making a new link.
 */
export default function InviteDialog({ onClose }: { onClose: () => void }) {
  const server = useServerStore((s) => s.currentServer);
  const [maxAge, setMaxAge] = useState(604800);
  const [maxUses, setMaxUses] = useState(0);
  const [invite, setInvite] = useState<InviteInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState(false);

  const make = useCallback(
    async (age: number, uses: number) => {
      if (!server) return;
      setLoading(true);
      try {
        const { invite } = await serverApi.createInvite(server._id, age, uses);
        setInvite(invite);
      } catch (err) {
        toast.error(
          (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
            "Couldn't make an invite link. Try again."
        );
      } finally {
        setLoading(false);
      }
    },
    [server]
  );

  useEffect(() => {
    make(604800, 0);
  }, [make]);

  if (!server) return null;
  const url = invite ? inviteUrl(invite.code) : '';
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      toast.success('Invite link copied');
    } catch {
      toast.error("Couldn't copy. Select the link and copy it by hand.");
    }
  };
  const summary = invite
    ? [
        expiryText(invite.expiresAt),
        invite.maxUses ? `${invite.maxUses} ${invite.maxUses === 1 ? 'use' : 'uses'}` : 'no use limit',
      ].join(' · ')
    : '';

  return createPortal(
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 px-4" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="invite-title"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === 'Escape' && onClose()}
        className="bg-surface rounded-xl shadow-[var(--shadow-pop)] w-full max-w-md max-h-[88dvh] overflow-y-auto animate-[pop-in_160ms_ease-out] motion-reduce:animate-none"
      >
        <div className="p-6">
          <div className="flex items-center justify-between mb-1">
            <h3 id="invite-title" className="text-fg font-bold text-[18px] tracking-[-0.01em] truncate">
              Invite people to {server.name}
            </h3>
            <button
              onClick={onClose}
              aria-label="Close"
              className="w-8 h-8 -mr-1.5 rounded-lg flex items-center justify-center text-fg-3 hover:text-fg hover:bg-surface-2 cursor-pointer transition-colors shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <p className="text-fg-3 text-sm mb-4">Send this link to anyone you'd like to join.</p>

          <div className="flex items-center gap-2">
            <input
              readOnly
              value={loading && !invite ? 'Making a link…' : url}
              onFocus={(e) => e.currentTarget.select()}
              aria-label="Invite link"
              className="flex-1 min-w-0 h-10 px-3 rounded-lg bg-surface-2 text-sm text-fg tabular-nums outline-none"
            />
            <button
              onClick={copy}
              disabled={!invite || loading}
              autoFocus
              className="btn-primary text-sm h-10 py-0 inline-flex items-center gap-1.5 shrink-0 disabled:opacity-50"
            >
              <Copy className="w-4 h-4" />
              Copy
            </button>
          </div>
          <p className="text-xs text-fg-3 mt-2 flex items-center justify-between gap-2">
            <span>{summary && `This link ${summary}.`}</span>
            <button
              type="button"
              onClick={() => setEditing((v) => !v)}
              className="text-link hover:underline underline-offset-2 cursor-pointer shrink-0"
            >
              {editing ? 'Done' : 'Change limits'}
            </button>
          </p>

          {editing && (
            <div className="mt-4 grid grid-cols-2 gap-3">
              <div>
                <span className="block text-[11px] font-semibold text-fg-3 uppercase tracking-[0.08em] mb-1.5">
                  Expire after
                </span>
                <Select
                  ariaLabel="Expire after"
                  value={maxAge}
                  onChange={setMaxAge}
                  options={EXPIRY_OPTIONS.map((o) => ({ value: o.seconds, label: o.label }))}
                />
              </div>
              <div>
                <span className="block text-[11px] font-semibold text-fg-3 uppercase tracking-[0.08em] mb-1.5">
                  Max uses
                </span>
                <Select
                  ariaLabel="Max uses"
                  value={maxUses}
                  onChange={setMaxUses}
                  options={USES_OPTIONS.map((o) => ({ value: o.uses, label: o.label }))}
                />
              </div>
              <button
                type="button"
                onClick={() => make(maxAge, maxUses)}
                disabled={loading}
                className="col-span-2 btn-secondary text-sm h-10 py-0 disabled:opacity-50"
              >
                {loading ? 'Making a link…' : 'Make a new link'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
