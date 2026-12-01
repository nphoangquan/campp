import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Card } from './kit';
import { Copy, Trash2 } from '../ui/icons';
import { serverApi, type InviteInfo } from '../../services/api/server.api';
import { expiryText, inviteUrl } from '../layout/InviteDialog';

/** Active invite links (Manage Server): who made each, uses, expiry; copy or revoke. */
export default function ActiveInvitesCard({ serverId }: { serverId: string }) {
  const [invites, setInvites] = useState<InviteInfo[] | null>(null);
  const [revoking, setRevoking] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    serverApi
      .listInvites(serverId)
      .then(({ invites }) => alive && setInvites(invites))
      .catch(() => alive && setInvites([]));
    return () => {
      alive = false;
    };
  }, [serverId]);

  const revoke = async (code: string) => {
    setRevoking(code);
    try {
      await serverApi.revokeInvite(serverId, code);
      setInvites((list) => (list ?? []).filter((i) => i.code !== code));
      toast.success('Invite revoked. The link no longer works.');
    } catch {
      toast.error("Couldn't revoke the invite. Try again.");
    } finally {
      setRevoking(null);
    }
  };

  const copy = async (code: string) => {
    try {
      await navigator.clipboard.writeText(inviteUrl(code));
      toast.success('Invite link copied');
    } catch {
      toast.error("Couldn't copy. Try again.");
    }
  };

  return (
    <Card
      title="Active invites"
      description="Links members have made with Invite people. Revoking one stops it working straight away."
    >
      {!invites ? (
        <div
          className="h-16 rounded-lg bg-surface-2 animate-pulse motion-reduce:animate-none"
          aria-label="Loading invites"
        />
      ) : invites.length === 0 ? (
        <p className="text-sm text-fg-3">No active invites. Members make them from the server menu → Invite people.</p>
      ) : (
        <ul className="-mx-2 divide-y divide-line">
          {invites.map((inv) => {
            const by =
              typeof inv.createdBy === 'object' ? inv.createdBy.displayName || inv.createdBy.username : 'Someone';
            return (
              <li key={inv.code} className="flex items-center gap-3 px-2 py-2.5">
                <div className="flex-1 min-w-0">
                  <p className="text-sm text-fg font-medium tabular-nums truncate">{inv.code}</p>
                  <p className="text-xs text-fg-3 truncate">
                    by {by} · {inv.uses}
                    {inv.maxUses ? `/${inv.maxUses}` : ''} {inv.uses === 1 && !inv.maxUses ? 'use' : 'uses'} ·{' '}
                    {expiryText(inv.expiresAt)}
                  </p>
                </div>
                <button
                  onClick={() => copy(inv.code)}
                  aria-label={`Copy invite ${inv.code}`}
                  title="Copy link"
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-fg-3 hover:text-fg hover:bg-surface-2 cursor-pointer shrink-0"
                >
                  <Copy className="w-4 h-4" />
                </button>
                <button
                  onClick={() => revoke(inv.code)}
                  disabled={revoking === inv.code}
                  aria-label={`Revoke invite ${inv.code}`}
                  title="Revoke"
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-fg-3 hover:text-danger-500 hover:bg-surface-2 cursor-pointer shrink-0 disabled:opacity-50"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
