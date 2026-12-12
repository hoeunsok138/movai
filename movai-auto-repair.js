/* MovAi Auto-Repair (client) — movai-auto-repair.js
 *
 * Self-healing for the MovAi website. Dependency-free, defensive:
 * every block is wrapped in try/catch and every feature is
 * feature-detected, so this file can NEVER crash the page.
 * Silent unless it is fixing something — and when it fixes something
 * it SHOWS it through the robot (see below): a little mascot with a
 * wrench that pops up and SPEAKS — typewriter, one short phrase at a
 * time, in the site's language (Khmer when movai-lang=kh, English
 * otherwise): polite, sorry for the trouble, thankful for waiting,
 * like the owner himself standing there. Tap the robot for its status
 * ("Auto-Repair · ON · last check HH:MM · last fix: …"). A one-line
 * status also lives in the drawer (#autoRepairStatus).
 *
 * 1. Self-update — polls /version.json; reloads once when it changes.
 * 2. Server down/slow — polls GET /api/health; friendly banner +
 *    backoff reconnect; recovers automatically.
 * 3. Frozen page — heartbeat + watchdog; reloads ONCE per session.
 * 4. Failed API call — window.fetch wrapper; safe retries only.
 * 5. Report to Admin — best-effort POST /api/public/client-report.
 * 6. Song recovery — pages call POST /api/public/song-recovery-check
 *    when a generation finishes with a song missing; a recovered song
 *    is announced with the toast above (see movai-new-songs.html and
 *    Movai.MusicGenerate/kh/index.html).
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

  /* ---------- THE ROBOT — the visible face of Auto-Repair ----------
   * A little robot mascot holding a wrench, drawn as inline SVG only
   * (no raster, no emoji). It floats bottom-LEFT above the tab bar:
   * bottom-right is already taken by the AI Chat button on every page
   * (right:16px, bottom:tab-bar+12px), so the robot lives on the free
   * left side instead — same spot on all 9 pages, never covering the
   * tab bar, the Create button, or the chat button.
   * Idle: ~56px, bobbing gently, eyes looking left and right.
   * Working (a fix is running): pops up bigger, wrench spins, speech
   * bubble says what it is doing. Done: happy face (^^ eyes, big
   * smile) + bubble with the result, then settles back to idle.
   * Tap the robot: status bubble (last check / last fix).
   * pointer-events:none on the wrapper — only the robot button itself
   * takes taps, so page content underneath is never blocked. z-index
   * 55: above the tab bar (45) and player (40), below the drawer (56)
   * and sheets (70+). Injected from here so no per-page markup edits
   * are needed; every block is defensive. */
  var ROBOT_CSS = [
    '#movai-ar-robot{position:fixed;left:14px;bottom:calc(var(--d4-tabh,74px) + 12px);z-index:55;pointer-events:none;font-family:inherit}',
    '#movai-ar-robot .ar-btn{pointer-events:auto;display:block;width:56px;height:56px;padding:0;border:0;background:transparent;cursor:pointer;-webkit-tap-highlight-color:transparent;animation:ar-bob 3s ease-in-out infinite}',
    '#movai-ar-robot .ar-btn:focus-visible{outline:2px solid #22d3ee;outline-offset:2px;border-radius:50%}',
    '#movai-ar-robot .ar-btn svg{display:block;width:56px;height:56px;filter:drop-shadow(0 4px 10px rgba(0,0,0,.45))}',
    '#movai-ar-robot .ar-bot{display:block;transition:transform .3s ease}',
    '#movai-ar-robot.working .ar-bot{animation:ar-work-bounce .6s ease-in-out infinite}',
    '#movai-ar-robot.done .ar-bot{transform:scale(1.18)}',
    '#movai-ar-robot .ar-eyes{animation:ar-eyes 5s ease-in-out infinite}',
    '#movai-ar-robot.done .ar-eyes{display:none}',
    '#movai-ar-robot .ar-eyes-happy{display:none}',
    '#movai-ar-robot.done .ar-eyes-happy{display:block}',
    '#movai-ar-robot .ar-smile-big{display:none}',
    '#movai-ar-robot.done .ar-smile-big{display:block}',
    '#movai-ar-robot.done .ar-smile{display:none}',
    '#movai-ar-robot .ar-wrench-spin{transform-box:fill-box;transform-origin:center}',
    '#movai-ar-robot.working .ar-wrench-spin{animation:ar-wrench-spin .7s linear infinite}',
    '#movai-ar-robot .ar-bubble{position:absolute;left:64px;bottom:10px;max-width:min(64vw,260px);background:rgba(18,24,54,.86);color:#eef0ff;border:1px solid rgba(167,139,250,.55);border-radius:16px;backdrop-filter:blur(14px) saturate(1.5);-webkit-backdrop-filter:blur(14px) saturate(1.5);padding:9px 13px;font-size:13px;line-height:1.45;box-shadow:0 6px 24px rgba(0,0,0,.45);opacity:0;transform:translateY(4px);transition:opacity .3s ease,transform .3s ease;pointer-events:none}',
    '#movai-ar-robot .ar-bubble.show{opacity:1;transform:translateY(0)}',
    '#movai-ar-robot .ar-bubble::after{content:"";position:absolute;left:-7px;bottom:16px;border:7px solid transparent;border-right-color:rgba(167,139,250,.55);border-left:0}',
    'body.drawer-open #movai-ar-robot{opacity:0;pointer-events:none}',
    '@keyframes ar-bob{0%,100%{transform:translateY(0)}50%{transform:translateY(-5px)}}',
    '@keyframes ar-eyes{0%,100%{transform:translateX(0)}25%{transform:translateX(2px)}55%{transform:translateX(-2px)}75%{transform:translateX(1px)}}',
    '@keyframes ar-wrench-spin{to{transform:rotate(360deg)}}',
    '@keyframes ar-work-bounce{0%,100%{transform:scale(1.22) translateY(0)}50%{transform:scale(1.22) translateY(-4px)}}',
    /* SPINNING WHEEL (owner order 2026-12-06 11:29): while a fix is
       running the robot must VISIBLY show it is working — a big
       rotating ring around the robot + a "Fixing…" pill above it.
       The wrench spin alone was too small to notice. Both appear
       only while .working is set, and vanish when the fix ends. */
    '#movai-ar-robot .ar-btn{position:relative}',
    '#movai-ar-robot .ar-spin{display:none;position:absolute;left:-7px;top:-7px;width:70px;height:70px;border-radius:50%;border:4px solid rgba(139,92,246,.25);border-top-color:#ec4899;border-right-color:#22d3ee;border-bottom-color:#8b5cf6;pointer-events:none;z-index:1}',
    '#movai-ar-robot.working .ar-spin{display:block;animation:ar-spin-ring .8s linear infinite}',
    '@keyframes ar-spin-ring{to{transform:rotate(360deg)}}',
    '#movai-ar-robot .ar-work-label{display:none;position:absolute;left:0;bottom:64px;background:linear-gradient(90deg,#8b5cf6,#ec4899 55%,#22d3ee);color:#ffffff;font-size:11px;font-weight:700;line-height:1;padding:5px 9px;border-radius:999px;white-space:nowrap;box-shadow:0 2px 10px rgba(0,0,0,.4);z-index:2}',
    '#movai-ar-robot.working .ar-work-label{display:block}',
    '@media (prefers-reduced-motion:reduce){#movai-ar-robot .ar-btn,#movai-ar-robot .ar-eyes,#movai-ar-robot.working .ar-wrench-spin,#movai-ar-robot.working .ar-bot,#movai-ar-robot.working .ar-spin{animation:none!important}}'
  ].join('\n');
  /* Round head, smiling face, small body, one arm holding a wrench.
   * Colours: new MovAi design (2026-12-12) — violet->pink->cyan gradient
   head on deep indigo navy #1b2150 body, glass speech bubble. */
  var ROBOT_SVG = '<svg viewBox="0 0 64 64" width="56" height="56" aria-hidden="true">'
    + '<defs><linearGradient id="ar-grad" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#8b5cf6"/><stop offset=".55" stop-color="#ec4899"/><stop offset="1" stop-color="#22d3ee"/></linearGradient></defs>'
    + '<line x1="32" y1="10" x2="32" y2="5" stroke="#22d3ee" stroke-width="2" stroke-linecap="round"/>'
    + '<circle cx="32" cy="4" r="2.2" fill="#ec4899"/>'
    + '<rect x="14" y="10" width="36" height="26" rx="12" fill="url(#ar-grad)"/>'
    + '<g class="ar-eyes"><circle cx="26" cy="21" r="2.8" fill="#0a0e27"/><circle cx="38" cy="21" r="2.8" fill="#0a0e27"/></g>'
    + '<g class="ar-eyes-happy"><path d="M23 22 Q26 18.5 29 22" stroke="#0a0e27" stroke-width="2" fill="none" stroke-linecap="round"/><path d="M35 22 Q38 18.5 41 22" stroke="#0a0e27" stroke-width="2" fill="none" stroke-linecap="round"/></g>'
    + '<path class="ar-smile" d="M26 28 Q32 33 38 28" stroke="#0a0e27" stroke-width="2" fill="none" stroke-linecap="round"/>'
    + '<path class="ar-smile-big" d="M25 27 Q32 36 39 27" stroke="#0a0e27" stroke-width="2.6" fill="none" stroke-linecap="round"/>'
    + '<rect x="21" y="38" width="22" height="15" rx="7" fill="#1b2150" stroke="#8b5cf6" stroke-width="1.5"/>'
    + '<circle cx="32" cy="45.5" r="2" fill="#ec4899"/>'
    + '<path d="M42 44 L49 39" stroke="#22d3ee" stroke-width="3" stroke-linecap="round"/>'
    + '<g transform="translate(51 36) rotate(35)"><g class="ar-wrench-spin">'
    + '<path d="M-4.6 -5.5 A5.6 5.6 0 1 0 4.6 -5.5 L2.3 -9.3 L0 -6.2 L-2.3 -9.3 Z" fill="#e0e7ff"/>'
    + '<rect x="-1.8" y="-2" width="3.6" height="13" rx="1.8" fill="#e0e7ff"/>'
    + '</g></g></svg>';
  var robotEl = null, robotBubble = null;
  function ensureRobot() {
    try {
      if (robotEl && document.getElementById('movai-ar-robot')) return robotEl;
      if (!document.body) return null;
      if (!document.getElementById('movai-ar-robot-css')) {
        var st = document.createElement('style');
        st.id = 'movai-ar-robot-css';
        st.textContent = ROBOT_CSS;
        (document.head || document.getElementsByTagName('head')[0] || document.documentElement).appendChild(st);
      }
      var wrap = document.createElement('div');
      wrap.id = 'movai-ar-robot';
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ar-btn';
      btn.setAttribute('aria-label', 'Auto-Repair status');
      var bot = document.createElement('span');
      bot.className = 'ar-bot';
      bot.innerHTML = ROBOT_SVG;
      btn.appendChild(bot);
      var spin = document.createElement('span');
      spin.className = 'ar-spin';
      btn.appendChild(spin);
      var bub = document.createElement('div');
      bub.className = 'ar-bubble';
      bub.setAttribute('role', 'status');
      wrap.appendChild(btn);
      wrap.appendChild(bub);
      var wlbl = document.createElement('div');
      wlbl.className = 'ar-work-label';
      try { wlbl.textContent = (robotLang() === 'kh') ? 'កំពុងជួសជុល…' : 'Fixing…'; } catch (e) { wlbl.textContent = 'Fixing…'; }
      wrap.appendChild(wlbl);
      document.body.appendChild(wrap);
      /* Tap = "check now". A page that knows how to check itself
         (My Songs: missing-song scan) registers window.movaiRobotCheck
         and the tap runs it; every other page shows the status bubble
         as before. The robot is on standby — it also works without
         being tapped (auto-scans, auto-retries, auto-reconnect). */
      btn.addEventListener('click', function () {
        try {
          if (typeof window.movaiRobotCheck === 'function') { window.movaiRobotCheck(); return; }
          robotShowStatus();
        } catch (e) {}
      });
      robotEl = wrap; robotBubble = bub;
      return wrap;
    } catch (e) { return null; }
  }
  safe(function () {
    ensureRobot();
    if (typeof document !== 'undefined' && document.addEventListener) {
      document.addEventListener('DOMContentLoaded', function () { ensureRobot(); });
      window.addEventListener('load', function () { ensureRobot(); });
    }
  });
  function robotSetState(state) {
    safe(function () {
      var r = ensureRobot(); if (!r) return;
      r.classList.remove('working', 'done');
      if (state) r.classList.add(state);
    });
  }
  /* ---------- THE ROBOT SPEAKS — typewriter, one phrase at a time -----
   * The bubble NEVER shows a whole paragraph at once. Words appear one
   * by one; one short phrase at a time; when the next phrase starts,
   * the previous one disappears and the new one types out. Phrase
   * after phrase, continuously — that is how the robot "talks".
   * BILINGUAL: it speaks the site's current language (localStorage
   * "movai-lang": "kh" = Khmer, anything else = English). Every
   * scenario has a Khmer script and an English script. Tone is always
   * the owner's own: friendly, polite, sorry for the trouble, thankful
   * for waiting — like he is standing there himself.
   * Phrases are short (one line each in the bubble) so the typewriter
   * reads naturally on a phone. */
  var ROBOT_WORD_MS = 170;         // ms per word while typing
  var ROBOT_PHRASE_HOLD_MS = 900;  // pause after a phrase, before the next
  var ROBOT_DONE_HOLD_MS = 1500;   // pause after the final phrase, before hiding
  var ROBOT_SCRIPTS = {
    /* Missing song — EXACT script (Khmer first, English in parens).
       Phrases 1-3 play while the recovery is running; phrase 4 plays
       after the song is back. */
    songRecovering: {
      kh: [
        'អូ អ្នកកំពុងតែមានបញ្ហាអ្វីមួយ',
        'សូមរង់ចាំបន្តិច ខ្ញុំនឹងជួសជុលឱ្យអ្នក ហើយនឹងយកបទចម្រៀងនោះឲ្យអ្នកវិញ',
        'សូមអាធ្យាស្រ័យផង ហើយសូមអរគុណសម្រាប់ការរង់ចាំ'
      ],
      en: [
        "Oh, it looks like there's a problem",
        "Please wait a moment — I'll fix it for you and bring that song back to you",
        'Sorry about that, and thank you for waiting'
      ]
    },
    songRecovered: {
      kh: ['ខ្ញុំបានយកបទចម្រៀងដែលបាត់មកជូនអ្នកវិញហើយ។ សូមអរគុណសម្រាប់ការរង់ចាំ។'],
      en: ["I've brought the missing song back to you. Thank you for waiting."]
    },
    /* Tap-check answer: nothing is missing. */
    allGood: {
      kh: ['បទចម្រៀងរបស់អ្នកគ្រប់គ្រាន់ហើយ — អត់មានបទណាបាត់ទេ។'],
      en: ['All your songs are here — nothing is missing.']
    },
    /* A user-action request (chat send, lyrics, …) just failed. The
       robot must SAY so instead of staying silent; the page itself
       still shows the detail. Throttled, never interrupts a fix. */
    postProblem: {
      kh: ['អូ មានបញ្ហាមួយ — ខ្ញុំបានកត់ត្រាហើយ កំពុងព្យាយាមជួសជុលឲ្យអ្នក។'],
      en: ["Oh, there's a problem — I've logged it and I'm trying to fix it for you."]
    },
    serverDown: {
      kh: [
        'អូ ម៉ាស៊ីនមេកំពុងសម្រាកបន្តិច',
        'សូមរង់ចាំបន្តិច ខ្ញុំកំពុងភ្ជាប់វាឡើងវិញ',
        'សូមអាធ្យាស្រ័យផង ហើយសូមអរគុណសម្រាប់ការរង់ចាំ'
      ],
      en: [
        'Oh, the server is taking a short rest',
        "Please wait a moment — I'm reconnecting it",
        'Sorry about that, and thank you for waiting'
      ]
    },
    serverRecovered: {
      kh: ['ម៉ាស៊ីនមេបានភ្ជាប់ឡើងវិញហើយ! សូមអរគុណសម្រាប់ការរង់ចាំ។'],
      en: ['The server is back! Thank you for waiting.']
    },
    frozen: {
      kh: [
        'អូ ទំព័រនេះជាប់គាំងបន្តិច',
        'ខ្ញុំបានផ្ទុកវាឡើងវិញឱ្យអ្នកហើយ។ សូមអរគុណសម្រាប់ការរង់ចាំ។'
      ],
      en: [
        'Oh, this page froze for a moment',
        "I've reloaded it for you. Thank you for waiting."
      ]
    },
    versionUpdated: {
      kh: [
        'អូ មានកំណែថ្មី ខ្ញុំបានធ្វើបច្ចុប្បន្នភាពឱ្យអ្នកហើយ',
        'សូមអរគុណសម្រាប់ការរង់ចាំ។'
      ],
      en: [
        "Oh, there's a new version — I've updated it for you",
        'Thank you for waiting.'
      ]
    }
  };
  function robotLang() {
    try {
      var l = localStorage.getItem('movai-lang');
      if (l === 'kh') return 'kh';
    } catch (e) {}
    return 'en';
  }
  /* Speech engine state. speakToken cancels a stale script the moment
   * a new one starts; speakActive tells callers (e.g. the server-down
   * retry) whether the robot is mid-sentence. */
  var speakToken = 0;
  var speakActive = false;
  var speakTimer = null;
  function robotStopSpeaking() {
    speakToken++;
    speakActive = false;
    if (speakTimer) { clearTimeout(speakTimer); speakTimer = null; }
    safe(function () {
      if (robotBubble) robotBubble.classList.remove('show');
      robotSetState('');
    });
  }
  /* Speak phrases one at a time, word by word.
   * input: a scenario name ('songRecovering', 'serverDown', …), a
   * single string, or an array of phrases (already in the right
   * language). opts: {kind:'working'|'done'|'info', loop:bool,
   * hold:bool, onDone:fn} — onDone runs AFTER the final phrase has
   * been read (callers use it to show the recovered song). hold keeps
   * the bubble + state up after typing (a fix still running). If the
   * robot cannot be built, onDone still runs so the page never waits
   * on the robot. A new speak() cancels the old one; a cancelled
   * script's onDone never fires. */
  function robotSpeak(input, opts) {
    opts = opts || {};
    var kind = opts.kind || 'done';
    var loop = !!opts.loop;
    var hold = !!opts.hold;
    var onDone = (typeof opts.onDone === 'function') ? opts.onDone : null;
    var phrases = null;
    if (typeof input === 'string' && ROBOT_SCRIPTS[input]) {
      var sc = ROBOT_SCRIPTS[input];
      phrases = sc[robotLang()] || sc.en;
    } else if (typeof input === 'string' && input) {
      phrases = [input];
    } else if (Array.isArray(input) && input.length) {
      phrases = input;
    }
    if (!phrases || !phrases.length) { if (onDone) safe(onDone); return; }
    var r = ensureRobot();
    if (!r || !robotBubble) { if (onDone) safe(onDone); return; }
    var myToken = ++speakToken;
    speakActive = true;
    if (speakTimer) { clearTimeout(speakTimer); speakTimer = null; }
    robotBubble.classList.add('show');
    robotSetState(kind === 'working' ? 'working' : (kind === 'done' ? 'done' : ''));
    var idx = 0;
    function finish() {
      if (myToken !== speakToken) return; // superseded: onDone must not fire
      speakActive = false;
      if (onDone) safe(onDone);
      if (hold) return; // bubble + state stay up until the next speak/done
      speakTimer = setTimeout(function () {
        if (myToken !== speakToken) return;
        try {
          if (robotBubble) robotBubble.classList.remove('show');
          robotSetState('');
        } catch (e) {}
      }, kind === 'info' ? 5000 : ROBOT_DONE_HOLD_MS);
    }
    function typePhrase() {
      if (myToken !== speakToken) return;
      if (idx >= phrases.length) {
        if (loop) { idx = 0; } else { finish(); return; }
      }
      var phrase = String(phrases[idx++]);
      var words = phrase.split(/\s+/).filter(function (w) { return !!w; });
      var shown = 0;
      function typeWord() {
        if (myToken !== speakToken) return;
        if (shown >= words.length) {
          /* Phrase complete: drop the caret, hold, then next phrase. */
          try { robotBubble.textContent = phrase; } catch (e) {}
          speakTimer = setTimeout(typePhrase, ROBOT_PHRASE_HOLD_MS);
          return;
        }
        shown++;
        /* A block caret at the end while typing, so it reads as live
           * typing rather than text popping in. */
        try { robotBubble.textContent = words.slice(0, shown).join(' ') + ' ▍'; } catch (e) {}
        speakTimer = setTimeout(typeWord, ROBOT_WORD_MS);
      }
      typeWord();
    }
    typePhrase();
  }
  /* A fix is running: robot pops up, wrench spins, and it TALKS through
   * the script — phrase after phrase, looping until the fix finishes. */
  function robotWorking(input) {
    if (typeof input === 'string' && ROBOT_SCRIPTS[input]) {
      robotSpeak(input, { kind: 'working', loop: true });
    } else {
      robotSpeak(input || 'Repairing…', { kind: 'working', hold: true });
    }
  }
  /* A fix finished: happy robot + the "fixed" phrase, then settles. */
  function robotDone(input) {
    if (typeof input === 'string' && ROBOT_SCRIPTS[input]) {
      robotSpeak(input, { kind: 'done' });
    } else {
      robotSpeak(input || 'Fixed!', { kind: 'done' });
    }
  }
  /* The old toast name now speaks through the robot. A scenario name
   * plays its script; any other text is typed as one phrase. */
  function showRepairToast(text) { robotDone(text); }
  function showToast(text) { showRepairToast(text); }
  /* Tap the robot: status bubble — last check + last fix, typed out. */
  function robotShowStatus() {
    safe(function () {
      var txt = 'Auto-Repair · ON';
      var lastCheck = null;
      try { lastCheck = parseInt(readStore(LAST_CHECK_KEY) || '', 10) || null; } catch (e) {}
      txt += lastCheck ? ' · last check ' + fmtClock(lastCheck) : ' · checking…';
      var fix = null;
      try { fix = JSON.parse(readStore(LAST_FIX_KEY) || 'null'); } catch (e) { fix = null; }
      if (fix && fix.text) {
        txt += ' · last fix: ' + String(fix.text);
        if (fix.at) txt += ' ' + fmtClock(fix.at);
      }
      robotSpeak(txt, { kind: 'info' });
    });
  }
  /* A fix that ends in a reload (version update, frozen page) cannot
   * show its bubble before the reload — the new page shows it instead. */
  function toastAfterReload(text) {
    try {
      if (text) storeSession('movai-ar-toast-next', String(text));
    } catch (e) {}
  }
  safe(function () {
    var pending = readSession('movai-ar-toast-next');
    if (pending) {
      try { sessionStorage.removeItem('movai-ar-toast-next'); } catch (e) {}
      setTimeout(function () { showRepairToast(pending); }, 700);
    }
  });

  /* ---------- Visible status: drawer line #autoRepairStatus ----------
   * One line in the drawer (every page): "Auto-Repair · ON — last check
   * HH:MM" plus " · fixed: <what> HH:MM" when a fix happened recently.
   * Last check = the latest health-check completion; last fix persists
   * in localStorage so it survives reloads. Never crashes if the
   * element (or storage) is missing — the line simply stays as-is. */
  var LAST_FIX_KEY = 'movai-repair-last-fix';
  var LAST_CHECK_KEY = 'movai-repair-last-check';
  function fmtClock(ms) {
    try {
      var d = new Date(ms);
      var h = d.getHours(), m = d.getMinutes();
      return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m;
    } catch (e) { return ''; }
  }
  function recordFix(text) {
    try {
      if (!text) return;
      store(LAST_FIX_KEY, JSON.stringify({ text: String(text), at: now() }));
    } catch (e) {}
    updateDrawerStatus();
  }
  function updateDrawerStatus() {
    safe(function () {
      var line = document.getElementById('autoRepairStatus');
      if (!line) return;
      var txt = 'Auto-Repair · ON';
      var lastCheck = null;
      try { lastCheck = parseInt(readStore(LAST_CHECK_KEY) || '', 10) || null; } catch (e) {}
      if (lastCheck) txt += ' — last check ' + fmtClock(lastCheck);
      var fix = null;
      try { fix = JSON.parse(readStore(LAST_FIX_KEY) || 'null'); } catch (e) { fix = null; }
      if (fix && fix.text) {
        txt += ' · fixed: ' + String(fix.text);
        if (fix.at) txt += ' ' + fmtClock(fix.at);
      }
      line.textContent = txt;
    });
  }
  safe(function () {
    updateDrawerStatus();
    if (typeof document !== 'undefined' && document.addEventListener) {
      document.addEventListener('DOMContentLoaded', function () { updateDrawerStatus(); });
    }
  });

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
      /* The reload follows at once, so the proof toast shows on the
       * new page instead of flashing on the old one. */
      recordFix('Updated to the new version');
      toastAfterReload('versionUpdated');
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
      /* Every completed check refreshes the drawer "last check" time. */
      try { store(LAST_CHECK_KEY, String(now())); } catch (e) {}
      updateDrawerStatus();
      if (ok) {
        if (serverDown) {
          serverDown = false; backoffStep = 0;
          report('server-recovered', 'Server answered /api/health again');
          recordFix('Server reconnected');
          robotSpeak('serverRecovered');
        }
        scheduleHealth(HEALTH_POLL_MS);
      } else {
        if (!serverDown) {
          serverDown = true; backoffStep = 0;
          report('server-down', 'No answer from GET /api/health');
          robotSpeak('serverDown', { kind: 'working', loop: true });
        } else if (!speakActive) {
          /* Still down and the robot went quiet (e.g. the user tapped
             it for status): start the script again on this retry. */
          robotSpeak('serverDown', { kind: 'working', loop: true });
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
        /* Proof toast shows on the reloaded page (this one goes away). */
        recordFix('Page was frozen — reloaded');
        toastAfterReload('frozen');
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

  /* A user-action POST that fails (chat send, lyrics, …) is a problem
   * the user feels at once — the robot must SAY so instead of staying
   * silent. Throttled: at most once per 2 minutes, and never while it
   * is already talking through a fix. Observes only — the request
   * itself passes through unchanged (never retried, never altered). */
  var lastPostProblemAt = 0;
  function notePostProblem(path, status) {
    safe(function () {
      if (speakActive) return;
      if (now() - lastPostProblemAt < 120000) return;
      lastPostProblemAt = now();
      report('fetch-failed', 'POST ' + path + ' failed' + (status ? ' (' + status + ')' : ' (network)'));
      robotSpeak('postProblem', { kind: 'info' });
    });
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
            notePostProblem(path, 0);
            throw err;
          });
        }
        // Every other POST is never retried. The denylist documents the
        // money/credit endpoints; anything unlisted is not retried either.
        // A failure is still a problem the user feels at once (a chat
        // send, a lyrics fetch, …), so the robot notes it — observe
        // only, the request passes through unchanged.
        return originalFetch(input, init).then(function (r) {
          if (r && (r.status >= 500 || r.status === 429)) notePostProblem(path, r.status);
          return r;
        }, function (err) {
          if (err && err.name !== 'AbortError') notePostProblem(path, 0);
          throw err;
        });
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

  /* Public handle (debugging / Admin / song-recovery pages):
   * window.MovaiAutoRepair.report(...) */
  safe(function () {
    window.MovaiAutoRepair = {
      report: report,
      version: '1.6.0',
      checkVersion: checkVersion,
      healthCheck: healthCheck,
      showRepairToast: showRepairToast,
      robotSpeak: robotSpeak,
      robotWorking: robotWorking,
      robotDone: robotDone,
      robotStopSpeaking: robotStopSpeaking,
      robotShowStatus: robotShowStatus,
      recordFix: recordFix,
      updateDrawerStatus: updateDrawerStatus
    };
  });
})();
