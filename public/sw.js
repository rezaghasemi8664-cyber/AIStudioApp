/* Roniya PWA service worker.
 * Application/API requests remain network-driven. Push events are handled
 * independently so notifications can be delivered while the app is closed.
 */
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', () => {});

self.addEventListener('push', (event) => {
  if (!event.data) return;
  let payload = {};
  try {
    payload = event.data.json();
  } catch (_) {
    payload = { body: event.data.text() };
  }

  const title = String(payload.title || 'اعلان جدید رونیا');
  const options = {
    body: String(payload.body || ''),
    icon: '/roniya-icon-192.png',
    badge: '/roniya-icon-192.png',
    tag: payload.notificationId ? 'roniya-' + payload.notificationId : undefined,
    renotify: false,
    data: { url: payload.url || '/' },
    dir: 'rtl',
    lang: 'fa',
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = new URL(event.notification.data?.url || '/', self.location.origin).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      if ('focus' in client) {
        await client.focus();
        if ('navigate' in client) await client.navigate(targetUrl);
        return;
      }
    }
    if (self.clients.openWindow) await self.clients.openWindow(targetUrl);
  })());
});
