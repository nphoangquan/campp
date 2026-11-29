import { Link, useLocation } from 'react-router-dom';
import { useAuthStore } from '../stores/useAuthStore';

/** Any address the app doesn't know. Sends people back to their servers, or to sign in. */
export default function NotFoundPage() {
  const { pathname } = useLocation();
  const signedIn = useAuthStore((s) => s.isAuthenticated);
  return (
    <main className="min-h-dvh bg-bg flex items-center justify-center px-6">
      <div className="w-full max-w-md text-center">
        <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-3">404</p>
        <h1 className="mt-2 text-fg font-bold text-[24px] tracking-[-0.01em]">This page doesn't exist</h1>
        <p className="mt-2 text-fg-3 text-[15px] break-words">
          Nothing lives at <span className="text-fg-2 font-medium">{pathname}</span>. The link may be old or mistyped.
        </p>
        <div className="mt-6 flex justify-center">
          <Link
            to={signedIn ? '/channels' : '/login'}
            className="btn-primary text-sm h-10 py-0 inline-flex items-center"
          >
            {signedIn ? 'Go to your servers' : 'Sign in'}
          </Link>
        </div>
      </div>
    </main>
  );
}
