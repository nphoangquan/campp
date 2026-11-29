import axios from 'axios';

const BASE_URL = import.meta.env.VITE_API_URL || '/api';

export type RefreshResult =
  | { status: 'ok'; accessToken: string }
  /** The session is really over (401/403): sign out. */
  | { status: 'expired' }
  /** The server is busy or unreachable (429, 5xx, network): keep the session and try again later. */
  | { status: 'unavailable'; retryAfterMs: number };

let inFlight: Promise<RefreshResult> | null = null;

/**
 * Refresh the access token once, no matter how many callers ask at the same moment
 * (boot, several 401s, React strict-mode double effects). Only a real 401/403 means "signed out".
 */
export function refreshSession(): Promise<RefreshResult> {
  if (inFlight) return inFlight;
  inFlight = axios
    .post(`${BASE_URL}/auth/refresh-token`, {}, { withCredentials: true })
    .then(({ data }): RefreshResult =>
      data?.accessToken ? { status: 'ok', accessToken: data.accessToken } : { status: 'expired' }
    )
    .catch((err): RefreshResult => {
      const code = err?.response?.status as number | undefined;
      if (code === 401 || code === 403) return { status: 'expired' };
      const retryAfter = Number(err?.response?.headers?.['retry-after']);
      return {
        status: 'unavailable',
        retryAfterMs: Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 3000,
      };
    })
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}
