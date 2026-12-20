import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { userApi } from '../../services/api/user.api';
import { ExternalLink } from './icons';
import { Checkbox } from './controls/Checkbox';

/**
 * Asks someone who has not agreed to the current Terms of Service and Privacy Policy (accounts made
 * before they existed, or after an update: TERMS_VERSION in server/src/config/legal.ts) to agree
 * before using Camp. The only other way out is to log out. If the check fails (offline), it stays
 * out of the way and asks next time.
 */
export default function TermsGate({ onLogout }: { onLogout: () => void }) {
  const [version, setVersion] = useState<string | null>(null);
  const [checked, setChecked] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    userApi
      .termsStatus()
      .then((s) => live && !s.accepted && setVersion(s.version))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  // keyboard and screen-reader users land in the dialog, not behind it
  useEffect(() => {
    if (version) box.current?.focus();
  }, [version]);

  if (!version) return null;

  const accept = async () => {
    setSaving(true);
    setError(null);
    try {
      await userApi.acceptTerms(version);
      setVersion(null);
    } catch (err) {
      setError(
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
          "Couldn't save that. Check your connection and try again."
      );
    } finally {
      setSaving(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[60] p-4">
      <div
        ref={box}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="terms-gate-title"
        aria-describedby="terms-gate-body"
        className="bg-surface rounded-xl shadow-[var(--shadow-pop)] w-full max-w-md max-h-full flex flex-col overflow-hidden outline-none animate-[pop-in_160ms_ease-out] motion-reduce:animate-none"
      >
        <div className="p-6 overflow-y-auto">
          <h2 id="terms-gate-title" className="text-fg font-bold text-[18px] tracking-[-0.01em]">
            Our terms and privacy policy
          </h2>
          <p id="terms-gate-body" className="mt-2 text-[14px] leading-relaxed text-fg-3">
            Camp now has a Terms of Service and a Privacy Policy. They explain the rules, what we keep about you and how
            to download or delete it. Please read them and agree to keep using Camp.
          </p>
          <ul className="mt-5 grid gap-2">
            {[
              ['/terms', 'Terms of Service'],
              ['/privacy', 'Privacy Policy'],
            ].map(([href, name]) => (
              <li key={href}>
                <a
                  href={href}
                  target="_blank"
                  rel="noopener"
                  className="group min-h-11 px-4 flex items-center justify-between gap-3 rounded-lg bg-surface-2 text-fg text-[14px] font-medium hover:bg-raised transition-colors"
                >
                  {name}
                  <ExternalLink
                    aria-hidden="true"
                    className="w-4 h-4 shrink-0 text-fg-4 group-hover:text-fg transition-colors"
                  />
                </a>
              </li>
            ))}
          </ul>
          <Checkbox
            className="mt-5"
            checked={checked}
            onChange={setChecked}
            label={
              <span className="text-[14px] leading-snug text-fg-2">
                I'm 16 or older and I agree to the Terms of Service and Privacy Policy.
              </span>
            }
          />
          {error && (
            <p role="alert" className="mt-3 text-[13px] text-mention">
              {error}
            </p>
          )}
        </div>
        <div className="shrink-0 px-6 py-4 bg-surface-2/60 flex flex-wrap items-center justify-end gap-2">
          <button type="button" onClick={onLogout} className="btn-ghost text-sm h-9 py-0">
            Log out
          </button>
          <button
            type="button"
            onClick={accept}
            disabled={!checked || saving}
            className="btn-primary text-sm h-9 py-0 disabled:opacity-50"
          >
            {saving ? 'Saving…' : 'Agree and continue'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
