/* PANDY service worker v6 web287 friend request/confirm phone notification: real Web Push from PANDY server.
   Follow/purchase/etc. show on lock screen / outside app even when
   PANDY is closed (iPhone: Home Screen icon + Allow, iOS 16.4+).
   If PANDY is open, the same event also pops inside the app. */
self.addEventListener('install', (e) => { self.skipWaiting(); });
self.addEventListener('activate', (e) => { e.waitUntil((async () => { await self.clients.claim(); const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true }); for (const w of wins) { try { w.postMessage({ type: 'pandy-sw-updated', web: 287 }); } catch (err) {} } })()); });
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { body: e.data ? e.data.text() : '' }; }
  const title = d.title || 'PANDY';
  const body = d.body || 'មានដំណឹងថ្មីក្នុង PANDY';
  e.waitUntil((async () => {
    await self.registration.showNotification(title, {
      body,
      icon: 'pandy-icon.svg',
      badge: 'pandy-icon.svg',
      tag: d.tag || ('pandy-' + Date.now()),
      renotify: true,
      requireInteraction: false,
      timestamp: Date.now(),
      vibrate: [80, 40, 80],
      data: { url: d.url || 'pandy.html', kind: d.kind || '', notification_id: d.notification_id || '' }
    });
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) {
      try { w.postMessage({ type: 'pandy-push', title, body, kind: d.kind || '', notification_id: d.notification_id || '', url: d.url || 'pandy.html' }); } catch (err) {}
    }
    if (navigator.setAppBadge) { try { await navigator.setAppBadge(1); } catch (err) {} }
  })());
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  if (navigator.clearAppBadge) { navigator.clearAppBadge().catch(() => {}); }
  const url = (e.notification.data && e.notification.data.url) || 'pandy.html';
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) {
      if (w.url.includes('pandy.html')) {
        await w.focus();
        try { w.postMessage({ type: 'pandy-push', body: e.notification.body || '', kind: (e.notification.data && e.notification.data.kind) || '', notification_id: (e.notification.data && e.notification.data.notification_id) || '' }); } catch (err) {}
        return;
      }
    }
    await self.clients.openWindow(url);
  })());
});
self.addEventListener('pushsubscriptionchange', (e) => {
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) { try { w.postMessage({ type: 'pandy-push-resubscribe' }); } catch (err) {} }
  })());
});
