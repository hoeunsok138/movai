/* MovChat Web Push service worker (Oun 2026-12-21).
   Receives real push notifications (message / friend / call) even when
   the app is closed, on iPhone (Home Screen app, iOS 16.4+) and
   Android (Oppo / Samsung / Chrome). Tap opens the right chat. */
self.addEventListener('install', (e) => { self.skipWaiting(); });
self.addEventListener('activate', (e) => { e.waitUntil((async () => {
  await self.clients.claim();
  /* Force update (Oun 2026-12-21 23:38): phone stuck on old cached page
     (Apple button still jumped to Sign). When this worker updates, reload
     open MovChat pages once with cache-bust so they get the new version. */
  const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const c of list) {
    if (c.url.includes('/movchat-app.html') && !c.url.includes('v=2026-12-22-refactor-visible')) {
      try { c.postMessage({type:'movchat-force-update',url:'/movchat-app.html?v=2026-12-22-refactor-visible'}); } catch (err) {}
    }
  }
})()); });
/* Pure language (Oun 2026-12-22): page tells us Khmer or English;
   notification buttons/fallback use only that language. */
async function swLang(){try{const c=await caches.open('movchat-lang');const r=await c.match('/__movchat-lang');if(r)return (await r.text())==='en'?'en':'km'}catch(err){}return 'km'}
self.addEventListener('message',(e)=>{const d=e.data||{};if(d.type==='movchat-lang'){e.waitUntil(caches.open('movchat-lang').then(c=>c.put('/__movchat-lang',new Response(d.lang==='en'?'en':'km'))).catch(()=>{}))}});
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { body: e.data ? e.data.text() : '' }; }
  const title = d.title || 'MovChat';
  const isCall = d.kind === 'call';
  const baseUrl = d.url || '/movchat-app.html';
  const sep = baseUrl.includes('?') ? '&' : '?';
  const opts = {
    body: d.body || '',
    icon: (isCall && d.icon) ? d.icon : 'https://res.cloudinary.com/kdcvjh9z/image/upload/c_fill,w_192,h_192,f_png/v1797872256/movai/chat-edits/mxxipy9o-585853.png',
    image: (isCall && d.icon) ? d.icon : undefined,
    badge: 'https://res.cloudinary.com/kdcvjh9z/image/upload/c_fill,w_96,h_96,f_png/v1797872256/movai/chat-edits/mxxipy9o-585853.png',
    tag: d.tag || 'movchat',
    renotify: true,
    silent: false,
    timestamp: Date.now(),
    /* Call: stay on Home/Lock screen until answered/declined (Android),
       vibrate like a ringing phone. iPhone shows it on Lock Screen and
       tapping it opens MovChat straight into answering the call. */
    requireInteraction: isCall,
    vibrate: isCall ? [500, 200, 500, 200, 500, 200, 800] : [160, 80, 160],
    actions: [],
    data: { url: baseUrl, kind: d.kind || 'message',
      answerUrl: baseUrl + sep + 'call=answer',
      declineUrl: baseUrl + sep + 'call=decline' }
  };
  e.waitUntil((async () => {
    const lang = await swLang();
    if (!opts.body) opts.body = lang === 'en' ? 'New notification 🔔' : 'មានដំណឹងថ្មី 🔔';
    if (isCall) opts.actions = lang === 'en'
      ? [{ action: 'answer', title: '📞 Answer' }, { action: 'decline', title: 'Decline' }]
      : [{ action: 'answer', title: '📞 ទទួល' }, { action: 'decline', title: 'បដិសេធ' }];
    await self.registration.showNotification(title, opts);
    /* Call banner on Home/Lock screen lives 1:35, then closes itself. */
    if (isCall) setTimeout(async () => {
      try { (await self.registration.getNotifications({ tag: opts.tag })).forEach((n) => n.close()); } catch (err) {}
    }, 95000);
  })());
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const nd = e.notification.data || {};
  /* Answer button, or tapping the call notification itself (iPhone Lock
     Screen), opens MovChat and answers; Decline opens and rejects. */
  const url = e.action === 'decline' ? (nd.declineUrl || nd.url || '/movchat-app.html')
    : nd.kind === 'call' ? (nd.answerUrl || nd.url || '/movchat-app.html')
    : (nd.url || '/movchat-app.html');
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
