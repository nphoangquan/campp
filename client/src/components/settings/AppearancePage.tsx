import { Card, Page, SettingRow, Switch, labelCls } from './kit';
import { Desktop, Moon, Sun } from '../ui/icons';
import Segmented from '../ui/controls/Segmented';
import Select from '../ui/controls/Select';
import { useTheme, type ThemePref } from '../../hooks/useTheme';
import { CHAT_SIZES, formatClock, gutterClock, useAppearance } from '../../utils/appearance';
import { avatarStyle, nameStyle } from '../../utils/identity';
import { useAuthStore } from '../../stores/useAuthStore';

const THEMES: { value: ThemePref; label: string; icon: typeof Sun; hint: string }[] = [
  { value: 'light', label: 'Light', icon: Sun, hint: 'Paper white' },
  { value: 'dark', label: 'Dark', icon: Moon, hint: 'Easy at night' },
  { value: 'system', label: 'Match device', icon: Desktop, hint: 'Follows your OS' },
];

/** A two-message sample drawn with the chat's own classes, so every change shows here first. */
function Preview() {
  const me = useAuthStore((s) => s.user);
  // re-render on clock changes
  useAppearance((s) => s.clock);
  const t1 = new Date();
  t1.setHours(21, 4, 0, 0);
  const t2 = new Date(t1.getTime() + 60_000);
  const t3 = new Date(t1.getTime() + 120_000);
  const row = (id: string, name: string, text: string, at: Date, head: boolean) => (
    <div className={`msg-row relative px-3 rounded-lg ${head ? 'msg-head mt-3 pt-1 pb-0.5' : 'py-0.5'}`}>
      <div className="flex gap-3">
        {head ? (
          <span
            style={avatarStyle(id)}
            className="w-10 h-10 rounded-full flex items-center justify-center shrink-0 text-[15px] font-semibold"
          >
            {name.charAt(0)}
          </span>
        ) : (
          <span className="w-10 shrink-0 text-right text-[11px] text-fg-4 tabular-nums leading-[var(--chat-font,15px)] pt-[3px]">
            {gutterClock(at)}
          </span>
        )}
        <div className="min-w-0">
          {head && (
            <p className="flex items-baseline gap-2">
              <span style={nameStyle(id)} className="font-semibold text-[15px]">
                {name}
              </span>
              <span className="text-xs text-fg-4 tabular-nums">{formatClock(at)}</span>
            </p>
          )}
          <div className="text-fg text-[length:var(--chat-font,15px)] leading-[1.55]">{text}</div>
        </div>
      </div>
    </div>
  );
  return (
    <div aria-hidden="true" className="rounded-xl bg-bg p-2 pb-3 -mt-1 select-none">
      {row('preview-a', 'Linh', 'Tối nay 9h vào voice nha, mình mở phòng trước.', t1, true)}
      {row('preview-a', 'Linh', 'Nhớ mang tai nghe!', t2, false)}
      {row(me?._id ?? 'preview-b', me?.displayName ?? 'You', 'Ok, mình vào liền 🎧', t3, true)}
    </div>
  );
}

export default function AppearancePage() {
  const { pref, setTheme } = useTheme();
  const a = useAppearance();
  return (
    <Page title="Appearance" description="How Camp looks on this device. Changes show right away.">
      <Card title="Theme">
        <div role="radiogroup" aria-label="Theme" className="grid grid-cols-3 gap-2">
          {THEMES.map((t) => {
            const on = pref === t.value;
            return (
              <button
                key={t.value}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => setTheme(t.value)}
                className={`flex flex-col items-start gap-2 p-3 rounded-xl text-left cursor-pointer transition-colors ${
                  on ? 'bg-surface-2 shadow-[inset_0_0_0_2px_var(--fg)]' : 'bg-surface-2/50 hover:bg-surface-2'
                }`}
              >
                <span
                  className={`w-full h-14 rounded-lg flex items-center justify-center ${
                    t.value === 'light'
                      ? 'bg-[#f6f5f2] text-[#1d1d1f]'
                      : t.value === 'dark'
                        ? 'bg-[#17181b] text-[#e8e8ea]'
                        : 'bg-[linear-gradient(135deg,#f6f5f2_50%,#17181b_50%)] text-fg-3'
                  }`}
                >
                  <t.icon className="w-5 h-5" />
                </span>
                <span>
                  <span className="block text-sm font-semibold text-fg">{t.label}</span>
                  <span className="block text-xs text-fg-3">{t.hint}</span>
                </span>
              </button>
            );
          })}
        </div>
      </Card>

      <Card title="Chat" description="Text size and spacing for messages, threads and DMs.">
        <Preview />
        <div className="mt-4 space-y-4">
          <div>
            <span className={labelCls}>Text size</span>
            <Segmented
              ariaLabel="Chat text size"
              value={a.chatSize}
              onChange={(chatSize) => a.set({ chatSize })}
              options={CHAT_SIZES.map((s) => ({ value: s, label: s === 15 ? '15 (default)' : String(s) }))}
            />
          </div>
          <div>
            <span className={labelCls}>Message spacing</span>
            <Segmented
              ariaLabel="Message spacing"
              value={a.density}
              onChange={(density) => a.set({ density })}
              options={[
                { value: 'comfy', label: 'Roomy' },
                { value: 'compact', label: 'Compact' },
              ]}
            />
          </div>
        </div>
      </Card>

      <Card title="Time and motion">
        <div className="divide-y divide-line">
          <SettingRow
            title="Clock"
            description="How message times are shown."
            control={
              <div className="w-[170px] shrink-0">
                <Select
                  ariaLabel="Clock"
                  value={a.clock}
                  onChange={(clock) => a.set({ clock })}
                  options={[
                    { value: 'auto', label: 'Like my device' },
                    { value: '24h', label: '24-hour (21:04)' },
                    { value: '12h', label: '12-hour (9:04 PM)' },
                  ]}
                />
              </div>
            }
          />
          <div className="pt-3">
            <SettingRow
              title="Reduce motion"
              description="Turn off animations and smooth scrolling. When off, Camp follows your system setting."
              control={
                <Switch
                  checked={a.motion === 'reduce'}
                  onChange={(on) => a.set({ motion: on ? 'reduce' : 'system' })}
                  label="Reduce motion"
                />
              }
            />
          </div>
        </div>
        <button
          type="button"
          onClick={a.reset}
          className="mt-4 text-[13px] font-semibold text-fg-3 hover:text-fg cursor-pointer"
        >
          Reset to defaults
        </button>
      </Card>
    </Page>
  );
}
