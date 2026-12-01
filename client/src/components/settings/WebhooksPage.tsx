import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { formatDistanceToNowStrict } from 'date-fns';
import { Card, Page } from './kit';
import { Copy, Plus, Trash2 } from '../ui/icons';
import Select from '../ui/controls/Select';
import { toolsApi, type WebhookInfo } from '../../services/api/community.api';
import { useServerStore } from '../../stores/useServerStore';
import { copyText } from '../ui/CampMenu';
import { avatarStyle } from '../../utils/identity';

const errorOf = (e: unknown) =>
  (e as { response?: { data?: { error?: string } } })?.response?.data?.error ?? "Couldn't do that. Try again.";

/**
 * Webhooks: a secret URL that lets another service (CI, a form, a bot) post into a channel.
 * The URL is shown once, right after it's made or reset; Camp only keeps a hash of it.
 */
export default function WebhooksPage({ serverId }: { serverId: string }) {
  const [hooks, setHooks] = useState<WebhookInfo[] | null>(null);
  const [fresh, setFresh] = useState<{ id: string; url: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const categories = useServerStore((s) => s.categories);
  const uncategorized = useServerStore((s) => s.uncategorizedChannels);
  const textChannels = useMemo(
    () => [...uncategorized, ...categories.flatMap((c) => c.channels || [])].filter((c) => c.type === 'text'),
    [categories, uncategorized]
  );
  const channelOptions = textChannels.map((c) => ({ value: c._id, label: `#${c.name}` }));

  useEffect(() => {
    toolsApi
      .webhooks(serverId)
      .then(setHooks)
      .catch((e) => toast.error(errorOf(e)));
  }, [serverId]);

  const full = (url: string) => `${window.location.origin}${url}`;
  const create = async () => {
    if (!textChannels.length) return;
    try {
      const w = await toolsApi.createWebhook(serverId, `Webhook ${(hooks?.length ?? 0) + 1}`, textChannels[0]._id);
      setHooks((h) => [...(h ?? []), w]);
      setFresh({ id: w._id, url: full(w.url!) });
    } catch (e) {
      toast.error(errorOf(e));
    }
  };
  const update = async (w: WebhookInfo, patch: Parameters<typeof toolsApi.updateWebhook>[1]) => {
    try {
      const next = await toolsApi.updateWebhook(w._id, patch);
      setHooks((h) => h?.map((x) => (x._id === w._id ? next : x)) ?? h);
      if (next.url) setFresh({ id: w._id, url: full(next.url) });
    } catch (e) {
      toast.error(errorOf(e));
    }
  };
  const remove = async (id: string) => {
    try {
      await toolsApi.deleteWebhook(id);
      setHooks((h) => h?.filter((x) => x._id !== id) ?? h);
      toast.success('Webhook deleted. Its URL no longer works.');
    } catch (e) {
      toast.error(errorOf(e));
    } finally {
      setConfirmDelete(null);
    }
  };

  return (
    <Page
      title="Webhooks"
      description="Let other apps post into a channel, like build results, form answers or alerts. Treat the URL like a password."
    >
      <Card
        title={`${hooks?.length ?? 0} webhook${hooks?.length === 1 ? '' : 's'}`}
        action={
          <button
            type="button"
            onClick={() => void create()}
            disabled={!hooks || !textChannels.length}
            className="btn-primary text-sm h-9 py-0 inline-flex items-center gap-1.5 disabled:opacity-40"
          >
            <Plus className="w-4 h-4" /> New webhook
          </button>
        }
      >
        {hooks === null ? (
          <div className="h-16 rounded-lg bg-surface-2 animate-pulse motion-reduce:animate-none" />
        ) : hooks.length === 0 ? (
          <p className="text-sm text-fg-3">No webhooks yet. Make one, then paste its URL into the other app.</p>
        ) : (
          <ul className="space-y-3">
            {hooks.map((w) => (
              <li key={w._id} className="rounded-xl bg-surface-2 p-3">
                <div className="flex flex-wrap items-center gap-3">
                  <span
                    style={avatarStyle(w._id)}
                    className="w-10 h-10 rounded-full flex items-center justify-center text-[15px] font-semibold shrink-0"
                    aria-hidden="true"
                  >
                    {w.name.charAt(0).toUpperCase()}
                  </span>
                  <input
                    defaultValue={w.name}
                    aria-label="Webhook name"
                    maxLength={80}
                    onBlur={(e) => {
                      const v = e.target.value.trim();
                      if (v && v !== w.name) void update(w, { name: v });
                    }}
                    className="flex-1 min-w-[140px] input text-sm px-3 h-9"
                  />
                  <div className="w-[170px]">
                    <Select
                      size="sm"
                      ariaLabel={`Channel for ${w.name}`}
                      value={w.channelId}
                      onChange={(channelId) => void update(w, { channelId })}
                      options={channelOptions}
                    />
                  </div>
                </div>
                {fresh?.id === w._id ? (
                  <div className="mt-3 rounded-lg bg-surface p-3">
                    <p className="text-xs font-semibold text-fg mb-1.5">
                      Copy this URL now. For safety it won’t be shown again.
                    </p>
                    <div className="flex gap-2">
                      <code className="flex-1 min-w-0 truncate rounded-md bg-surface-2 px-2 py-1.5 text-xs text-fg-2">
                        {fresh.url}
                      </code>
                      <button
                        type="button"
                        onClick={() => void copyText(fresh.url, 'Webhook URL')}
                        className="h-8 px-3 rounded-lg bg-fg text-bg text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                      >
                        <Copy className="w-3.5 h-3.5" /> Copy
                      </button>
                    </div>
                    <p className="mt-2 text-xs text-fg-3">
                      Post with:{' '}
                      <code className="text-fg-2">
                        curl -X POST -H &quot;Content-Type: application/json&quot; -d &apos;{'{'}
                        &quot;content&quot;:&quot;Hello&quot;{'}'}&apos; URL
                      </code>
                    </p>
                  </div>
                ) : null}
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-fg-3">
                  <span>
                    {w.uses ? `Posted ${w.uses} time${w.uses === 1 ? '' : 's'}` : 'Not used yet'}
                    {w.lastUsedAt && `, last ${formatDistanceToNowStrict(new Date(w.lastUsedAt), { addSuffix: true })}`}
                  </span>
                  <span className="ml-auto flex gap-1">
                    <button
                      type="button"
                      onClick={() => void update(w, { resetToken: true })}
                      className="h-7 px-2 rounded-md font-semibold text-fg-2 hover:text-fg hover:bg-raised cursor-pointer"
                      title="The old URL stops working"
                    >
                      New URL
                    </button>
                    {confirmDelete === w._id ? (
                      <>
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(null)}
                          className="h-7 px-2 rounded-md font-semibold text-fg-2 hover:bg-raised cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => void remove(w._id)}
                          className="h-7 px-2 rounded-md font-semibold text-mention bg-[var(--mention-tint)] cursor-pointer"
                        >
                          Delete
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(w._id)}
                        aria-label={`Delete ${w.name}`}
                        className="w-7 h-7 rounded-md flex items-center justify-center text-fg-3 hover:text-mention hover:bg-raised cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <p className="text-xs text-fg-3">
        Posts show the webhook’s name with an APP tag. Send JSON:{' '}
        <code className="text-fg-2">{'{ "content": "…", "username": "optional", "avatarUrl": "optional https" }'}</code>
        . Up to 30 posts a minute each.
      </p>
    </Page>
  );
}
