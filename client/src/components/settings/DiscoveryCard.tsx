import { useState } from 'react';
import { toast } from 'sonner';
import { Card } from './kit';
import { X } from '../ui/icons';
import Select from '../ui/controls/Select';
import { Checkbox } from '../ui/controls/Checkbox';
import { serverApi } from '../../services/api/server.api';
import { DISCOVERY_CATEGORIES } from '../../services/api/discovery.api';
import { useServerStore } from '../../stores/useServerStore';
import type { ServerData } from '../../types';

/** List the server in Discover: on/off, a category and up to 5 tags (used for search and recommendations). */
export default function DiscoveryCard({ server }: { server: ServerData }) {
  const updateServer = useServerStore((s) => s.updateServer);
  const [on, setOn] = useState(!!server.discoverable);
  const [category, setCategory] = useState(server.category ?? 'other');
  const [tags, setTags] = useState<string[]>(server.tags ?? []);
  const [tagInput, setTagInput] = useState('');
  const [saving, setSaving] = useState(false);
  const dirty =
    on !== !!server.discoverable ||
    category !== (server.category ?? 'other') ||
    tags.join(',') !== (server.tags ?? []).join(',');

  const addTag = () => {
    const t = tagInput.trim().toLowerCase();
    if (t.length < 2 || tags.includes(t) || tags.length >= 5) return;
    setTags([...tags, t]);
    setTagInput('');
  };

  const save = async () => {
    setSaving(true);
    try {
      const { server: updated } = await serverApi.updateServer(server._id, { discoverable: on, category, tags });
      updateServer(updated);
      toast.success(on ? 'Your server is listed in Discover' : 'Discovery settings saved');
    } catch (err) {
      toast.error(
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error || "Couldn't save. Try again."
      );
    } finally {
      setSaving(false);
    }
  };

  const label = 'block text-[11px] font-semibold text-fg-3 uppercase tracking-[0.08em] mb-1.5';
  return (
    <Card
      title="Discovery"
      description="List this server in Discover so anyone can find and join it without an invite. It needs a description of at least 20 characters."
    >
      <Checkbox checked={on} onChange={setOn} label={<span className="font-medium text-fg">Show in Discover</span>} />
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="disc-category" className={label}>
            Category
          </label>
          <Select
            id="disc-category"
            ariaLabel="Category"
            value={category}
            onChange={setCategory}
            options={DISCOVERY_CATEGORIES.map((c) => ({ value: c.id, label: c.label }))}
          />
        </div>
        <div>
          <label htmlFor="disc-tag" className={label}>
            Tags <span className="normal-case tracking-normal font-normal text-fg-4">({tags.length}/5)</span>
          </label>
          <input
            id="disc-tag"
            value={tagInput}
            onChange={(e) => setTagInput(e.target.value.slice(0, 20))}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ',') {
                e.preventDefault();
                addTag();
              }
            }}
            disabled={tags.length >= 5}
            placeholder={tags.length >= 5 ? 'Up to 5 tags' : 'Type a tag, press Enter'}
            className="w-full input text-sm px-3 h-10"
          />
        </div>
      </div>
      {tags.length > 0 && (
        <ul className="mt-2.5 flex flex-wrap gap-1.5">
          {tags.map((t) => (
            <li
              key={t}
              className="h-7 pl-2.5 pr-1 rounded-md bg-surface-2 text-[13px] text-fg-2 inline-flex items-center gap-1"
            >
              {t}
              <button
                type="button"
                onClick={() => setTags(tags.filter((x) => x !== t))}
                aria-label={`Remove tag ${t}`}
                className="w-5 h-5 rounded flex items-center justify-center text-fg-3 hover:text-fg hover:bg-raised cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-4">
        <button
          type="button"
          onClick={save}
          disabled={!dirty || saving}
          className="btn-primary text-sm disabled:opacity-40"
        >
          {saving ? 'Saving…' : 'Save discovery settings'}
        </button>
      </div>
    </Card>
  );
}
