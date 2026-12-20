/* Camp service worker: web push only (no offline caching). */

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: 'Camp', body: event.data ? event.data.text() : '' };
  }
  const title = data.title || 'Camp';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      // A Camp tab the person is looking at already shows this; don't pop a second one.
      if (clients.some((c) => c.visibilityState === 'visible' && c.focused)) return undefined;
      return self.registration.showNotification(title, {
        body: data.body || '',
        icon: '/icon-192.png',
        tag: data.tag,
        renotify: !!data.tag,
        data: { url: data.url || '/channels/@me' },
      });
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || '/channels/@me', self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (clients) => {
      const open = clients.find((c) => new URL(c.url).origin === self.location.origin);
      if (open) {
        await open.focus();
        // Full navigation so the app reads the URL (and ?m= jumps to the message)
        return open.navigate(url);
      }
      return self.clients.openWindow(url);
    })
  );
});
