import { lazy, Suspense, useEffect, useState } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import CampToaster from './components/ui/CampToaster';
import { useAuthStore } from './stores/useAuthStore';
import { useTheme } from './hooks/useTheme';

import { authApi } from './services/api/auth.api';
import { refreshSession } from './services/api/session';
import { setDesktopNotificationsEnabled } from './hooks/useNotifications';
import AppLoader from './components/ui/AppLoader';

// each page loads on first visit (sign-in and the app are separate downloads)
const LoginPage = lazy(() => import('./pages/LoginPage'));
const RegisterPage = lazy(() => import('./pages/RegisterPage'));
const ForgotPasswordPage = lazy(() => import('./pages/ForgotPasswordPage'));
const VerifyOtpPage = lazy(() => import('./pages/VerifyOtpPage'));
const ResetPasswordPage = lazy(() => import('./pages/ResetPasswordPage'));
const loadApp = () => import('./pages/AppPage');
const AppPage = lazy(loadApp);
const InvitePage = lazy(() => import('./pages/InvitePage'));
const WelcomePage = lazy(() => import('./pages/WelcomePage'));
const NotFoundPage = lazy(() => import('./pages/NotFoundPage'));
const PlusReturnPage = lazy(() => import('./pages/PlusReturnPage'));
const LegalPage = lazy(() => import('./pages/legal/LegalPage'));

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { isAuthenticated } = useAuthStore();
  const location = useLocation();
  return isAuthenticated ? (
    <>{children}</>
  ) : (
    <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />
  );
}

function GuestRoute({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, nextPath } = useAuthStore();
  // Signing in on a guest page re-renders this route before the page's own
  // navigate lands, so honour the page's intended destination here.
  return isAuthenticated ? <Navigate to={nextPath || '/'} replace /> : <>{children}</>;
}

export default function App() {
  const { setAuth, logout, setLoading, isLoading } = useAuthStore();
  const { resolved: resolvedTheme } = useTheme();
  // Shown under the loader while the server is busy or unreachable, so a long wait isn't silent.
  const [loaderMessage, setLoaderMessage] = useState<string | undefined>();

  // Kiem tra session khi app load: refresh truoc de co token, roi getMe
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Restore the session. A busy or unreachable server is retried with backoff instead of
    // signing the person out; only a real 401/403 ends the session.
    const restore = async (attempt = 0): Promise<void> => {
      const r = await refreshSession();
      if (cancelled) return;
      if (r.status === 'expired') {
        logout();
        setLoading(false);
        return;
      }
      if (r.status === 'unavailable') {
        const wait = Math.min(Math.max(r.retryAfterMs, 1000 * 2 ** attempt), 15000);
        setLoaderMessage(`Camp is busy right now. Trying again in ${Math.ceil(wait / 1000)} s…`);
        timer = setTimeout(() => restore(attempt + 1), wait);
        return;
      }
      setLoaderMessage(undefined);
      useAuthStore.getState().setAccessToken(r.accessToken);
      loadApp().catch(() => {}); // signed in: fetch the app now, not after getMe (the route reports a failure)
      try {
        const { user } = await authApi.getMe();
        if (cancelled) return;
        if (user.desktopNotifications === false) setDesktopNotificationsEnabled(false);
        setAuth(user, useAuthStore.getState().accessToken!);
        setLoading(false);
      } catch (err) {
        const code = (err as { response?: { status?: number } })?.response?.status;
        if (code === 401 || code === 403) {
          logout();
          setLoading(false);
        } else if (!cancelled) {
          const wait = Math.min(1000 * 2 ** attempt, 15000);
          setLoaderMessage(`Can't reach Camp. Trying again in ${Math.ceil(wait / 1000)} s…`);
          timer = setTimeout(() => restore(attempt + 1), wait);
        }
      }
    };
    restore();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [setAuth, logout, setLoading]);

  useEffect(() => {
    document.documentElement.classList.toggle('app-loading', isLoading);
    return () => document.documentElement.classList.remove('app-loading');
  }, [isLoading]);

  if (isLoading) {
    return (
      <>
        <CampToaster theme={resolvedTheme} />
        <AppLoader message={loaderMessage} />
      </>
    );
  }

  return (
    <BrowserRouter>
      <CampToaster theme={resolvedTheme} />
      <Suspense fallback={<AppLoader />}>
        <Routes>
          <Route
            path="/login"
            element={
              <GuestRoute>
                <LoginPage />
              </GuestRoute>
            }
          />
          <Route
            path="/register"
            element={
              <GuestRoute>
                <RegisterPage />
              </GuestRoute>
            }
          />
          <Route
            path="/forgot-password"
            element={
              <GuestRoute>
                <ForgotPasswordPage />
              </GuestRoute>
            }
          />
          <Route
            path="/forgot-password/verify"
            element={
              <GuestRoute>
                <VerifyOtpPage />
              </GuestRoute>
            }
          />
          <Route
            path="/forgot-password/reset"
            element={
              <GuestRoute>
                <ResetPasswordPage />
              </GuestRoute>
            }
          />
          <Route
            path="/channels"
            element={
              <ProtectedRoute>
                <AppPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/channels/@me"
            element={
              <ProtectedRoute>
                <AppPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/channels/@me/:conversationId"
            element={
              <ProtectedRoute>
                <AppPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/channels/:serverId"
            element={
              <ProtectedRoute>
                <AppPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/channels/:serverId/:channelId"
            element={
              <ProtectedRoute>
                <AppPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/welcome"
            element={
              <ProtectedRoute>
                <WelcomePage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/invite/:code"
            element={
              <ProtectedRoute>
                <InvitePage />
              </ProtectedRoute>
            }
          />
          {/* where payOS, VNPAY and PayPal send people back to */}
          <Route
            path="/plus/return/:orderId"
            element={
              <ProtectedRoute>
                <PlusReturnPage />
              </ProtectedRoute>
            }
          />
          {/* public: readable signed in or out */}
          <Route path="/terms" element={<LegalPage kind="terms" />} />
          <Route path="/privacy" element={<LegalPage kind="privacy" />} />
          <Route path="/" element={<Navigate to="/channels" replace />} />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}
