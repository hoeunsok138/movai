/* MovChet CI checks (Oun 2026-12-22 full refactor): syntax, 16 themes,
   WebSocket-primary sync, header hide, window close X, flags, profiling. */
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'movchat-app.html'), 'utf8');
let fail = 0;
const ok = (name, cond) => { console.log((cond ? 'PASS' : 'FAIL') + ' ' + name); if (!cond) fail++; };
const scripts = [...html.matchAll(/<script(?![^>]*src)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
scripts.forEach((s, i) => { try { new Function(s); ok('inline script ' + i + ' syntax', true); } catch (e) { ok('inline script ' + i + ' syntax: ' + e.message, false); } });
const bgs = html.match(/const CHAT_BGS=\[([\s\S]*?)\];/);
ok('16 chat background themes', !!bgs && (bgs[1].match(/\{n:'/g) || []).length === 16);
ok('websocket primary sync', html.includes('/api/movchat/sync-ws') && html.includes('syncWsOpen()?180000'));
ok('polling fallback kept + focus mode slows chat/call polling', html.includes('openId?30000') && html.includes('focus-mode-20261223') && html.includes("__focusMode==='voice'"));
ok('settings rows single click handler panels open + wifi sim toggle', !html.includes("closest('[data-setgo]')") && html.includes("querySelectorAll('[data-setgo]')") && html.includes('wifiSimCard') && html.includes('netBoostOn') && html.includes('navigator.connection') && (html.match(/id="smoothCard"/g)||[]).length===1);
ok('cool heat: no perpetual rAF, throttled update fetch', html.includes('measureFps') && !html.includes('setInterval(checkForceUpdate') && html.includes('❄ COOL'));
ok('header hide on scroll', html.includes('hdr-hide') && html.includes('appname'));
ok('popup window close X', html.includes('winX') && html.includes('addX'));
ok('qr one frame + flags all countries', html.includes('qrframe') && html.includes('flagEmoji'));
ok('profiling metrics', html.includes('movchetProfile'));
ok('pure language selector', html.includes('🇰🇭 ខ្មែរ') && html.includes('English'));

/* Expanded lint/CI (remaining refactor): worker, RAM, profiling, video,
   duplicate-function lint, size budget, no leftover debug. */
ok('web worker search + fallback', html.includes('movchetWorkerSearch') && html.includes('main-thread-fallback') && html.includes('new Worker'));
ok('worker image calc', html.includes('movchetWorkerImageAvg'));
ok('ram leak monitoring <300MB', html.includes('_ramMonitor') && html.includes('leakSuspect') && html.includes('budgetMB:300'));
ok('device profiling cpu/gpu/fps/longtask', html.includes('cpuCores') && html.includes('WEBGL_debug_renderer_info') && html.includes('longTasks') && html.includes('fps'));
ok('video graphics profiles', ['low','medium','high','ultra','midge'].every(k=>html.toLowerCase().includes(k)) && html.includes('VideoGraphics'));
const fnNames=[...html.matchAll(/function\s+([A-Za-z_$][\w$]*)\s*\(/g)].map(m=>m[1]);
const dupFn=fnNames.filter((n,i)=>fnNames.indexOf(n)!==i);
ok('lint no duplicate function names ('+[...new Set(dupFn)].join(',')+')', dupFn.length===0);
ok('lint no debugger/console.log', !html.includes('debugger;') && !/console\.log\(/.test(html));
const bytes=Buffer.byteLength(html);
ok('size budget <530KB ('+Math.round(bytes/1024)+'KB)', bytes<530*1024);
const zlib=require('zlib');const gz=zlib.gzipSync(html).length;
ok('gzip budget <150KB ('+Math.round(gz/1024)+'KB)', gz<150*1024);

ok('nav chats/people/notifications/menu', ['data-tab="chats"','data-tab="people"','data-tab="notifications"','data-tab="menu"'].every(x=>html.includes(x)));
ok('menu keeps calls/movie/settings', html.includes("data-menugo") && html.includes('menuMovie') && html.includes("mi('calls'") && html.includes("mi('settings'"));
ok('virtualized chat list recycling', html.includes('__vRows') && html.includes('id="vlist"') && html.includes('WIN=26'));
ok('bell color changes with notifications', html.includes("bellN?'#e11d48'") && html.includes('navBell'));
ok('messenger-clean active row + filter pills + calls list', html.includes('activerow') && html.includes('data-cfilter') && html.includes('function callsHTML'));
ok('tips removed verify/profile', !html.includes('១ ចុចទិញ') && !html.includes('ស៊ុម 1-3 Free 7 ថ្ងៃ ផុតកំណត់'));
ok('flower logo/name kept', html.includes('MovChet') && html.includes('mxxiz1b4-488648'));
ok('10 app themes exact names/colors instant vars', ['Classic Light','Soft Blue','Lavender Pastel','Midnight Dark','Fresh Mint','Warm Sunset','Ocean Cyan','Holographic Light','Cosmic Indigo','Champagne Gold','#F8F9FA','#12141C','#0F0C1B','#FAF6EE','--app-bg','themegrid10'].every(x=>html.includes(x)));
ok('safe-area floor + contrast bars + no empty bubble', html.includes('--sat:max(env(safe-area-inset-top,0px),20px)') && html.includes('html.standalone') && html.includes('.bub:empty') && html.includes('background:var(--app-surface)!important;color:var(--app-ink)'));
ok('verify checkout hidden until payment + half-height row + profile banner theme vars', html.includes('verifyCheckoutOpen=false') && html.includes('verify-entry') && html.includes('height:min(50dvh,360px)') && html.includes('class="vlogo"') && html.includes('class="vcenter"') && html.includes('profile-banner{background:var(--app-card)!important;color:var(--app-ink)!important') && html.includes('/api/movchat/badge/request'));
ok('responsive bg clear no veil app+thread solid rows/bubbles', html.includes('@media(orientation:portrait)') && html.includes('@media(orientation:landscape)') && html.includes('center/cover no-repeat') && html.includes('movchat-bg-') && !html.includes('--resp-veil') && html.includes('#thread{background:var(--resp-bg) center/cover no-repeat') && html.includes("n:'MovChat Rice'") && html.includes('loadRespBg'));
ok('milky frosted glass blur14 all containers chat bar ambient no veil', html.includes('--milk:rgba(255,255,255,.72)') && html.includes('--milk:rgba(20,18,26,.70)') && html.includes('backdrop-filter:blur(14px) saturate(1.5)!important') && html.includes('--milk-ambient') && html.includes('.search,nav,.composer') && html.includes('.row,.setrow,.pcard,.profilebox,.sheetcard,.ctxcard,.auth-card') && !html.includes('--resp-veil'));
ok('speakerphone toggle setSinkId enumerate saved iOS honest fallback', html.includes('id="callSpeaker"') && html.includes('setSinkId') && html.includes('enumerateDevices') && html.includes("movchat-speaker") && html.includes('devicechange') && html.includes('បំពងសម្លេងបើកហើយ') && html.includes('Speaker on') && html.includes('មិនអនុញ្ញាតឲ្យ App ប្ដូរបំពងសម្លេង'));
ok('video call module one PC capture render codec VP8/H264 bandwidth', html.includes('const VideoCallModule=') && html.includes('VideoCallModule.capture') && html.includes('VideoCallModule.attach(call.pc,stream)') && html.includes('renderSelf') && html.includes('renderRemote') && html.includes("'video/h264','video/vp8'") && html.includes('setCodecPreferences') && html.includes('getUserMedia'));
ok('global frosted glass 100% no solid surfaces bars/header/composer', html.includes('MANDATORY GLOBAL FROSTED GLASS 100%') && html.includes('header .logo,header .appname,header .hbtn,.search,nav,.composer,.thead .back') && html.includes("r.setProperty('--app-surface',_dark?'rgba(20,18,26,.70)':'rgba(255,255,255,.72)')") && (html.match(/background:#fff/g)||[]).length===1 && html.includes('.qrbox,.ckqr{background:#fff!important}'));
ok('desktop composer not covered by nav (nav side-pane only, mobile hides)', html.includes('body.thread-open nav{display:none!important}') && html.includes('body.thread-open nav{display:flex!important;left:12px;right:auto;width:376px'));
ok('live location sheet hidden default X dismisses', html.includes('#liveMap[hidden]{display:none!important}') && html.includes('id="liveMap" hidden') && html.includes("$('liveMap').style.display='none'") && html.includes("$('liveMap').style.display='flex'") && html.includes("$('liveMapX').onclick=closeLiveMap"));
ok('smart frosted pill input plus menu mic/send dynamic emoji voice kept', html.includes('id="attachBtn"') && (html.match(/id="plusBtn"/g)||[]).length===1 && (html.match(/id="attachBtn"/g)||[]).length===1 && html.includes('id="plusMenu"') && html.includes('for="imgIn"') && html.includes('id="pmCam"') && html.includes('id="pmLoc"') && html.includes('for="fileIn"') && html.includes('id="locBtn"') && html.includes('live-location') && html.includes('watchPosition') && html.includes('id="imgIn" accept="image/*" multiple') && html.includes('id="camIn" accept="image/*" capture="environment"') && html.includes('id="fileIn" multiple hidden') && html.includes('function syncComposer()') && html.includes(".composer:not(.has-text) #send") && html.includes(".composer.has-text:not(.recording) #micBtn") && html.includes("$('cin').addEventListener('input'") && html.includes('id="emoBtn"') && html.includes('id="micBtn"') && html.includes('new MediaRecorder'));
ok('bandwidth: tiny version check + SW long cache app/bg/ringtone/frames', html.includes("fetch('/movchat-version.txt?upd='") && !html.includes("fetch(location.pathname+'?upd='") && html.includes("caches.open('movchat-static-v1')") && html.includes("k!=='movchat-static-v1'") && !html.includes('r.update()') && fs.existsSync(path.join(root,'movchat-version.txt')) && fs.readFileSync(path.join(root,'movchat-version.txt'),'utf8').trim()===(html.match(/APP_VER='([^']+)'/)||[])[1] && (()=>{const sw=fs.readFileSync(path.join(root,'movchat-sw.js'),'utf8');return sw.includes("STATIC_CACHE = 'movchat-static-v1'")&&sw.includes('cacheFirst')&&sw.includes('ringtone-1')&&sw.includes('movchat-bg-')&&sw.includes('movchat-frame-')&&sw.includes("p === '/movchat-version.txt'")&&sw.includes('c.delete(APP_PAGE)')})());
ok('code timer 0 no auto resend red expired manual Resend only', html.includes('id="vfResendBtn"') && html.includes('ផ្ញើកូដម្ដងទៀត') && html.includes('function vfExpiredUI()') && html.includes("vfState='CodeExpired'") && html.includes("r.status==='CodeExpired'") && html.includes('/api/movchat/verify/resend') && html.includes('.vf-count.expired,.vf-status.expired{color:#dc2626') && html.includes("['កូដផុតកំណត់ហើយ','Code expired']") && html.includes("['ផ្ញើកូដម្ដងទៀត','Resend code']"));
ok('compact header 52px flex logo 32 left name center icons right safe-area', html.includes('id="compact-header"') && html.includes('header{height:52px;top:calc(var(--sat) + 4px)') && html.includes('header .logo{flex:0 0 32px;width:32px;height:32px}') && html.includes("logoSVG(32)") && html.includes('header .appname{position:absolute;left:50%;transform:translateX(-50%)') && html.includes('header .hbtn{flex:0 0 40px;width:40px;height:40px}'));
ok('ui spec 2026-12-23 frosted bubbles naked voice play vivid verify purple nav compact calls header search', html.includes('id="ui-spec-20261223"') && html.includes('.mrow.me .bub{background:linear-gradient(135deg,rgba(6,182,212,.58)') && html.includes('.vbtn,.mrow .vbtn,.mrow.me .vbtn{flex:0 0 34px') && html.includes('background:none!important;border:0!important;box-shadow:none!important') && html.includes('width="30" height="30"') && html.includes('#4c1d95') && html.includes('.vf-status{color:#1d4ed8!important') && html.includes('nav{background:linear-gradient(135deg,rgba(76,29,149,.90)') && html.includes("body[data-tab='calls'] .row{padding:7px 10px!important") && html.includes('header{height:48px') && html.includes('header .appname{position:static') && html.includes("body.searching header .hbtn") && html.includes("classList.toggle('searching'"));
ok('ui spec 9-10 emoji no focus steal fits screen splash sequence', html.includes("b.addEventListener('pointerdown',e=>e.preventDefault())") && !html.includes("syncComposer();$('cin').focus()") && html.includes('#emojis{box-sizing:border-box;max-width:calc(100vw') && html.includes('overflow-x:hidden;overflow-y:auto') && html.includes('@keyframes mcFlowerSeq') && html.includes('@keyframes mcNameSeq') && html.includes('animation:mcNameSeq .9s cubic-bezier(.2,1.35,.3,1) 1.95s') && html.includes('setTimeout(end,3600)') && html.includes("[?&]call=(answer|decline)"));
ok('compact chat list + deep purple option bar beats smooth-on override', html.includes('id="compact-list-nav-20261223"') && html.includes('.row{padding:7px 10px!important;margin-bottom:6px!important') && html.includes('avatarHTML(r,44,r.group)') && html.includes('const RH=64,WIN=26') && html.includes('html[data-smooth-on="1"] nav,html[data-smooth-weak="1"] nav,body nav{background:linear-gradient(135deg,rgba(59,7,100,.97)') && html.includes('body nav button.on{background:rgba(255,255,255,.30)!important;color:#fff!important'));
ok('profile location auto prompt follow privacy', html.includes('startProfileLoc') && html.includes('/api/movchat/profile-location') && !html.includes('movchat-loc-asked')||html.includes('removeItem'));
ok('live map connect before route purple gradient', html.includes('mapConnectBtn') && html.includes('mapConnected') && html.includes("color:'#a21caf'") && html.includes('bars-hidden') && !html.includes('cityCoords'));
ok('live map satellite labels OSRM road route distance ETA', html.includes('World_Imagery/MapServer/tile/{z}/{y}/{x}') && html.includes('World_Boundaries_and_Places') && html.includes('World_Transportation') && html.includes('router.project-osrm.org/route/v1/driving/') && html.includes('mapRouteInfo') && html.includes('etaTxt'));
ok('location tap direct native prompt no request card map opens immediately', !html.includes('id="locPerm"') && !html.includes('showLocPerm') && html.includes("requestLoc('share')") && html.includes("requestLoc('map')") && html.includes('navigator.geolocation.getCurrentPosition'));
ok('plus location opens full map immediately default PP satellite menu fixed', html.includes('function openOwnMap()') && html.includes("$('pmLoc').onclick=()=>{closePlusMenu();openOwnMap()}") && html.includes('PP_DEFAULT={lat:11.5564,lng:104.9282}') && html.includes('#plusMenu{position:fixed') && html.includes('paintOwnMap'));
console.log(fail ? fail + ' check(s) FAILED' : 'ALL CHECKS PASS');
process.exit(fail ? 1 : 0);

ok('coffee compact verify height prices right', html.includes('Coffee compact same size/height as Verify') && html.includes('data-coffee-amount="0.50"') && html.includes('data-coffee-amount="1.25"'));
ok('settings style1 milky frosted coffee verify together', html.includes('settings-style1-20261223') && html.includes('vipCardHTML()+verifyCardHTML()'));

ok('fast image compress 1600 jpeg0.8 optimistic parallel', html.includes('1600/Math.max(bmp.width,bmp.height)') && html.includes("'image/jpeg',0.8") && html.includes('_dataPromise') && html.includes('Promise.all(files.map'));
ok('live map exact design top bottom frosted connect pin restored', html.includes('id="lmTop"') && html.includes('id="lmBottom"') && html.includes('id="lmConnect"') && html.includes('mc-route-pill') && html.includes('2026-12-23-map-fallback'));
ok('map buttons 40px send ip fallback connect fallback line', html.includes('.lm-btnrow button{flex:1') && html.includes('height:40px;padding:0 6px') && html.includes('async function ipLoc()') && html.includes('locFallback(action)') && html.includes('cityCoords') && html.includes('peerShown'));
