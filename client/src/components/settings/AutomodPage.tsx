import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Card, Page, SaveBar, SettingRow, Switch, labelCls } from './kit';
import { X } from '../ui/icons';
import Select from '../ui/controls/Select';
import { Checkbox } from '../ui/controls/Checkbox';
import { communityApi } from '../../services/api/community.api';
import { rolesFor } from '../../hooks/usePermissions';
import type { AutomodSettings, Role } from '../../types';

const DEFAULTS: AutomodSettings = {
  enabled: false,
  blockedWords: [],
  blockLinks: false,
  allowedDomains: [],
  blockInvites: false,
  mentionLimit: 0,
  action: 'block_alert',
  timeoutMinutes: 10,
  exemptRoleIds: [],
};

/** Chips with an input: type and press Enter (or paste a comma list) to add. */
function ChipList({
  items,
  onChange,
  placeholder,
  label,
  max,
}: {
  items: string[];
  onChange: (v: string[]) => void;
  placeholder: string;
  label: string;
  max: number;
}) {
  const [draft, setDraft] = useState('');
  const add = (raw: string) => {
    const next = raw
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean)
      .filter((x) => !items.some((i) => i.toLowerCase() === x.toLowerCase()));
    if (next.length) onChange([...items, ...next].slice(0, max));
    setDraft('');
  };
  return (
    <div className="rounded-lg bg-surface-2 p-2 flex flex-wrap gap-1.5 focus-within:ring-4 focus-within:ring-link/15">
      {items.map((w) => (
        <span
          key={w}
          className="inline-flex items-center gap-1 h-7 pl-2.5 pr-1 rounded-md bg-surface text-[13px] text-fg"
        >
          {w}
          <button
            type="button"
            aria-label={`Remove ${w}`}
            onClick={() => onChange(items.filter((x) => x !== w))}
            className="w-5 h-5 rounded flex items-center justify-center text-fg-3 hover:text-fg cursor-pointer"
          >
            <X className="w-3 h-3" />
          </button>
        </span>
      ))}
      <input
        value={draft}
        aria-label={label}
        onChange={(e) => (e.target.value.includes(',') ? add(e.target.value) : setDraft(e.target.value))}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            add(draft);
          } else if (e.key === 'Backspace' && !draft && items.length) onChange(items.slice(0, -1));
        }}
        onBlur={() => draft && add(draft)}
        placeholder={items.length >= max ? `Limit of ${max} reached` : placeholder}
        disabled={items.length >= max}
        className="flex-1 min-w-[140px] h-7 bg-transparent px-1 text-sm text-fg placeholder:text-fg-4 focus:outline-none"
      />
    </div>
  );
}

/**
 * AutoMod: rules checked on every message (and edit, and poll) before it's posted. Moderators
 * and exempt roles are never stopped. What happens to a broken rule is one choice for all.
 */
