/* PANDY service worker: phone system notifications */
self.addEventListener('install', (e) => { self.skipWaiting(); });
self.addEventListener('activate', (e) => { e.waitUntil(self.clients.claim()); });
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'PANDY', {
    body: d.body || '',
    icon: 'pandy-icon.svg',
    badge: 'pandy-icon.svg',
    tag: d.tag || 'pandy',
    vibrate: [60, 40, 60],
    data: { url: d.url || 'pandy.html' }
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || 'pandy.html';
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) { if (w.url.includes('pandy.html')) { await w.focus(); return; } }
    await self.clients.openWindow(url);
  })());
});
