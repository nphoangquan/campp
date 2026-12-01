import apiClient from './api/client';

/**
 * Web push on this device: mentions and DMs arrive even when Camp is closed.
 * State lives in the browser (the push subscription); the server only keeps where to send.
 */
export type PushState = 'unsupported' | 'unavailable' | 'denied' | 'off' | 'on';

export const pushSupported = (): boolean =>
  typeof window !== 'undefined' &&
  'serviceWorker' in navigator &&
  'PushManager' in window &&
  'Notification' in window &&
  window.isSecureContext;

let keyCache: string | null | undefined;
async function serverKey(): Promise<string | null> {
  if (keyCache !== undefined) return keyCache;
  try {
    keyCache = (await apiClient.get('/push/key')).data.publicKey as string;
  } catch {
    keyCache = null; // push not set up on this server
  }
  return keyCache;
}

const registration = () => navigator.serviceWorker.register('/sw.js');

export async function getPushState(): Promise<PushState> {
  if (!pushSupported()) return 'unsupported';
  if (!(await serverKey())) return 'unavailable';
  if (Notification.permission === 'denied') return 'denied';
  const reg = await navigator.serviceWorker.getRegistration('/');
  const sub = await reg?.pushManager.getSubscription();
  return sub && Notification.permission === 'granted' ? 'on' : 'off';
}

function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padded = (base64 + '='.repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** Asks for permission if needed, subscribes this device and tells the server. */
export async function enablePush(): Promise<PushState> {
  const key = await serverKey();
  if (!pushSupported() || !key) return pushSupported() ? 'unavailable' : 'unsupported';
  const perm = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission;
  if (perm !== 'granted') return perm === 'denied' ? 'denied' : 'off';
  const reg = await registration();
  await navigator.serviceWorker.ready;
  const sub = await currentSubscription(reg, key);
  await apiClient.post('/push/subscriptions', sub.toJSON());
  return 'on';
}

/**
 * This device's subscription for the server's current key. One made for an older key (the
 * server's VAPID keys were replaced) would be refused by the push service, so it's renewed.
 */
async function currentSubscription(reg: ServiceWorkerRegistration, key: string): Promise<PushSubscription> {
  const want = urlBase64ToUint8Array(key);
  const existing = await reg.pushManager.getSubscription();
  const had = existing?.options.applicationServerKey;
  if (existing && had && new Uint8Array(had).every((b, i) => b === want[i]) && had.byteLength === want.length)
    return existing;
  await existing?.unsubscribe().catch(() => false);
  return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: want });
}

/**
 * On sign-in, if this device already has push on, tell the server again (it may have lost it,
 * or another account used this browser) and renew it if the server's key changed. Quiet.
 */
export async function resyncPush(): Promise<void> {
  try {
    if (!pushSupported() || Notification.permission !== 'granted') return;
    const reg = await navigator.serviceWorker.getRegistration('/');
    if (!reg || !(await reg.pushManager.getSubscription())) return;
    const key = await serverKey();
    if (!key) return;
    const sub = await currentSubscription(reg, key);
    await apiClient.post('/push/subscriptions', sub.toJSON());
  } catch {
    /* push stays as it was; Settings shows its state */
  }
}

/** Stops push on this device (also used on log out, so the next person here doesn't get them). */
export async function disablePush(): Promise<void> {
  if (!pushSupported()) return;
  const reg = await navigator.serviceWorker.getRegistration('/');
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  await apiClient.delete('/push/subscriptions', { data: { endpoint: sub.endpoint } }).catch(() => {});
  await sub.unsubscribe().catch(() => false);
}
