/* Song Ai service worker: scope /song-ai.html ONLY.
   Network-first so updates arrive immediately; cache is offline
   fallback only. Never controls PANDY/MovAi pages. */
const CACHE='song-ai-v2';
const CORE=['/song-ai.html','/song-ai.webmanifest?v=2','/song-ai-icon.svg'];
self.addEventListener('install',e=>{self.skipWaiting();
 e.waitUntil(caches.open(CACHE).then(c=>c.addAll(CORE)).catch(()=>{}))});
self.addEventListener('activate',e=>{e.waitUntil(
 caches.keys().then(ks=>Promise.all(ks.filter(k=>k.startsWith('song-ai-')&&k!==CACHE).map(k=>caches.delete(k))))
 .then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{
 const u=new URL(e.request.url);
 if(e.request.method!=='GET'||u.origin!==self.location.origin)return;
 if(u.pathname!=='/song-ai.html'&&u.pathname!=='/song-ai.webmanifest'&&u.pathname!=='/song-ai-icon.svg')return;
 e.respondWith(fetch(e.request).then(r=>{
   const cp=r.clone();caches.open(CACHE).then(c=>c.put(e.request,cp)).catch(()=>{});
   return r;
 }).catch(()=>caches.match(e.request,{ignoreSearch:true})))});