export default function AutomodPage({ serverId }: { serverId: string }) {
  const [saved, setSaved] = useState<AutomodSettings | null>(null);
  const [draft, setDraft] = useState<AutomodSettings>(DEFAULTS);
  const [roles, setRoles] = useState<Role[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    communityApi
      .getAutomod(serverId)
      .then((a) => {
        const v = { ...DEFAULTS, ...a };
        setSaved(v);
        setDraft(v);
      })
      .catch(() => toast.error("Couldn't load AutoMod."));
    void rolesFor(serverId).then((r) => setRoles(r.filter((x) => !x.isSystemRole || x.type === 'member')));
  }, [serverId]);

  const set = <K extends keyof AutomodSettings>(k: K, v: AutomodSettings[K]) => setDraft((d) => ({ ...d, [k]: v }));
  const dirty = !!saved && JSON.stringify(saved) !== JSON.stringify(draft);
  const submit = async () => {
    setSaving(true);
    try {
      const v = { ...DEFAULTS, ...(await communityApi.updateAutomod(serverId, draft)) };
      setSaved(v);
      setDraft(v);
      toast.success(v.enabled ? 'AutoMod is watching' : 'AutoMod saved (off)');
    } catch (e) {
      toast.error(
        (e as { response?: { data?: { error?: string } } })?.response?.data?.error ?? "Couldn't save. Try again."
      );
    } finally {
      setSaving(false);
    }
  };

  if (!saved) {
    return (
      <Page title="AutoMod">
        <div className="h-40 rounded-xl bg-surface animate-pulse motion-reduce:animate-none" />
      </Page>
    );
  }

  const off = !draft.enabled;
  return (
    <Page
      title="AutoMod"
      description="Stops rule-breaking messages before anyone sees them. Moderators are never blocked; the author is told why."
    >
      <Card>
        <SettingRow
          title="Turn on AutoMod"
          description={draft.enabled ? 'Checking every message, edit and poll.' : 'Off: nothing is checked.'}
          control={<Switch checked={draft.enabled} onChange={(v) => set('enabled', v)} label="AutoMod" />}
        />
      </Card>

      <fieldset disabled={off} className={`space-y-4 transition-opacity ${off ? 'opacity-50' : ''}`}>
        <Card
          title="Blocked words"
          description="Whole words or phrases; case and accents are ignored, so “đá” also catches “DA”. Authors aren’t told which word."
        >
          <ChipList
            items={draft.blockedWords}
            onChange={(v) => set('blockedWords', v)}
            placeholder="Add a word, press Enter"
            label="Add blocked word"
            max={200}
          />
          <p className="text-xs text-fg-4 mt-1.5 tabular-nums">{draft.blockedWords.length} / 200</p>
        </Card>

        <Card title="Links and spam">
          <div className="divide-y divide-line">
            <div className="pb-3">
              <SettingRow
                title="Block links"
                description="Any web link, except sites you allow below."
                control={
                  <Switch checked={draft.blockLinks} onChange={(v) => set('blockLinks', v)} label="Block links" />
                }
              />
              {draft.blockLinks && (
                <div className="mt-3">
                  <span className={labelCls}>Allowed sites</span>
                  <ChipList
                    items={draft.allowedDomains}
                    onChange={(v) => set('allowedDomains', v)}
                    placeholder="youtube.com"
                    label="Add allowed site"
                    max={50}
                  />
                  <p className="text-xs text-fg-4 mt-1.5">Subdomains count too: youtube.com allows www.youtube.com.</p>
                </div>
              )}
            </div>
            <div className="py-3">
              <SettingRow
                title="Block invites to other servers"
                description="Stops people advertising their own server here."
                control={
                  <Switch
                    checked={draft.blockInvites}
                    onChange={(v) => set('blockInvites', v)}
                    label="Block invite links"
                  />
                }
              />
            </div>
            <div className="pt-3">
              <SettingRow
                title="Mention spam"
                description="Block messages that ping too many people at once (@everyone counts as one)."
                control={
                  <div className="w-[150px] shrink-0">
                    <Select
                      ariaLabel="Mention limit"
                      value={draft.mentionLimit}
                      onChange={(v) => set('mentionLimit', v)}
                      options={[
                        { value: 0, label: 'Off' },
                        ...[3, 5, 8, 10, 15, 20].map((n) => ({ value: n, label: `More than ${n}` })),
                      ]}
                    />
                  </div>
                }
              />
            </div>
          </div>
        </Card>

        <Card title="When a rule is broken" description="The message is never posted. On top of that:">
          <div className="grid gap-2">
            {(
              [
                ['block', 'Just block it', 'Only the author knows.'],
                ['block_alert', 'Block and tell moderators', 'Moderators get an alert; it’s written to the audit log.'],
                [
                  'block_timeout',
                  'Block, tell moderators, and mute the author',
                  'For repeat spam. They can still read.',
                ],
              ] as const
            ).map(([value, label, hint]) => {
              const on = draft.action === value;
              return (
                <label
                  key={value}
                  className={`flex items-center gap-3 px-3 py-2.5 rounded-lg cursor-pointer transition-colors ${
                    on ? 'bg-surface-2 shadow-[inset_0_0_0_2px_var(--fg)]' : 'bg-surface-2/50 hover:bg-surface-2'
                  }`}
                >
                  <input
                    type="radio"
                    name="automod-action"
                    className="peer sr-only"
                    checked={on}
                    onChange={() => set('action', value)}
                  />
                  <span
                    aria-hidden="true"
                    className={`w-[18px] h-[18px] rounded-full shrink-0 flex items-center justify-center peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-link/70 ${
                      on ? 'bg-fg' : 'bg-surface shadow-[inset_0_0_0_1.5px_var(--line-strong)]'
                    }`}
                  >
                    {on && <span className="w-2 h-2 rounded-full bg-bg" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-fg">{label}</span>
                    <span className="block text-xs text-fg-3">{hint}</span>
                  </span>
                  {value === 'block_timeout' && on && (
                    <span className="w-[130px] shrink-0" onClick={(e) => e.preventDefault()}>
                      <Select
                        size="sm"
                        ariaLabel="Mute length"
                        value={draft.timeoutMinutes}
                        onChange={(v) => set('timeoutMinutes', v)}
                        options={[5, 10, 30, 60, 360, 1440].map((m) => ({
                          value: m,
                          label:
                            m < 60 ? `${m} minutes` : m === 60 ? '1 hour' : m === 1440 ? '1 day' : `${m / 60} hours`,
                        }))}
                      />
                    </span>
                  )}
                </label>
              );
            })}
          </div>
        </Card>

        <Card
          title="Exempt roles"
          description="People with these roles are never checked. Moderators always are exempt."
        >
          {roles.length === 0 ? (
            <p className="text-sm text-fg-3">No roles yet.</p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2">
              {roles.map((r) => (
                <Checkbox
                  key={r._id}
                  checked={draft.exemptRoleIds.includes(r._id)}
                  onChange={(on) =>
                    set(
                      'exemptRoleIds',
                      on ? [...draft.exemptRoleIds, r._id] : draft.exemptRoleIds.filter((id) => id !== r._id)
                    )
                  }
                  label={
                    <span className="inline-flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full" style={{ background: r.color }} aria-hidden="true" />
                      {r.isSystemRole ? 'Everyone (Member)' : r.name}
                    </span>
                  }
                />
              ))}
            </div>
          )}
        </Card>
      </fieldset>

      <SaveBar visible={dirty} saving={saving} onSave={submit} onReset={() => setDraft(saved)} />
    </Page>
  );
}
