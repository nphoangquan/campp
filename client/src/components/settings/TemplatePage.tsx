import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { formatDistanceToNowStrict } from 'date-fns';
import { Card, Page, labelCls } from './kit';
import { Copy, Hash, Volume2 } from '../ui/icons';
import { toolsApi, type TemplateInfo, type TemplatePreview } from '../../services/api/community.api';
import { copyText } from '../ui/CampMenu';

const errorOf = (e: unknown) =>
  (e as { response?: { data?: { error?: string } } })?.response?.data?.error ?? "Couldn't do that. Try again.";

/** The structure a template makes: categories with their channels, and roles. */
export function TemplateOutline({ preview }: { preview: TemplatePreview }) {
  return (
    <div className="rounded-xl bg-surface-2 p-3 text-sm max-h-[260px] overflow-y-auto">
      <p className="text-xs text-fg-3 mb-2">
        {preview.counts.text} text · {preview.counts.voice} voice · {preview.counts.roles} roles
      </p>
      {preview.loose.map((c) => (
        <p key={`l-${c.name}`} className="flex items-center gap-1.5 text-fg-2 py-0.5">
          {c.type === 'voice' ? (
            <Volume2 className="w-3.5 h-3.5 text-fg-4" />
          ) : (
            <Hash className="w-3.5 h-3.5 text-fg-4" />
          )}
          {c.name}
        </p>
      ))}
      {preview.categories.map((cat, i) => (
        <div key={`${cat.name}-${i}`} className="mt-2">
          <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-fg-3">
            {cat.emoji} {cat.name}
          </p>
          {cat.channels.map((c, j) => (
            <p key={`${c.name}-${j}`} className="flex items-center gap-1.5 text-fg-2 py-0.5 pl-1">
              {c.type === 'voice' ? (
                <Volume2 className="w-3.5 h-3.5 text-fg-4" />
              ) : (
                <Hash className="w-3.5 h-3.5 text-fg-4" />
              )}
              {c.name}
            </p>
          ))}
        </div>
      ))}
      {preview.roles.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {preview.roles.map((r, i) => (
            <span
              key={`${r.name}-${i}`}
              className="inline-flex items-center gap-1 h-6 px-2 rounded-full bg-surface text-xs text-fg-2"
            >
              <span className="w-2 h-2 rounded-full" style={{ background: r.color }} aria-hidden="true" />
              {r.name}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Server template: share this server's setup (roles, categories, channels, permissions; never
 * people or messages) as a code anyone can start a new server from. Sync it after changes.
 */
export default function TemplatePage({ serverId, serverName }: { serverId: string; serverName: string }) {
  const [t, setT] = useState<TemplateInfo | null | undefined>(undefined);
  const [name, setName] = useState(serverName);
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    toolsApi
      .serverTemplate(serverId)
      .then((x) => {
        setT(x);
        if (x) {
          setName(x.name);
          setDescription(x.description);
        }
      })
      .catch((e) => {
        setT(null);
        toast.error(errorOf(e));
      });
  }, [serverId]);

  const save = async () => {
    setBusy(true);
    try {
      const x = await toolsApi.saveTemplate(serverId, name.trim(), description.trim());
      toast.success(t ? 'Template synced with the server' : 'Template made. Share the code!');
      setT(x);
    } catch (e) {
      toast.error(errorOf(e));
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    setBusy(true);
    try {
      await toolsApi.deleteTemplate(serverId);
      setT(null);
      setConfirmDelete(false);
      toast.success('Template deleted. The code no longer works.');
    } catch (e) {
      toast.error(errorOf(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page
      title="Server template"
      description="Share how this server is set up, so others can start their own from it. Only the structure is copied: no members, messages or files."
    >
      {t === undefined ? (
        <div className="h-40 rounded-xl bg-surface animate-pulse motion-reduce:animate-none" />
      ) : (
        <>
          {t && (
            <Card title="Template code">
              <div className="flex flex-wrap items-center gap-2">
                <code className="flex-1 min-w-[160px] rounded-lg bg-surface-2 px-3 h-10 flex items-center text-[15px] font-semibold tracking-wide text-fg">
                  {t.code}
                </code>
                <button
                  type="button"
                  onClick={() => void copyText(t.code, 'Template code')}
                  className="btn-primary text-sm h-10 py-0 inline-flex items-center gap-1.5"
                >
                  <Copy className="w-4 h-4" /> Copy code
                </button>
              </div>
              <p className="mt-2 text-xs text-fg-3">
                Used {t.uses} time{t.uses === 1 ? '' : 's'} · synced{' '}
                {formatDistanceToNowStrict(new Date(t.syncedAt), { addSuffix: true })}. To use it: Add a server › Use a
                template code.
              </p>
            </Card>
          )}
          <Card title={t ? 'Details' : 'Make a template'}>
            <div className="space-y-4">
              <div>
                <label htmlFor="tpl-name" className={labelCls}>
                  Name
                </label>
                <input
                  id="tpl-name"
                  value={name}
                  maxLength={100}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full input text-sm px-3 h-10"
                />
              </div>
              <div>
                <label htmlFor="tpl-desc" className={labelCls}>
                  What it’s for <span className="normal-case tracking-normal font-normal text-fg-4">(optional)</span>
                </label>
                <textarea
                  id="tpl-desc"
                  value={description}
                  maxLength={300}
                  rows={2}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="A study group with focus rooms and a resources board"
                  className="w-full input text-sm px-3 py-2 resize-none"
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy || !name.trim()}
                  onClick={() => void save()}
                  className="btn-primary text-sm h-9 py-0 disabled:opacity-40"
                >
                  {t ? 'Sync with the server now' : 'Make template'}
                </button>
                {t &&
                  (confirmDelete ? (
                    <>
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(false)}
                        className="btn-secondary text-sm h-9 py-0"
                      >
                        Keep it
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void remove()}
                        className="btn-danger text-sm h-9 py-0"
                      >
                        Delete template
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(true)}
                      className="h-9 px-3 rounded-lg text-sm font-semibold text-mention hover:bg-[var(--mention-tint)] cursor-pointer"
                    >
                      Delete template
                    </button>
                  ))}
              </div>
              {t && (
                <p className="text-xs text-fg-3">
                  The template doesn’t change on its own: sync it after you add channels or roles.
                </p>
              )}
            </div>
          </Card>
          {t && (
            <Card title="What it makes">
              <TemplateOutline preview={t.preview} />
            </Card>
          )}
        </>
      )}
    </Page>
  );
}
