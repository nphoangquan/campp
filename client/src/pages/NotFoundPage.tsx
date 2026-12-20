import { Link, useLocation } from 'react-router-dom';
import StatusPage from '../components/ui/StatusPage';
import { useAuthStore } from '../stores/useAuthStore';

/** Any address the app doesn't know. Sends people back to their servers, or to sign in. */
export default function NotFoundPage() {
  const { pathname } = useLocation();
  const signedIn = useAuthStore((s) => s.isAuthenticated);
  return (
    <StatusPage
      title="This page doesn't exist"
      actions={
        <Link to={signedIn ? '/channels' : '/login'} className="btn-primary text-sm h-10 py-0 inline-flex items-center">
          {signedIn ? 'Go to your servers' : 'Sign in'}
        </Link>
      }
    >
      <p className="mt-3 text-fg-3 text-[15px] leading-relaxed [overflow-wrap:anywhere]">
        Nothing lives at{' '}
        <span className="text-fg font-medium">
          {pathname.length > 80 ? `${pathname.slice(0, 80)}…` : `${pathname}.`}
        </span>
        The link may be old or mistyped.
      </p>
    </StatusPage>
  );
}
