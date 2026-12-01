import { useEffect, useState } from 'react';
import { Card, Page } from './kit';
import { ACTIONS, comboKeys, comboOf, conflicts, reserved, useKeybinds, type HotkeyAction } from '../../utils/keybinds';

function Keys({ combo }: { combo: string }) {
  if (!combo) return <span className="text-xs text-fg-4">Not set</span>;
  return (
    <span className="flex items-center gap-1">
      {comboKeys(combo).map((k, i) => (
        <kbd
          key={i}
          className="min-w-6 h-6 px-1.5 inline-flex items-center justify-center rounded-md bg-surface-2 text-fg text-xs font-semibold font-sans shadow-[inset_0_-1px_0_var(--line-strong)]"
        >
          {k}
        </kbd>
      ))}
    </span>
  );
}

/**
 * Keybinds: every Camp shortcut with its keys. Click one, press the new keys (Esc cancels,
 * Backspace clears). Keys meant for typing or taken by the browser are refused; two actions on
 * the same keys are flagged.
 */
export default function KeybindsPage() {
  const { map, setCombo, reset } = useKeybinds();
  const [recording, setRecording] = useState<HotkeyAction | null>(null);
  const [error, setError] = useState<{ action: HotkeyAction; text: string } | null>(null);
  const clash = conflicts(map);

  useEffect(() => {
    if (!recording) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape' && !e.shiftKey) return setRecording(null);
      if (e.key === 'Backspace' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        setCombo(recording, '');
        return setRecording(null);
      }
      const combo = comboOf(e);
      if (!combo) return; // only a modifier so far
      const why = reserved(combo);
      if (why) return setError({ action: recording, text: why });
      setError(null);
      setCombo(recording, combo);
      setRecording(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [recording, setCombo]);

  const groups = [...new Set(ACTIONS.map((a) => a.group))];
  return (
    <Page title="Keybinds" description="Change any shortcut to keys that suit you. Saved on this device.">
      {groups.map((g) => (
        <Card key={g} title={g}>
          <ul className="divide-y divide-line -my-1">
            {ACTIONS.filter((a) => a.group === g).map((a) => {
              const rec = recording === a.id;
              const changed = map[a.id] !== a.fallback;
              return (
                <li key={a.id} className="py-2.5 flex flex-wrap items-center gap-3">
                  <span className="flex-1 min-w-[180px]">
                    <span className="block text-sm text-fg">{a.label}</span>
                    {clash.has(a.id) && (
                      <span className="block text-xs text-mention mt-0.5">Same keys as another shortcut</span>
                    )}
                    {error?.action === a.id && <span className="block text-xs text-mention mt-0.5">{error.text}</span>}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      setRecording(rec ? null : a.id);
                    }}
                    aria-label={`Change keys for ${a.label}`}
                    aria-pressed={rec}
                    className={`min-w-[150px] h-9 px-2.5 rounded-lg flex items-center justify-center cursor-pointer transition-colors ${
                      rec ? 'bg-fg text-bg' : 'bg-surface-2 hover:bg-raised'
                    }`}
                  >
                    {rec ? <span className="text-[13px] font-semibold">Press keys…</span> : <Keys combo={map[a.id]} />}
                  </button>
                  <button
                    type="button"
                    disabled={!changed}
                    onClick={() => reset(a.id)}
                    className="text-[13px] font-semibold text-fg-3 hover:text-fg disabled:opacity-0 cursor-pointer w-12"
                  >
                    Reset
                  </button>
                </li>
              );
            })}
          </ul>
        </Card>
      ))}
      <p className="text-xs text-fg-3">
        While changing a shortcut: Esc cancels, Backspace turns it off. Push-to-talk has its own key in Voice &amp;
        Video.
      </p>
      <button
        type="button"
        onClick={() => reset()}
        className="text-[13px] font-semibold text-fg-3 hover:text-fg cursor-pointer"
      >
        Reset all to defaults
      </button>
    </Page>
  );
}
