import { useState } from 'react';
import { toast } from 'sonner';
import { Card, Page, SaveBar, SettingRow, Switch } from './kit';
import Select from '../ui/controls/Select';
import { staffApi, type SafetySettings } from '../../services/api/community.api';
import { useServerStore } from '../../stores/useServerStore';
import { formatClock } from '../../utils/appearance';
import type { ServerData } from '../../types';

const DEFAULTS: Omit<SafetySettings, 'joinsPausedUntil'> = {
  requireVerifiedEmail: false,
  minAccountAgeMinutes: 0,
  minMemberAgeMinutes: 0,
  raidProtection: false,
  raidJoinsPerMinute: 10,
  raidPauseMinutes: 30,
};
const minutes = (m: number) =>
  m === 0
    ? 'Off'
    : m < 60
      ? `${m} minutes`
      : m < 1440
        ? `${m / 60} hour${m === 60 ? '' : 's'}`
        : `${m / 1440} day${m === 1440 ? '' : 's'}`;
const errorOf = (e: unknown) =>
  (e as { response?: { data?: { error?: string } } })?.response?.data?.error ?? "Couldn't save. Try again.";

/**
 * Who can talk right after joining (verification), and what happens when a crowd shows up at
 * once (raid protection), plus a switch to stop all joins for a while by hand.
 */
export default function SafetyPage({ server }: { server: ServerData }) {
  const pick = (s: ServerData['safety']) => ({ ...DEFAULTS, ...(s ? { ...s, joinsPausedUntil: undefined } : {}) });
  const [saved, setSaved] = useState(() => pick(server.safety));
  const [draft, setDraft] = useState(saved);
  const [saving, setSaving] = useState(false);
  const [pausedUntil, setPausedUntil] = useState<string | null>(server.safety?.joinsPausedUntil ?? null);
  const paused = pausedUntil && new Date(pausedUntil) > new Date() ? new Date(pausedUntil) : null;
  const set = <K extends keyof typeof draft>(k: K, v: (typeof draft)[K]) => setDraft((d) => ({ ...d, [k]: v }));
  const strip = (x: typeof draft) => {
    const { joinsPausedUntil: _drop, ...rest } = x as SafetySettings;
    void _drop;
    return rest;
  };
  const dirty = JSON.stringify(strip(saved)) !== JSON.stringify(strip(draft));

  const submit = async () => {
    setSaving(true);
    try {
      const s = await staffApi.updateSafety(server._id, strip(draft));
      const v = pick({ ...s, joinsPausedUntil: s.joinsPausedUntil ?? null } as ServerData['safety']);
      setSaved(v);
      setDraft(v);
      useServerStore.getState().updateServer({ ...server, safety: { ...v, joinsPausedUntil: pausedUntil } });
      toast.success('Safety settings saved');
    } catch (e) {
      toast.error(errorOf(e));
    } finally {
      setSaving(false);
    }
  };
  const pause = async (m: number) => {
    try {
      const r = await staffApi.pauseJoins(server._id, m);
      setPausedUntil(r.joinsPausedUntil);
      toast.success(m ? `Joins paused for ${minutes(m)}` : 'Joins are open again');
    } catch (e) {
      toast.error(errorOf(e));
    }
  };

  return (
    <Page title="Safety" description="Slow down spam accounts and stop raids, without getting in regular members’ way.">
      <Card title="New members">
        <div
          className={`flex flex-wrap items-center gap-3 rounded-lg px-3 py-2.5 ${paused ? 'bg-[var(--mention-tint)]' : 'bg-surface-2'}`}
          role="status"
        >
          <span className={`w-2 h-2 rounded-full shrink-0 ${paused ? 'bg-mention' : 'bg-online'}`} aria-hidden="true" />
          <span className="text-sm text-fg flex-1 min-w-0">
            {paused ? (
              <>
                <strong>Joins are paused</strong> until {formatClock(paused)}. Invites and Discover turn people away.
              </>
            ) : (
              'Joins are open: invites and Discover work.'
            )}
          </span>
          {paused ? (
            <button type="button" onClick={() => void pause(0)} className="btn-secondary text-sm h-8 py-0">
              Open now
            </button>
          ) : (
            <div className="w-[150px]">
              <Select
                size="sm"
                ariaLabel="Pause joins"
                value={null}
                placeholder="Pause joins…"
                onChange={(m) => void pause(m)}
                options={[15, 60, 360, 1440].map((m) => ({ value: m, label: `For ${minutes(m)}` }))}
              />
            </div>
          )}
        </div>
      </Card>

      <Card
        title="Verification"
        description="Applies to members without a role. They can always read; these decide when they can post, react and speak."
      >
        <div className="divide-y divide-line">
          <div className="pb-3">
            <SettingRow
              title="Verified email"
              description="Only people who confirmed their email can talk."
              control={
                <Switch
                  checked={draft.requireVerifiedEmail}
                  onChange={(v) => set('requireVerifiedEmail', v)}
                  label="Require a verified email"
                />
              }
            />
          </div>
          <div className="py-3">
            <SettingRow
              title="Account age"
              description="Brand-new accounts wait before talking. Stops throwaway spam accounts."
              control={
                <div className="w-[140px] shrink-0">
                  <Select
                    size="sm"
                    ariaLabel="Minimum account age"
                    value={draft.minAccountAgeMinutes}
                    onChange={(v) => set('minAccountAgeMinutes', v)}
                    options={[0, 5, 60, 1440, 10080].map((m) => ({ value: m, label: minutes(m) }))}
                  />
                </div>
              }
            />
          </div>
          <div className="pt-3">
            <SettingRow
              title="Time in the server"
              description="Newcomers read for a bit first. Good with onboarding rules."
              control={
                <div className="w-[140px] shrink-0">
                  <Select
                    size="sm"
                    ariaLabel="Time in the server"
                    value={draft.minMemberAgeMinutes}
                    onChange={(v) => set('minMemberAgeMinutes', v)}
                    options={[0, 10, 60, 1440].map((m) => ({ value: m, label: minutes(m) }))}
                  />
                </div>
              }
            />
          </div>
        </div>
      </Card>

      <Card
        title="Raid protection"
        description="When too many people join at once, Camp pauses joins and tells your staff."
      >
        <SettingRow
          title="Turn on raid protection"
          control={
            <Switch checked={draft.raidProtection} onChange={(v) => set('raidProtection', v)} label="Raid protection" />
          }
        />
        {draft.raidProtection && (
          <div className="mt-4 flex flex-wrap items-center gap-2 text-sm text-fg-2">
            Pause joins when
            <div className="w-[110px]">
              <Select
                size="sm"
                ariaLabel="Joins per minute"
                value={draft.raidJoinsPerMinute}
                onChange={(v) => set('raidJoinsPerMinute', v)}
                options={[5, 10, 20, 50].map((n) => ({ value: n, label: `${n} people` }))}
              />
            </div>
            join within a minute, for
            <div className="w-[130px]">
              <Select
                size="sm"
                ariaLabel="Pause length"
                value={draft.raidPauseMinutes}
                onChange={(v) => set('raidPauseMinutes', v)}
                options={[15, 30, 60, 240].map((m) => ({ value: m, label: minutes(m) }))}
              />
            </div>
          </div>
        )}
      </Card>

      <SaveBar visible={dirty} saving={saving} onSave={submit} onReset={() => setDraft(saved)} />
    </Page>
  );
}
