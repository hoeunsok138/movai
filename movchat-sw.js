/* MovChat Web Push service worker (Oun 2026-12-21).
   Receives real push notifications (message / friend / call) even when
   the app is closed, on iPhone (Home Screen app, iOS 16.4+) and
   Android (Oppo / Samsung / Chrome). Tap opens the right chat. */
self.addEventListener('install', (e) => { self.skipWaiting(); });
self.addEventListener('activate', (e) => { e.waitUntil(self.clients.claim()); });
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { body: e.data ? e.data.text() : '' }; }
  const title = d.title || 'MovChat';
  const opts = {
    body: d.body || 'មានដំណឹងថ្មី 🔔',
    icon: 'https://res.cloudinary.com/kdcvjh9z/image/upload/v1797685947/movai/chat-edits/mxufsp68-995742.png',
    badge: 'https://res.cloudinary.com/oiksmuan/image/upload/v1797685936/movai/chat-edits/mxufsggu-364655.png',
    tag: d.tag || 'movchat',
    renotify: true,
    vibrate: [120, 60, 120],
    data: { url: d.url || '/movchat-app.html' }
  };
  e.waitUntil(self.registration.showNotification(title, opts));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || '/movchat-app.html';
  e.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of list) {
      if (c.url.includes('/movchat-app.html')) {
        try { await c.focus(); c.postMessage({ type: 'movchat-push-open', url }); return; } catch (err) {}
      }
    }
    await self.clients.openWindow(url);
  })());
});
self.addEventListener('pushsubscriptionchange', (e) => {
  /* Browser rotated the subscription: tell open pages to re-subscribe. */
  e.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    list.forEach((c) => c.postMessage({ type: 'movchat-push-resubscribe' }));
  })());
});
