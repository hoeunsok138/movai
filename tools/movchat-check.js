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
ok('websocket primary sync', html.includes('/api/movchat/sync-ws') && html.includes('syncWsOpen()?60000'));
ok('polling fallback kept', html.includes('openId?5000'));
ok('header hide on scroll', html.includes('hdr-hide') && html.includes('appname'));
ok('popup window close X', html.includes('winX') && html.includes('addX'));
ok('qr one frame + flags all countries', html.includes('qrframe') && html.includes('flagEmoji'));
ok('profiling metrics', html.includes('movchetProfile'));
ok('pure language selector', html.includes('🇰🇭 ខ្មែរ') && html.includes('English'));
console.log(fail ? fail + ' check(s) FAILED' : 'ALL CHECKS PASS');
process.exit(fail ? 1 : 0);
