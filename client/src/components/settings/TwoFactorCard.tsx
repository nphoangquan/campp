import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Card } from './kit';
import { Copy, Shield } from '../ui/icons';
import apiClient from '../../services/api/client';
import { useAuthStore } from '../../stores/useAuthStore';

type Status = { enabled: boolean; backupCodesLeft: number; backupCodesTotal: number };
type Setup = { secret: string; otpauthUrl: string; qr: string };

const errorOf = (err: unknown, fallback: string) =>
  (err as { response?: { data?: { error?: string } } })?.response?.data?.error || fallback;

/** One code field, digits only (or a backup code when allowed). */
function CodeField({
  value,
  onChange,
  allowBackup,
  id,
}: {
  value: string;
  onChange: (v: string) => void;
  allowBackup?: boolean;
  id: string;
}) {
  return (
    <input
      id={id}
      value={value}
      onChange={(e) =>
        onChange(allowBackup ? e.target.value.slice(0, 12) : e.target.value.replace(/\D/g, '').slice(0, 6))
      }
      inputMode={allowBackup ? 'text' : 'numeric'}
      autoComplete="one-time-code"
      placeholder={allowBackup ? '123456 or a backup code' : '123456'}
      className="input w-full sm:w-56 h-10 px-3 text-[15px] tabular-nums tracking-[0.12em]"
    />
  );
}

/** Backup codes, shown once right after they're made. */
function BackupCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(codes.join('\n'));
      toast.success('Backup codes copied');
    } catch {
      toast.error("Couldn't copy. Select them and copy by hand.");
    }
  };
  return (
    <div>
      <p className="text-sm text-fg-2">
        Save these somewhere safe, like a password manager. Each one signs you in once if you lose your phone. You won't
        see them again.
      </p>
      <ol className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1.5 rounded-lg bg-surface-2 px-4 py-3 font-mono text-sm text-fg tabular-nums select-all">
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ol>
      <div className="mt-3 flex gap-2">
        <button type="button" onClick={copy} className="btn-secondary text-sm inline-flex items-center gap-1.5">
          <Copy className="w-4 h-4" /> Copy codes
        </button>
        <button type="button" onClick={onDone} className="btn-primary text-sm">
          I've saved them
        </button>
      </div>
    </div>
  );
}

/** Turn two-factor sign-in on or off, and manage backup codes. */
export default function TwoFactorCard() {
  const [status, setStatus] = useState<Status | null>(null);
  const [setup, setSetup] = useState<Setup | null>(null);
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const [mode, setMode] = useState<'idle' | 'disable' | 'regenerate'>('idle');
  const [busy, setBusy] = useState(false);
  const user = useAuthStore((s) => s.user);
  const setUser = useAuthStore((s) => s.setUser);

  const load = () =>
    apiClient
      .get('/auth/2fa')
      .then(({ data }) => setStatus(data))
      .catch(() => setStatus({ enabled: false, backupCodesLeft: 0, backupCodesTotal: 10 }));
  useEffect(() => {
    load();
  }, []);

  const markEnabled = (enabled: boolean) => user && setUser({ ...user, twoFactorEnabled: enabled });

  const start = async () => {
    setBusy(true);
    try {
      const { data } = await apiClient.post('/auth/2fa/setup');
      setSetup(data);
      setCode('');
    } catch (err) {
      toast.error(errorOf(err, "Couldn't start the setup. Try again."));
    } finally {
      setBusy(false);
    }
  };

  const confirm = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const { data } = await apiClient.post('/auth/2fa/enable', { code });
      setSetup(null);
      setCodes(data.backupCodes);
      markEnabled(true);
      toast.success('Two-factor authentication is on');
      load();
    } catch (err) {
      toast.error(errorOf(err, "That code didn't match."));
    } finally {
      setBusy(false);
    }
  };

  const withCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      if (mode === 'disable') {
        await apiClient.post('/auth/2fa/disable', { code });
        markEnabled(false);
        toast.success('Two-factor authentication is off');
      } else {
        const { data } = await apiClient.post('/auth/2fa/backup-codes', { code });
        setCodes(data.backupCodes);
      }
      setMode('idle');
      setCode('');
      load();
    } catch (err) {
      toast.error(errorOf(err, "That code didn't match."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card
      title="Two-factor authentication"
      description="Signing in also asks for a code from an authenticator app on your phone, so a leaked password alone isn't enough."
    >
      {!status ? (
        <div className="h-12 rounded-lg bg-surface-2 animate-pulse motion-reduce:animate-none" />
      ) : codes ? (
        <BackupCodes codes={codes} onDone={() => setCodes(null)} />
      ) : setup ? (
        <form onSubmit={confirm} className="flex flex-col sm:flex-row gap-5">
          <img
            src={setup.qr}
            alt="QR code to add Camp to your authenticator app"
            width={176}
            height={176}
            className="w-44 h-44 rounded-lg bg-white p-2 shrink-0"
          />
          <div className="min-w-0">
            <ol className="list-decimal pl-5 space-y-1.5 text-sm text-fg-2">
              <li>Open an authenticator app (Google Authenticator, 1Password, Authy…).</li>
              <li>Scan the code, or enter this key by hand:</li>
            </ol>
            <p className="mt-1.5 ml-5 font-mono text-[13px] text-fg break-all select-all">{setup.secret}</p>
            <label htmlFor="tfa-setup-code" className="block mt-4 text-sm font-medium text-fg">
              3. Enter the 6-digit code it shows
            </label>
            <div className="mt-1.5 flex flex-wrap gap-2">
              <CodeField id="tfa-setup-code" value={code} onChange={setCode} />
              <button
                type="submit"
                disabled={busy || code.length !== 6}
                className="btn-primary text-sm disabled:opacity-40"
              >
                Turn on
              </button>
              <button type="button" onClick={() => setSetup(null)} className="btn-secondary text-sm">
                Cancel
              </button>
            </div>
          </div>
        </form>
      ) : status.enabled ? (
        <div>
          <p className="flex items-center gap-2 text-sm text-fg">
            <Shield className="w-4 h-4 text-online" />
            On. {status.backupCodesLeft} of {status.backupCodesTotal} backup codes left.
          </p>
          {mode === 'idle' ? (
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" onClick={() => setMode('regenerate')} className="btn-secondary text-sm">
                New backup codes
              </button>
              <button
                type="button"
                onClick={() => setMode('disable')}
                className="h-9 px-3.5 rounded-lg bg-[var(--mention-tint)] text-mention text-[13px] font-semibold cursor-pointer"
              >
                Turn off
              </button>
            </div>
          ) : (
            <form onSubmit={withCode} className="mt-3">
              <label htmlFor="tfa-confirm-code" className="block text-sm text-fg-2 mb-1.5">
                {mode === 'disable'
                  ? 'Enter a code from your app (or a backup code) to turn it off.'
                  : 'Enter a code from your app. Your old backup codes will stop working.'}
              </label>
              <div className="flex flex-wrap gap-2">
                <CodeField id="tfa-confirm-code" value={code} onChange={setCode} allowBackup />
                <button
                  type="submit"
                  disabled={busy || code.length < 6}
                  className="btn-primary text-sm disabled:opacity-40"
                >
                  {mode === 'disable' ? 'Turn off' : 'Make new codes'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('idle');
                    setCode('');
                  }}
                  className="btn-secondary text-sm"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}
        </div>
      ) : (
        <button type="button" onClick={start} disabled={busy} className="btn-primary text-sm disabled:opacity-60">
          Set up two-factor
        </button>
      )}
    </Card>
  );
}
