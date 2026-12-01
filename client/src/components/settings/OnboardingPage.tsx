import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Card, Page, SaveBar, SettingRow, Switch, labelCls } from './kit';
import { ArrowDown, ArrowUp, Plus, Trash2 } from '../ui/icons';
import Select from '../ui/controls/Select';
import { communityApi } from '../../services/api/community.api';
import { useServerStore } from '../../stores/useServerStore';
import type { OnboardingSettings, ServerData } from '../../types';

const DEFAULTS: OnboardingSettings = {
  enabled: false,
  welcomeTitle: '',
  welcomeMessage: '',
  rules: [],
  requireAgreement: false,
  systemChannelId: null,
};

/**
 * What a newcomer meets: a welcome card with the server's rules, optionally an "I agree" they
 * must press before they can talk, and a "joined" line in a channel of your choice.
 */
export default function OnboardingPage({ server }: { server: ServerData }) {
  const initial = useMemo(() => ({ ...DEFAULTS, ...(server.onboarding ?? {}) }), [server.onboarding]);
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState(initial);
  const [saving, setSaving] = useState(false);
  const categories = useServerStore((s) => s.categories);
  const uncategorized = useServerStore((s) => s.uncategorizedChannels);
  const textChannels = useMemo(
    () => [...uncategorized, ...categories.flatMap((c) => c.channels || [])].filter((c) => c.type === 'text'),
    [categories, uncategorized]
  );

  const set = <K extends keyof OnboardingSettings>(k: K, v: OnboardingSettings[K]) =>
    setDraft((d) => ({ ...d, [k]: v }));
  const setRule = (i: number, v: string) =>
    set(
      'rules',
      draft.rules.map((r, j) => (j === i ? v : r))
    );
  const moveRule = (i: number, by: -1 | 1) => {
    const next = [...draft.rules];
    const [r] = next.splice(i, 1);
    next.splice(i + by, 0, r);
    set('rules', next);
  };
  const dirty = JSON.stringify(saved) !== JSON.stringify(draft);

  const submit = async () => {
    setSaving(true);
    try {
      const clean = { ...draft, rules: draft.rules.map((r) => r.trim()).filter(Boolean) };
      const v = { ...DEFAULTS, ...(await communityApi.updateOnboarding(server._id, clean)) };
      setSaved(v);
      setDraft(v);
      useServerStore.getState().updateServer({ ...server, onboarding: v });
      toast.success('Onboarding saved');
    } catch (e) {
      toast.error(
        (e as { response?: { data?: { error?: string } } })?.response?.data?.error ?? "Couldn't save. Try again."
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <Page
      title="Onboarding"
      description="How newcomers are welcomed: a greeting, your rules, and a heads-up to everyone when they arrive."
    >
      <Card>
        <SettingRow
          title="Welcome newcomers"
          description="Show a welcome card with your rules the first time someone opens the server."
          control={<Switch checked={draft.enabled} onChange={(v) => set('enabled', v)} label="Welcome newcomers" />}
        />
      </Card>

      <fieldset disabled={!draft.enabled} className={`space-y-4 ${draft.enabled ? '' : 'opacity-50'}`}>
        <Card title="Welcome card">
          <div className="space-y-4">
            <div>
              <label htmlFor="ob-title" className={labelCls}>
                Title
              </label>
              <input
                id="ob-title"
                value={draft.welcomeTitle}
                onChange={(e) => set('welcomeTitle', e.target.value.slice(0, 80))}
                placeholder={`Welcome to ${server.name}!`}
                className="w-full input text-sm px-3 h-10"
              />
            </div>
            <div>
              <label htmlFor="ob-message" className={labelCls}>
                Message
              </label>
              <textarea
                id="ob-message"
                value={draft.welcomeMessage}
                onChange={(e) => set('welcomeMessage', e.target.value.slice(0, 1000))}
                rows={3}
                placeholder="What this place is about, and where to start."
                className="w-full input text-sm px-3 py-2 resize-none"
              />
            </div>
          </div>
        </Card>

        <Card title="Rules" description="Short and clear works best. Up to 20.">
          <ol className="space-y-2">
            {draft.rules.map((r, i) => (
              <li key={i} className="flex items-center gap-2">
                <span className="w-6 text-right text-sm font-semibold text-fg-3 tabular-nums shrink-0">{i + 1}.</span>
                <input
                  value={r}
                  aria-label={`Rule ${i + 1}`}
                  onChange={(e) => setRule(i, e.target.value.slice(0, 300))}
                  className="flex-1 min-w-0 input text-sm px-3 h-10"
                />
                <button
                  type="button"
                  aria-label="Move up"
                  disabled={i === 0}
                  onClick={() => moveRule(i, -1)}
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-fg-3 hover:text-fg hover:bg-surface-2 disabled:opacity-30 cursor-pointer"
                >
                  <ArrowUp className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  aria-label="Move down"
                  disabled={i === draft.rules.length - 1}
                  onClick={() => moveRule(i, 1)}
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-fg-3 hover:text-fg hover:bg-surface-2 disabled:opacity-30 cursor-pointer"
                >
                  <ArrowDown className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  aria-label={`Delete rule ${i + 1}`}
                  onClick={() =>
                    set(
                      'rules',
                      draft.rules.filter((_, j) => j !== i)
                    )
                  }
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-fg-3 hover:text-mention hover:bg-surface-2 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </li>
            ))}
          </ol>
          {draft.rules.length < 20 && (
            <button
              type="button"
              onClick={() => set('rules', [...draft.rules, ''])}
              className="mt-3 h-9 px-3 rounded-lg bg-surface-2 text-sm font-semibold text-fg hover:bg-raised inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" /> Add a rule
            </button>
          )}
          <div className="mt-4 pt-4 shadow-[0_-1px_0_var(--line)]">
            <SettingRow
              title="Ask newcomers to agree first"
              description="They can read right away, but can’t post, react or talk in voice until they press “I agree”. People already here aren’t asked."
              control={
                <Switch
                  checked={draft.requireAgreement}
                  disabled={draft.rules.filter((r) => r.trim()).length === 0}
                  onChange={(v) => set('requireAgreement', v)}
                  label="Ask newcomers to agree"
                />
              }
            />
          </div>
        </Card>
      </fieldset>

      <Card title="Join messages" description="Post “… joined the server” in a channel when someone arrives.">
        <div className="max-w-[320px]">
          <Select
            ariaLabel="Join message channel"
            value={draft.systemChannelId ?? ''}
            onChange={(v) => set('systemChannelId', v || null)}
            options={[
              { value: '', label: 'Don’t post' },
              ...textChannels.map((c) => ({ value: c._id, label: `#${c.name}` })),
            ]}
          />
        </div>
      </Card>

      <SaveBar visible={dirty} saving={saving} onSave={submit} onReset={() => setDraft(saved)} />
    </Page>
  );
}
