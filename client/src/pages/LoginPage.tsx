import { useState } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { authApi } from '../services/api/auth.api';
import { useAuthStore } from '../stores/useAuthStore';
import RailShell from '../components/firstrun/RailShell';
import {
  CodeInput,
  ErrorLine,
  Field,
  OTP_LENGTH,
  PlateHeading,
  PrimaryButton,
  apiError,
} from '../components/firstrun/parts';
import { InviteStrip, inviteCodeFrom, useInvitePreview } from '../components/firstrun/InviteContext';

export default function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const fromState = (location.state as { from?: string } | null)?.from ?? null;
  const from = fromState || '/channels';
  const invite = useInvitePreview(inviteCodeFrom(fromState));
  const setAuth = useAuthStore((s) => s.setAuth);

  const [form, setForm] = useState({ email: '', password: '' });
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  // Two-factor step: the ticket from the password step, then an app code (or a backup code)
  const [ticket, setTicket] = useState<string | null>(null);
  const [digits, setDigits] = useState<string[]>(Array(OTP_LENGTH).fill(''));
  const [useBackup, setUseBackup] = useState(false);
  const [backupCode, setBackupCode] = useState('');

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setForm((prev) => ({ ...prev, [e.target.name]: e.target.value }));
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setError(null);
    try {
      const res = await authApi.login(form);
      if ('twoFactorRequired' in res) {
        setTicket(res.ticket);
        return;
      }
      setAuth(res.user, res.accessToken, from);
      navigate(from, { replace: true });
    } catch (err) {
      setError(apiError(err, "We couldn't sign you in. Check your connection and try again."));
    } finally {
      setIsLoading(false);
    }
  };

  const handleCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ticket) return;
    const code = useBackup ? backupCode.trim() : digits.join('');
    if (!useBackup && code.length !== OTP_LENGTH) {
      setError('Enter all 6 digits from your authenticator app.');
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      const { accessToken, user } = await authApi.loginTwoFactor(ticket, code);
      setAuth(user, accessToken, from);
      navigate(from, { replace: true });
    } catch (err) {
      const status = (err as { response?: { status?: number } })?.response?.status;
      if (status === 401) {
        // The ticket ran out (5 minutes): back to the password
        setTicket(null);
        setForm((f) => ({ ...f, password: '' }));
      }
      setError(apiError(err, "We couldn't check that code. Try again."));
      setDigits(Array(OTP_LENGTH).fill(''));
    } finally {
      setIsLoading(false);
    }
  };

  const register = (
    <>
      <span className="hidden sm:inline">New to Camp? </span>
      <Link to="/register" state={fromState ? { from: fromState } : undefined} className="fr-link text-fg">
        Create an account
      </Link>
    </>
  );

  return (
    <RailShell
      steps={
        ticket
          ? [
              { label: 'Sign in', state: 'done' },
              { label: 'Your code', state: 'current' },
              { label: 'Your servers', state: 'pending' },
            ]
          : [
              { label: 'Sign in', state: 'current' },
              { label: 'Your servers', state: 'pending' },
            ]
      }
      aside={register}
    >
      {invite && <InviteStrip preview={invite} />}
      {ticket ? (
        <>
          <PlateHeading
            title="One more step"
            lede={
              useBackup
                ? 'Enter one of the backup codes you saved when you turned on two-factor. Each works once.'
                : 'Enter the 6-digit code from your authenticator app.'
            }
          />
          <form onSubmit={handleCode}>
            {useBackup ? (
              <Field
                label="Backup code"
                name="backupCode"
                value={backupCode}
                onChange={(e) => {
                  setBackupCode(e.target.value);
                  setError(null);
                }}
                placeholder="xxxx-xxxx"
                autoComplete="one-time-code"
                autoFocus
                required
              />
            ) : (
              <CodeInput
                digits={digits}
                onChange={(d) => {
                  setDigits(d);
                  setError(null);
                }}
                invalid={!!error}
                disabled={isLoading}
                describedBy={error ? 'two-factor-error' : undefined}
              />
            )}
            {error && <ErrorLine id="two-factor-error">{error}</ErrorLine>}
            <div className="mt-8">
              <PrimaryButton type="submit" disabled={isLoading} busy={isLoading} busyLabel="Checking code">
                Sign in
              </PrimaryButton>
            </div>
          </form>
          <div className="mt-6 flex flex-wrap items-center justify-between gap-x-6 gap-y-3 text-[15px] text-fg-3">
            <button
              type="button"
              className="fr-link text-fg"
              onClick={() => {
                setUseBackup((b) => !b);
                setError(null);
              }}
            >
              {useBackup ? 'Use my authenticator app' : 'Use a backup code'}
            </button>
            <button
              type="button"
              className="fr-link text-fg"
              onClick={() => {
                setTicket(null);
                setError(null);
                setDigits(Array(OTP_LENGTH).fill(''));
              }}
            >
              Back
            </button>
          </div>
        </>
      ) : (
        <>
          <PlateHeading title="Welcome back" lede="Sign in to pick up where your servers left off." />
          <form onSubmit={handleSubmit} className="space-y-5">
            <Field
              label="Email"
              type="email"
              name="email"
              value={form.email}
              onChange={handleChange}
              placeholder="you@example.com"
              required
              autoComplete="email"
            />
            <Field
              label="Password"
              type="password"
              name="password"
              value={form.password}
              onChange={handleChange}
              placeholder="Your password"
              required
              autoComplete="current-password"
              labelAside={
                <Link to="/forgot-password" className="fr-link text-sm text-fg normal-case tracking-normal">
                  Forgot password?
                </Link>
              }
            />
            <div className="pt-2">
              {error && (
                <div className="mb-4">
                  <ErrorLine>{error}</ErrorLine>
                </div>
              )}
              <PrimaryButton type="submit" disabled={isLoading} busy={isLoading} busyLabel="Signing in">
                Sign in
              </PrimaryButton>
            </div>
          </form>
          <p className="mt-6 text-sm text-fg-3">
            <Link to="/terms" className="fr-link text-fg-2">
              Terms of Service
            </Link>
            <span aria-hidden="true" className="mx-2">
              ·
            </span>
            <Link to="/privacy" className="fr-link text-fg-2">
              Privacy Policy
            </Link>
          </p>
        </>
      )}
    </RailShell>
  );
}
