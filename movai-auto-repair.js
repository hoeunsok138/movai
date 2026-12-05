/* MovAi Auto-Repair (client) — movai-auto-repair.js
 *
 * Self-healing for the MovAi website. Dependency-free, defensive:
 * every block is wrapped in try/catch and every feature is
 * feature-detected, so this file can NEVER crash the page.
 * Silent unless it is fixing something.
 *
 * 1. Self-update — polls /version.json; reloads once when it changes.
 * 2. Server down/slow — polls GET /api/health; friendly banner +
 *    backoff reconnect; recovers automatically.
 * 3. Frozen page — heartbeat + watchdog; reloads ONCE per session.
 * 4. Failed API call — window.fetch wrapper; safe retries only.
 * 5. Report to Admin — best-effort POST /api/public/client-report.
 *
 * Safety rules (never break these):
 * - No auto-reload loops: version reloads are once-per-version,
 *   freeze reloads are once-per-session (sessionStorage guard).
 * - No retry may double-charge: POSTs that move money or credits
 *   are NEVER retried (see NO_RETRY_POST_PREFIXES below).
 * - Never retry on 4xx. Never retry an aborted request.
 * - Reports carry no passwords, keys or tokens — only type, page,
 *   message, timestamp and the signed-in email (if any).
 */
