/* MovChat Web Push service worker (Oun 2026-12-21).
   Receives real push notifications (message / friend / call) even when
   the app is closed, on iPhone (Home Screen app, iOS 16.4+) and
   Android (Oppo / Samsung / Chrome). Tap opens the right chat. */
self.addEventListener('install', (e) => { self.skipWaiting(); });
const STATIC_CACHE = 'movchat-static-v1';
const APP_PAGE = '/movchat-app.html';
const APP_VER = '2026-12-24-live-wide-beauty-photo';
self.addEventListener('activate', (e) => { e.waitUntil((async () => {
  /* Bandwidth (Oun 2026-12-22): keep the long-lived static cache
     (background / ringtone / frames) across updates; drop only the
     app-page entry so the force-update reload fetches the new page
     once, then it is cached again. Unknown old caches are removed. */
  try {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== STATIC_CACHE && k !== 'movchat-lang').map(k => caches.delete(k)));
    const c = await caches.open(STATIC_CACHE);
    await c.delete(APP_PAGE);
  } catch (err) {}
  await self.clients.claim();
  /* Force update (Oun 2026-12-21 23:38): phone stuck on old cached page
     (Apple button still jumped to Sign). When this worker updates, reload
     open MovChat pages once with cache-bust so they get the new version. */
  const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const c of list) {
    if (c.url.includes('/movchat-app.html') && !c.url.includes('v=2026-12-24-live-wide-beauty-photo')) {
      try { c.postMessage({type:'movchat-force-update',url:'/movchat-app.html?v=2026-12-24-live-wide-beauty-photo'}); } catch (err) {}
    }
  }
})()); });
/* Long cache (Oun 2026-12-22, Render bandwidth 70% of 5GB, no card):
   the app page, rice background, ringtone and profile frames are
   downloaded ONCE and then served from this cache on every open —
   zero Render bandwidth. They only re-download when a real new
   version ships (activate / version check deletes the app entry).
   movchat-version.txt is ~28 bytes and always fetched fresh so
   updates are still detected within minutes. */
function isStaticAsset(p) {
  return /^\/(movchat-bg-(portrait|landscape)|ringtone-1|movchat-frame-\d+)\.txt$/.test(p)
    || p === '/manifest-movchat-app.json' || p === '/manifest-movchat-admin-new.json';
}
async function cacheFirst(req, key) {
  const c = await caches.open(STATIC_CACHE);
  const hit = await c.match(key);
  if (hit) return hit;
  const res = await fetch(req);
  if (res && res.ok) { try { await c.put(key, res.clone()); } catch (err) {} }
  return res;
}
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  let url;
  try { url = new URL(req.url); } catch (err) { return; }
  if (url.origin !== self.location.origin) return;
  const p = url.pathname;
  if (p === '/movchat-version.txt') return; /* tiny, always fresh */
  if (p === APP_PAGE) {
    if (url.searchParams.get('v') !== APP_VER) {
      e.respondWith((async () => {
        try { const res = await fetch(req, {cache:'no-store'}); if (res && res.ok) { const c = await caches.open(STATIC_CACHE); try { await c.put(APP_PAGE, res.clone()); } catch(err){} } return res; }
        catch(err) { const c = await caches.open(STATIC_CACHE); const hit = await c.match(APP_PAGE); if (hit) return hit; throw err; }
      })());
    } else e.respondWith(cacheFirst(req, APP_PAGE));
    return;
  }
  if (isStaticAsset(p)) { e.respondWith(cacheFirst(req, p)); return; }
  /* Everything else (MovAi pages, API, media) goes to network as before. */
});
/* Pure language (Oun 2026-12-22): page tells us Khmer or English;
   notification buttons/fallback use only that language. */
async function swLang(){try{const c=await caches.open('movchat-lang');const r=await c.match('/__movchat-lang');if(r)return (await r.text())==='en'?'en':'km'}catch(err){}return 'km'}
self.addEventListener('message',(e)=>{const d=e.data||{};if(d.type==='movchat-lang'){e.waitUntil(caches.open('movchat-lang').then(c=>c.put('/__movchat-lang',new Response(d.lang==='en'?'en':'km'))).catch(()=>{}))}});
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { body: e.data ? e.data.text() : '' }; }
  if (d.kind === 'call-end') { /* caller hung up / rejected: clear the ringing banner */
    e.waitUntil((async () => {
      try { (await self.registration.getNotifications({ tag: d.tag || 'movchat-call' })).forEach((n) => n.close()); } catch (err) {}
      try { await self.registration.showNotification(d.title || 'MovChat', { body: d.body || '', tag: d.tag || 'movchat-call', silent: true }); (await self.registration.getNotifications({ tag: d.tag || 'movchat-call' })).forEach((n) => n.close()); } catch (err) {}
    })());
    return;
  }
  const title = d.title || 'MovChat';
  const isCall = d.kind === 'call';
  const isLive = d.kind === 'live';
  const baseUrl = d.url || '/movchat-app.html';
  const sep = baseUrl.includes('?') ? '&' : '?';
  const opts = {
    body: d.body || '',
    icon: ((isCall||isLive) && d.icon) ? d.icon : 'https://res.cloudinary.com/kdcvjh9z/image/upload/c_fill,w_192,h_192,f_png/v1797872256/movai/chat-edits/mxxipy9o-585853.png',
    image: ((isCall||isLive) && d.icon) ? d.icon : undefined,
    badge: 'https://res.cloudinary.com/kdcvjh9z/image/upload/c_fill,w_96,h_96,f_png/v1797872256/movai/chat-edits/mxxipy9o-585853.png',
    tag: d.tag || 'movchat',
    renotify: true,
    silent: false,
    timestamp: Date.now(),
    /* Call: stay on Home/Lock screen until answered/declined (Android),
       vibrate like a ringing phone. iPhone shows it on Lock Screen and
       tapping it opens MovChat straight into answering the call. */
    requireInteraction: isCall || isLive,
    vibrate: isCall ? [500, 200, 500, 200, 500, 200, 800] : isLive ? [300,120,300,120,500] : [160, 80, 160],
    actions: [],
    data: { url: baseUrl, kind: d.kind || 'message',
      answerUrl: baseUrl + sep + 'call=answer',
      declineUrl: baseUrl + sep + 'call=decline' }
  };
  e.waitUntil((async () => {
    const lang = await swLang();
    if (!opts.body) opts.body = lang === 'en' ? 'New notification 🔔' : 'មានដំណឹងថ្មី 🔔';
    if (isLive) opts.actions = lang === 'en'
      ? [{ action: 'join', title: '🔴 Join Live' }]
      : [{ action: 'join', title: '🔴 ចូលមើលឡាយ' }];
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
  /* Browser rotated the subscription: re-subscribe here in the worker
     (works even when the app is closed / phone locked) and swap the
     subscription on the server keyed by the old endpoint. Open pages
     are also told, as a fallback. */
  e.waitUntil((async () => {
    try {
      const oldSub = e.oldSubscription || null;
      let sub = e.newSubscription || null;
      if (!sub && oldSub && oldSub.options && oldSub.options.applicationServerKey) {
        sub = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: oldSub.options.applicationServerKey });
      }
      if (sub && oldSub && oldSub.endpoint) {
        await fetch('https://movai-proxy-wasr.onrender.com/api/movchat/push/resubscribe', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ oldEndpoint: oldSub.endpoint, subscription: sub.toJSON() })
        }).catch(() => {});
      }
    } catch (err) {}
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    list.forEach((c) => c.postMessage({ type: 'movchat-push-resubscribe' }));
  })());
});
