import axios from 'axios';
import { toast } from 'sonner';
import { useAuthStore } from '../../stores/useAuthStore';
import { refreshSession } from './session';

const BASE_URL = import.meta.env.VITE_API_URL || '/api';

const apiClient = axios.create({
  baseURL: BASE_URL,
  withCredentials: true,
});

apiClient.interceptors.request.use((config) => {
  const token = useAuthStore.getState().accessToken;
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

apiClient.interceptors.response.use(
  (response) => response,
  async (error) => {
    // Too many requests: one calm note (deduped by id) instead of a pile of failures.
    if (error.response?.status === 429) {
      toast("You're going a little fast. Camp will catch up in a few seconds.", { id: 'rate-limited' });
      return Promise.reject(error);
    }
    const original = error.config;
    // A server is being replaced or the network blinked: reading again is safe, and a moment later
    // another server answers. Without this, what was missed while away stays missing.
    const gone = error.response ? [502, 503, 504].includes(error.response.status) : error.code === 'ERR_NETWORK';
    if (gone && original?.method === 'get' && !original._again) {
      original._again = true;
      await new Promise((ok) => window.setTimeout(ok, 2000));
      return apiClient(original);
    }
    if (error.response?.status === 401 && original && !original._retry) {
      original._retry = true;
      // One shared refresh for every request that hit 401 at the same time.
      const r = await refreshSession();
      if (r.status === 'ok') {
        useAuthStore.getState().setAccessToken(r.accessToken);
        original.headers.Authorization = `Bearer ${r.accessToken}`;
        return apiClient(original);
      }
      // Only a session the server rejects signs you out; a busy server just fails this request.
      if (r.status === 'expired') useAuthStore.getState().logout();
    }
    return Promise.reject(error);
  }
);

export default apiClient;