(function () {
  'use strict';

  /* ---------- tiny safe helpers ---------- */
  function safe(fn) { try { fn(); } catch (e) { /* never crash the page */ } }
  function now() { return Date.now(); }
  function iso() { try { return new Date().toISOString(); } catch (e) { return ''; } }
  function sleep(ms) {
    return new Promise(function (res) { setTimeout(res, ms); });
  }
  function store(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function readStore(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function storeSession(k, v) { try { sessionStorage.setItem(k, v); } catch (e) {} }
  function readSession(k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } }

  /* ---------- config ---------- */
  var VERSION_URL = '/version.json';          // same origin (website host)
  var VERSION_POLL_MS = 5 * 60 * 1000;        // every 5 minutes
  var HEALTH_POLL_MS = 30 * 1000;             // every 30s (visible only)
  var HEALTH_TIMEOUT_MS = 8000;
  var HEALTH_BACKOFF_MS = [2000, 5000, 10000, 30000]; // while down
  var HEARTBEAT_MS = 1000;
  var WATCHDOG_MS = 2000;
  var FREEZE_AFTER_MS = 10000;                // no heartbeat for 10s = frozen
  var REPORT_MIN_MS = 60 * 1000;              // max 1 report per type / minute
  var FALLBACK_API_BASE = 'https://movai-proxy-wasr.onrender.com';

  /* Resolve the server base lazily (pages define API_BASE / API after
   * this file loads, so never read it once at load time). */
  function apiBase() {
    try {
      if (typeof window.API_BASE === 'string' && window.API_BASE) return window.API_BASE.replace(/\/$/, '');
      if (typeof window.API === 'string' && window.API) return window.API.replace(/\/$/, '');
    } catch (e) {}
    return FALLBACK_API_BASE;
  }
  function serverOrigin() {
    try { return new URL(apiBase()).origin; } catch (e) { return FALLBACK_API_BASE; }
  }
  function userEmail() {
    try {
      var raw = localStorage.getItem('movai-user');
      if (!raw) return '';
      var u = JSON.parse(raw);
      return (u && u.email) ? String(u.email) : '';
    } catch (e) { return ''; }
  }

  /* Keep a reference to the ORIGINAL fetch before wrapping it.
   * All internal calls (version, health, report) use this directly
   * so they are never retried or intercepted by the wrapper. */
  var originalFetch = (typeof window.fetch === 'function')
    ? window.fetch.bind(window) : null;

  /* ---------- 5. Report to Admin (best-effort, rate-limited) ---------- */
  var lastReportAt = {};
  function report(type, message) {
    try {
      if (!originalFetch) return;
      var last = lastReportAt[type] || 0;
      if (now() - last < REPORT_MIN_MS) return;   // rate limit
      lastReportAt[type] = now();
      var body = {
        type: String(type || 'client'),
        page: (location && location.pathname) || '',
        message: String(message || '').slice(0, 500),
        timestamp: iso(),
        email: userEmail()
      };
      var opts = {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        keepalive: true
      };
      // Short timeout so a dead server never blocks the page.
      if (typeof AbortController !== 'undefined') {
        var ctrl = new AbortController();
        opts.signal = ctrl.signal;
        setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, 5000);
      }
      originalFetch(apiBase() + '/api/public/client-report', opts)
        .catch(function () { /* server may not have the endpoint yet; silent */ });
    } catch (e) { /* never throw */ }
  }

  /* ---------- small UI: toast + status banner (created lazily) ---------- */
  function el(id, styles, text) {
    var n = document.getElementById(id);
    if (n) return n;
    if (!document.body) return null;
    n = document.createElement('div');
    n.id = id;
    for (var k in styles) { try { n.style[k] = styles[k]; } catch (e) {} }
    if (text) n.textContent = text;
    document.body.appendChild(n);
    return n;
  }
  var TOAST_STYLE = {
    position: 'fixed', left: '50%', bottom: '76px',
    transform: 'translateX(-50%)', zIndex: '99999',
    background: '#0b0f0b', color: '#e8f5d6',
    border: '1px solid #a3e635', borderRadius: '999px',
    padding: '10px 18px', fontSize: '14px', fontFamily: 'inherit',
    boxShadow: '0 6px 24px rgba(0,0,0,0.45)', whiteSpace: 'nowrap',
    maxWidth: '92vw', overflow: 'hidden', textOverflow: 'ellipsis'
  };
  var BANNER_STYLE = {
    position: 'fixed', top: '0', left: '0', right: '0', zIndex: '99999',
    background: '#141a12', color: '#e8f5d6',
    borderBottom: '1px solid #a3e635',
    padding: '9px 12px', fontSize: '13px', fontFamily: 'inherit',
    textAlign: 'center'
  };
  function showToast(text) {
    safe(function () {
      var t = el('movai-ar-toast', TOAST_STYLE, text);
      if (!t) return;
      t.textContent = text;
      t.style.display = 'block';
      setTimeout(function () { try { t.style.display = 'none'; } catch (e) {} }, 4000);
    });
  }
  function showBanner(text) {
    safe(function () {
      var b = el('movai-ar-banner', BANNER_STYLE, text);
      if (b) { b.textContent = text; b.style.display = 'block'; }
    });
  }
  function hideBanner() {
    safe(function () {
      var b = document.getElementById('movai-ar-banner');
      if (b) b.style.display = 'none';
    });
  }

  /* ---------- 1. Self-update ---------- */
  var seenVersion = readStore('movai-ar-version'); // last version we accepted
  var versionReloading = false;
  function checkVersion() {
    if (!originalFetch || versionReloading) return;
    var url = VERSION_URL + '?_=' + now(); // cache-busting
    var p;
    try {
      p = originalFetch(url, { cache: 'no-store' });
    } catch (e) { return; }
    p.then(function (r) {
      if (!r || !r.ok) return null;
      return r.json().catch(function () { return null; });
    }).then(function (d) {
      if (!d || typeof d.version !== 'string' || !d.version) return;
      var v = d.version;
      if (!seenVersion) { seenVersion = v; store('movai-ar-version', v); return; }
      if (v === seenVersion) return;
      // New version. Reload ONCE for this version — record it FIRST
      // (and in sessionStorage) so a reload can never loop, even if
      // the new version.json is somehow still the old string.
      if (readSession('movai-ar-reloaded-for') === v) return;
      versionReloading = true;
      store('movai-ar-version', v);
      storeSession('movai-ar-reloaded-for', v);
      seenVersion = v;
      report('version-update', 'New version detected: ' + v + ' — reloading');
      showToast('New version — updating…');
      setTimeout(function () { try { location.reload(); } catch (e) {} }, 900);
    }).catch(function () { /* version.json missing/unreachable: silent */ });
  }
  safe(function () {
    checkVersion();
    setInterval(function () { safe(checkVersion); }, VERSION_POLL_MS);
    if (typeof document !== 'undefined' && document.addEventListener) {
      document.addEventListener('visibilitychange', function () {
        try { if (!document.hidden) checkVersion(); } catch (e) {}
      });
    }
  });

  /* ---------- 2. Server down/slow — auto-reconnect ---------- */
  var serverDown = false;
  var healthTimer = null;
  var backoffStep = 0;
  function healthCheck() {
    if (!originalFetch) return;
    if (typeof document !== 'undefined' && document.hidden) { scheduleHealth(HEALTH_POLL_MS); return; }
    var opts = { method: 'GET', cache: 'no-store' };
    var ctrl = null, timer = null;
    if (typeof AbortController !== 'undefined') {
      ctrl = new AbortController();
      opts.signal = ctrl.signal;
      timer = setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, HEALTH_TIMEOUT_MS);
    }
    var done = false;
    function finish(ok) {
      if (done) return; done = true;
      if (timer) clearTimeout(timer);
      if (ok) {
        if (serverDown) {
          serverDown = false; backoffStep = 0; hideBanner();
          report('server-recovered', 'Server answered /api/health again');
        }
        scheduleHealth(HEALTH_POLL_MS);
      } else {
        if (!serverDown) {
          serverDown = true; backoffStep = 0;
          showBanner('Server is resting — reconnecting…');
          report('server-down', 'No answer from GET /api/health');
        }
        var wait = HEALTH_BACKOFF_MS[Math.min(backoffStep, HEALTH_BACKOFF_MS.length - 1)];
        backoffStep++;
        scheduleHealth(wait);
      }
    }
    try {
      originalFetch(apiBase() + '/api/health', opts).then(function (r) {
        finish(!!r && r.status < 500);
      }).catch(function () { finish(false); });
    } catch (e) { finish(false); }
  }
  function scheduleHealth(ms) {
    try {
      if (healthTimer) clearTimeout(healthTimer);
      healthTimer = setTimeout(function () { safe(healthCheck); }, ms);
    } catch (e) {}
  }
  safe(function () {
    setTimeout(function () { safe(healthCheck); }, 3000); // first check shortly after load
  });

  /* ---------- 3. Frozen page — heartbeat + watchdog ---------- */
  var lastBeat = now();
  safe(function () {
    setInterval(function () { lastBeat = now(); }, HEARTBEAT_MS);
    setInterval(function () {
      try {
        if (now() - lastBeat <= FREEZE_AFTER_MS) return;
        // Main thread was blocked ~10s. Reload ONCE per session.
        if (readSession('movai-ar-froze-reloaded')) return;
        storeSession('movai-ar-froze-reloaded', '1');
        report('page-frozen', 'No heartbeat for ' + FREEZE_AFTER_MS + 'ms — reloading');
        showToast('The page froze — reloading…');
        setTimeout(function () { try { location.reload(); } catch (e) {} }, 800);
      } catch (e) {}
    }, WATCHDOG_MS);
  });

  /* ---------- 4. Failed API call — fetch wrapper (safe retries) ---------- */
  /*
   * POST endpoints that must NEVER be auto-retried (money / credits /
   * purchases / state-changing writes). Found by scanning the client
   * code of all 9 pages. Prefix match on the URL path.
   */
  var NO_RETRY_POST_PREFIXES = [
    '/api/admin/purchase-request',   // paid package / PIN-delete / device-slot purchase request
    '/api/public/purchase-receipt',  // receipt upload for a purchase
    '/api/public/purchase-event',    // purchase funnel log (no double-logging)
    '/api/public/purchase',          // any other purchase endpoint
    '/api/public/sell/buy',         // marketplace purchase
    '/api/public/sell/',            // marketplace writes
    '/api/public/device/buy-slot',  // $0.99 device-slot purchase
    '/api/public/device/',          // device / PIN actions
    '/api/gen/song',                // song generation — charges Song Credits (incl. /cover, /cover-check, /cover-upload, /status, /timeout)
    '/api/gen/video',               // video generation — charges credits
    '/api/gen/image',               // image generation / edit — charges credits
    '/api/stem/split',              // stem split — charges credits (50)
    '/api/stem/',                   // any other stem endpoint
    '/api/studio/separate',         // stem split (MVSEP / Disband / Doseedo) — charges / counts splits
    '/api/voice/',                  // voice upload / generate / validate (voice clone)
    '/api/download/vidfetch/create',// download creation (counts usage)
    '/api/public/mv-use',           // MV use counter (limited uses)
    '/api/auth/',                   // sign-in / password / PIN auth — never retry
    '/api/public/api-keys/',        // API key regenerate / revoke
    '/api/admin/sync',              // user sync + free-gift claim (claim must happen once)
    '/api/public/post',             // publish a song to the feed
    '/api/public/history',          // save a finished song to history
    '/api/public/song-store',       // store a song URL permanently
    '/api/mv/lyrics',               // save MV lyrics
    '/api/mv/auto-scan',            // MV auto-scan (starts a split + transcribe)
    '/api/chat',                    // AI chat (may charge / duplicate)
    '/api/v1/',                     // API-key song/image/video generation — charges credits
    '/api/public/bg-theme',         // theme write
    '/api/public/client-report'     // our own report endpoint — never retry reports
  ];
  /* POSTs that ARE safe to retry once on network failure only:
   * pure status polls with no side effects. Anything not listed here
   * is NOT retried — the allowlist is the second safety net. */
  var SAFE_RETRY_POST_PREFIXES = [
    '/api/gen/song/status',
    '/api/gen/video/status',
    '/api/gen/image/status',
    '/api/stem/status'
  ];
  function isNoRetryPost(path) {
    for (var i = 0; i < NO_RETRY_POST_PREFIXES.length; i++) {
      if (path.indexOf(NO_RETRY_POST_PREFIXES[i]) === 0) return true;
    }
    return false;
  }
  function isSafeRetryPost(path) {
    for (var i = 0; i < SAFE_RETRY_POST_PREFIXES.length; i++) {
      if (path.indexOf(SAFE_RETRY_POST_PREFIXES[i]) === 0) return true;
    }
    return false;
  }
  function isServerCall(urlStr) {
    try {
      var u = new URL(urlStr, location.href);
      if (u.origin === serverOrigin()) return true;
      // Relative /api/... calls from the website origin (future-proofing).
      if (urlStr.charAt(0) === '/' && u.pathname.indexOf('/api/') === 0) return true;
      return false;
    } catch (e) { return false; }
  }
  function pathOf(urlStr) {
    try { return new URL(urlStr, location.href).pathname; } catch (e) { return ''; }
  }

  safe(function () {
    if (!originalFetch || !window.fetch) return;
    if (window.fetch.__movaiAutoRepairWrapped) return;
    function wrappedFetch(input, init) {
      // Only string-URL calls are retried. Request objects (whose body
      // stream may already be consumed) pass through untouched.
      if (typeof input !== 'string') return originalFetch(input, init);
      if (!isServerCall(input)) return originalFetch(input, init);
      var method = 'GET';
      try {
        if (init && init.method) method = String(init.method).toUpperCase();
      } catch (e) {}
      var path = pathOf(input);
      var isPost = (method === 'POST');
      if (isPost) {
        // Order matters: the safe status-poll allowlist is checked
        // FIRST, because broad denylist prefixes such as '/api/gen/song'
        // also match '/api/gen/song/status'. A status poll is a pure
        // read with no side effects, so it is the only POST we retry.
        if (isSafeRetryPost(path)) {
          // Safe status-poll POST: 1 retry, network failure only.
          return originalFetch(input, init).catch(function (err) {
            if (err && err.name === 'AbortError') throw err;
            return sleep(500).then(function () { return originalFetch(input, init); });
          }).catch(function (err) {
            if (err && err.name === 'AbortError') throw err;
            report('fetch-retry-failed', 'POST ' + path + ' failed after 1 retry');
            throw err;
          });
        }
        // Every other POST is never retried. The denylist documents the
        // money/credit endpoints; anything unlisted is not retried either.
        if (isNoRetryPost(path)) return originalFetch(input, init);
        return originalFetch(input, init);
      }
      if (method !== 'GET') return originalFetch(input, init);
      // GET: up to 2 retries on network failure or 5xx, backoff 500/1500ms.
      var delays = [500, 1500];
      function attempt(n) {
        return originalFetch(input, init).then(function (r) {
          if (r && r.status >= 500 && n < delays.length) {
            return sleep(delays[n]).then(function () { return attempt(n + 1); });
          }
          return r;
        }).catch(function (err) {
          if (err && err.name === 'AbortError') throw err;
          if (n < delays.length) {
            return sleep(delays[n]).then(function () { return attempt(n + 1); });
          }
          report('fetch-retry-failed', 'GET ' + path + ' failed after 2 retries');
          throw err;
        });
      }
      return attempt(0);
    }
    try { wrappedFetch.__movaiAutoRepairWrapped = true; } catch (e) {}
    window.fetch = wrappedFetch;
  });

  /* Public handle (debugging / Admin): window.MovaiAutoRepair.report(...) */
  safe(function () {
    window.MovaiAutoRepair = {
      report: report,
      version: '1.0.0',
      checkVersion: checkVersion,
      healthCheck: healthCheck
    };
  });
})();
