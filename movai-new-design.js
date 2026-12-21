/* ==========================================================================
   MovAi — NEW design layer behaviour (owner-approved 2026-12-12)
   Companion to movai-new-design.css. Load last, after page scripts.

   1. Floating MP3 mini-player. Home/Create/Songs already carry the song
      across pages through localStorage "movai-nowplaying" and own a
      #player element. Every other page (Chat/Profile/MV/Download/API/
      Market) has no player, so the song used to die there. This file
      reads the same record on those pages and shows a floating glass
      MP3 pill (MP3 logo badge, title, play/pause, clear X) above the
      tab bar — bottom-right on desktop — resuming at the saved position.
      On pages WITH #player it never creates a second audio element; it
      only injects the MP3 logo badge into the existing player.
   2. Soft blur transitions: blur-to-clear on page enter, blur-out then
      navigate on same-site .html link taps (downloads, modifier keys,
      target=_blank, hash-only and javascript: links are left alone).

   English UI only, SVG only, no provider names. Defensive throughout:
   every feature is wrapped so this file can never break page JS.
   Idempotent: loading it twice does nothing the second time.
   ========================================================================== */
(function () {
  'use strict';
  try {
    if (window.__movaiNewDesign) return;
    window.__movaiNewDesign = true;
  } catch (e) { /* continue; guards below still apply */ }

  var NOWPLAY_KEY = 'movai-nowplaying';
  var GRACE_MS = 4 * 60 * 1000; /* same 4-minute grace as the player pages */
  var reducedMotion = false;
  try {
    reducedMotion = !!(window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  } catch (e) {}

  function safe(fn) { try { fn(); } catch (e) { /* never break the page */ } }

  /* ================= Device recognition (owner's model) =================
     The device logs in; the website RECOGNIZES the device — small
     screen or big screen — and sends out that device's format, so the
     format never comes out wrong. The same classification runs inline
     in <head> before first paint (no flash of wrong format); this
     module keeps it live: rotate/resize re-arranges immediately.
     Classes mirror the CSS breakpoints exactly:
       small-phone <=430px (iPhone 8 = 375) | phone 431-767px
       tablet 768-1099px | computer >=1100px
     Width is the CSS viewport width (device pixels / DPR), so a
     retina phone and a desktop window of the same CSS width get the
     same format; DPR/orientation/touch are recorded alongside. */
  function deviceClass(width) {
    if (width <= 430) return 'small-phone';
    if (width <= 767) return 'phone';
    if (width <= 1099) return 'tablet';
    return 'computer';
  }
  function detectDevice() {
    var vv = window.visualViewport;
    var width = Math.round((vv && vv.width) || window.innerWidth ||
      document.documentElement.clientWidth || 0);
    var height = Math.round((vv && vv.height) || window.innerHeight ||
      document.documentElement.clientHeight || 0);
    var info = {
      'class': deviceClass(width),
      width: width,
      height: height,
      dpr: window.devicePixelRatio || 1,
      orientation: width >= height ? 'landscape' : 'portrait',
      touch: !!((window.matchMedia &&
        window.matchMedia('(pointer: coarse)').matches) ||
        'ontouchstart' in window)
    };
    var root = document.documentElement;
    var changed = root.getAttribute('data-device') !== info['class'] ||
      root.getAttribute('data-orientation') !== info.orientation;
    root.setAttribute('data-device', info['class']);
    root.setAttribute('data-orientation', info.orientation);
    root.setAttribute('data-touch', info.touch ? '1' : '0');
    root.classList.remove('mnd-dev-small-phone', 'mnd-dev-phone',
      'mnd-dev-tablet', 'mnd-dev-computer');
    root.classList.add('mnd-dev-' + info['class']);
    try { root.style.setProperty('--mnd-vw', width + 'px'); } catch (e) {}
    window.MovAiDevice = info;
    if (changed) {
      try {
        window.dispatchEvent(new CustomEvent('movai:devicechange',
          { detail: info }));
      } catch (e) {}
    }
    return info;
  }
  function initDevice() {
    safe(function () {
      detectDevice();
      var raf = 0;
      function onResize() {
        if (raf) return;
        raf = window.requestAnimationFrame(function () {
          raf = 0; detectDevice();
        });
      }
      window.addEventListener('resize', onResize);
      window.addEventListener('orientationchange', function () {
        detectDevice();
        window.setTimeout(detectDevice, 120);
        window.setTimeout(detectDevice, 400);
      });
      if (window.visualViewport &&
          window.visualViewport.addEventListener) {
        window.visualViewport.addEventListener('resize', onResize);
      }
      if (window.matchMedia) {
        ['(max-width: 430px)', '(max-width: 767px)',
         '(max-width: 1099px)', '(orientation: portrait)']
          .forEach(function (q) {
            var mq = window.matchMedia(q);
            if (mq.addEventListener) mq.addEventListener('change', detectDevice);
            else if (mq.addListener) mq.addListener(detectDevice);
          });
      }
    });
  }
  initDevice();

  /* ---------------- SVG artwork (no raster, no emoji) ---------------- */
  /* MP3 logo badge: gradient rounded square, music note, MP3 wordmark. */
  var MP3_BADGE_SVG =
    '<svg viewBox="0 0 48 48" role="img" aria-label="MP3" focusable="false">' +
      '<defs><linearGradient id="mndMp3Grad" x1="0" y1="0" x2="1" y2="1">' +
        '<stop offset="0" stop-color="#7c3aed"/>' +
        '<stop offset=".55" stop-color="#ec4899"/>' +
        '<stop offset="1" stop-color="#22d3ee"/>' +
      '</linearGradient></defs>' +
      '<rect x="1.5" y="1.5" width="45" height="45" rx="13" fill="url(#mndMp3Grad)"/>' +
      '<rect x="1.5" y="1.5" width="45" height="45" rx="13" fill="none" ' +
        'stroke="rgba(255,255,255,.45)" stroke-width="1.5"/>' +
      '<path d="M31 9v15.6a5.2 5.2 0 1 1-2.6-4.5V14l-9.4 2.1v11.1a5.2 5.2 0 1 1-2.6-4.5V12.6z" fill="#ffffff"/>' +
      '<text x="24" y="41.5" text-anchor="middle" font-family="Arial,Helvetica,sans-serif" ' +
        'font-size="9.5" font-weight="800" letter-spacing="1.5" fill="#ffffff">MP3</text>' +
    '</svg>';
  var PLAY_SVG =
    '<svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" focusable="false">' +
    '<path d="M8 5.5v13l11-6.5z" fill="currentColor"/></svg>';
  var PAUSE_SVG =
    '<svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" focusable="false">' +
    '<rect x="6.5" y="5" width="4" height="14" rx="1.4" fill="currentColor"/>' +
    '<rect x="13.5" y="5" width="4" height="14" rx="1.4" fill="currentColor"/></svg>';
  var CLOSE_SVG =
    '<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" focusable="false">' +
    '<path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.4" ' +
    'stroke-linecap="round" fill="none"/></svg>';

  function makeBadge() {
    var badge = document.createElement('span');
    badge.className = 'mnd-mp3-badge';
    badge.setAttribute('aria-hidden', 'true');
    badge.innerHTML = MP3_BADGE_SVG;
    return badge;
  }

  /* ---------------- now-playing record ---------------- */
  function readRecord() {
    try {
      var raw = localStorage.getItem(NOWPLAY_KEY);
      if (!raw) return null;
      var r = JSON.parse(raw);
      if (!r || typeof r.savedAt !== 'number') return null;
      if (Date.now() - r.savedAt > GRACE_MS) return null;
      if (!Array.isArray(r.urls) || !r.urls.length) return null;
      return r;
    } catch (e) { return null; }
  }
  function writeRecord(rec) {
    try { localStorage.setItem(NOWPLAY_KEY, JSON.stringify(rec)); } catch (e) {}
  }
  function removeRecord() {
    try { localStorage.removeItem(NOWPLAY_KEY); } catch (e) {}
  }

  /* ======================================================================
     Floating MP3 mini-player (pages WITHOUT #player)
     ====================================================================== */
  var mini = null;        /* { root, titleEl, subEl, playBtn, audio } */
  var current = null;     /* the record this pill is playing */
  var urlIndex = 0;
  var pendingSeek = null; /* seconds to seek to once metadata arrives */
  var closedByUser = false; /* X pressed: never resurrect on this page */
  var miniGen = 0;        /* bumped per intentional load; stale aborts ignored */
  var wantPlayMini = false;
  var abortRetriesMini = 0;
  var lastSave = 0;

  function setBodyPlayerClass(on) {
    safe(function () {
      if (document.body) document.body.classList.toggle('mnd-has-player', !!on);
    });
  }

  function saveState(force) {
    if (!mini || !current || closedByUser) return;
    var t = Date.now();
    if (!force && t - lastSave < 2000) return; /* throttle timeupdate writes */
    lastSave = t;
    safe(function () {
      var audio = mini.audio;
      var pos = (typeof audio.currentTime === 'number' && isFinite(audio.currentTime))
        ? audio.currentTime : (current.currentTime || 0);
      current = {
        savedAt: t,
        songId: current.songId,
        title: current.title,
        cover: current.cover,
        urls: current.urls,
        currentTime: audio.ended ? 0 : pos,
        wasPlaying: !audio.paused && !audio.ended
      };
      writeRecord(current);
    });
  }

  function updatePlayButton() {
    if (!mini) return;
    var playing = !mini.audio.paused && !mini.audio.ended;
    mini.playBtn.innerHTML = playing ? PAUSE_SVG : PLAY_SVG;
    mini.playBtn.setAttribute('aria-label', playing ? 'Pause' : 'Play');
    if (mini.subEl) mini.subEl.textContent = playing ? 'Now playing' : 'Paused';
  }

  function tryPlay(gen) {
    if (!mini) return;
    if (typeof gen !== 'number') gen = miniGen;
    safe(function () {
      var p = mini.audio.play();
      if (p && typeof p.catch === 'function') {
        p.catch(function (err) {
          if (gen !== miniGen) return; /* stale load interrupted by a newer one */
          if (err && err.name === 'AbortError' && wantPlayMini && abortRetriesMini < 4) {
            /* Our own load() interrupted play(): silently retry same URL. */
            abortRetriesMini++;
            setTimeout(function () { if (gen === miniGen && wantPlayMini && mini.audio.paused) tryPlay(gen); }, 350);
            return;
          }
          /* Autoplay refused: stay visible in the paused state; one tap plays. */
          updatePlayButton();
        });
      }
    });
  }

  function loadUrl(index, seekTo, autoplay) {
    if (!mini || !current) return;
    urlIndex = index;
    pendingSeek = (typeof seekTo === 'number' && seekTo > 0) ? seekTo : null;
    wantPlayMini = !!autoplay;
    abortRetriesMini = 0;
    var gen = ++miniGen;
    safe(function () {
      mini.audio.src = current.urls[index];
      if (autoplay) tryPlay(gen);
    });
    updatePlayButton();
  }

  function buildMini() {
    var root = document.createElement('div');
    root.className = 'mnd-miniplayer';
    root.setAttribute('role', 'region');
    root.setAttribute('aria-label', 'Now playing');

    root.appendChild(makeBadge());

    var meta = document.createElement('div');
    meta.className = 'mnd-mini-meta';
    var title = document.createElement('div');
    title.className = 'mnd-mini-title';
    var sub = document.createElement('div');
    sub.className = 'mnd-mini-sub';
    sub.textContent = 'Now playing';
    meta.appendChild(title);
    meta.appendChild(sub);
    root.appendChild(meta);

    var playBtn = document.createElement('button');
    playBtn.type = 'button';
    playBtn.className = 'mnd-mini-btn mnd-mini-play';
    playBtn.setAttribute('aria-label', 'Play');
    playBtn.innerHTML = PLAY_SVG;
    root.appendChild(playBtn);

    var closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'mnd-mini-btn mnd-mini-close';
    closeBtn.setAttribute('aria-label', 'Close player');
    closeBtn.innerHTML = CLOSE_SVG;
    root.appendChild(closeBtn);

    var audio = document.createElement('audio');
    audio.preload = 'auto';
    root.appendChild(audio);

    mini = { root: root, titleEl: title, subEl: sub, playBtn: playBtn, audio: audio };

    playBtn.addEventListener('click', function () {
      safe(function () {
        if (audio.paused || audio.ended) {
          if (audio.ended) { try { audio.currentTime = 0; } catch (e) {} }
          wantPlayMini = true; abortRetriesMini = 0;
          tryPlay(miniGen);
        } else {
          wantPlayMini = false;
          audio.pause();
        }
      });
    });
    closeBtn.addEventListener('click', function () { closeMini(); });

    audio.addEventListener('loadedmetadata', function () {
      safe(function () {
        if (pendingSeek !== null) {
          var target = pendingSeek;
          pendingSeek = null;
          if (isFinite(audio.duration) && audio.duration > 0) {
            target = Math.min(target, Math.max(0, audio.duration - 0.5));
          }
          try { audio.currentTime = target; } catch (e) {}
        }
      });
    });
    audio.addEventListener('play', function () { updatePlayButton(); saveState(true); });
    audio.addEventListener('pause', function () { updatePlayButton(); saveState(true); });
    audio.addEventListener('timeupdate', function () { saveState(false); });
    audio.addEventListener('ended', function () { updatePlayButton(); saveState(true); });
    /* Stall recovery: song stops after the beginning on iPhone ->
       reload same URL, resume at exact position (max 6 tries). */
    var stallTimer = null, stallTries = 0, lastProgAt = 0, lastProgPos = -1;
    function stallRecover() {
      safe(function () {
        if (!current || audio.paused || audio.ended) return;
        if (stallTries >= 6) { updatePlayButton(); return; }
        stallTries++;
        /* Same URL stalled twice: switch to next candidate instead of
           reloading a stalling link forever. */
        if (stallTries > 2 && current && urlIndex + 1 < current.urls.length) {
          loadUrl(urlIndex + 1, audio.currentTime || 0, true);
          stallTries = 1;
          return;
        }
        loadUrl(urlIndex, audio.currentTime || 0, true);
      });
    }
    function stallArm() { if (stallTimer) clearTimeout(stallTimer); stallTimer = setTimeout(stallRecover, 4000); }
    audio.addEventListener('waiting', stallArm);
    audio.addEventListener('stalled', stallArm);
    audio.addEventListener('playing', function () { if (stallTimer) clearTimeout(stallTimer); lastProgAt = Date.now(); lastProgPos = audio.currentTime || 0; });
    audio.addEventListener('timeupdate', function () {
      var p = audio.currentTime || 0;
      if (p > lastProgPos + 0.25) { lastProgPos = p; lastProgAt = Date.now(); if (stallTimer) clearTimeout(stallTimer); }
    });
    window.setInterval(function () {
      if (!current || audio.paused || audio.ended || !audio.src) return;
      if (lastProgAt && Date.now() - lastProgAt > 6000) { lastProgAt = Date.now(); stallRecover(); }
    }, 2000);
    audio.addEventListener('error', function () {
      safe(function () {
        if (!current) return;
        if (audio.error && audio.error.code === 1) return; /* MEDIA_ERR_ABORTED:
           our own src change interrupted the old load - not a dead URL,
           never advance the candidate for it */
        /* A dead URL must not kill the song: try the next one, same spot. */
        var pos = (typeof audio.currentTime === 'number' && audio.currentTime > 0)
          ? audio.currentTime : (current.currentTime || 0);
        var wasPlaying = !audio.paused;
        if (urlIndex + 1 < current.urls.length) {
          loadUrl(urlIndex + 1, pos, wasPlaying || !!current.wasPlaying);
        } else {
          updatePlayButton(); /* all URLs failed: pill stays, paused, X works */
        }
      });
    }, true);

    document.body.appendChild(root);
    return mini;
  }

  function showMini(rec) {
    if (closedByUser || !rec) return;
    safe(function () {
      if (!mini) buildMini();
      var sameSong = current && current.songId != null &&
        String(current.songId) === String(rec.songId) &&
        mini.audio.src;
      current = rec;
      mini.titleEl.textContent = rec.title || 'Now playing';
      mini.root.style.display = '';
      setBodyPlayerClass(true);
      if (!sameSong) {
        loadUrl(0, rec.currentTime || 0, !!rec.wasPlaying);
      }
      updatePlayButton();
    });
  }

  function hideMini(stopAudio) {
    wantPlayMini = false; miniGen++;
    safe(function () {
      if (mini) {
        if (stopAudio) { try { mini.audio.pause(); } catch (e) {} }
        if (mini.root.parentNode) mini.root.parentNode.removeChild(mini.root);
        mini = null;
      }
      current = null;
      setBodyPlayerClass(false);
    });
  }

  /* X: stop, forget the record, remove the pill, never resurrect it. */
  function closeMini() {
    closedByUser = true;
    removeRecord();
    hideMini(true);
  }

  function initMiniPlayer() {
    if (document.getElementById('player')) return; /* player pages: see below */
    var rec = readRecord();
    if (rec) showMini(rec);

    /* A song starting in another tab (record appears) shows the pill here;
       a Close in another tab (record removed) takes it away. */
    window.addEventListener('storage', function (ev) {
      safe(function () {
        if (!ev || ev.key !== NOWPLAY_KEY) return;
        if (closedByUser) return;
        if (!ev.newValue) { hideMini(true); return; }
        var next = readRecord();
        if (!next) return;
        if (mini && current && String(current.songId) === String(next.songId)) {
          return; /* same song: do not fight the other tab's position */
        }
        showMini(next);
      });
    });

    /* Keep the record fresh so the next page resumes seamlessly. */
    window.addEventListener('pagehide', function () { saveState(true); });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') saveState(true);
    });
  }

  /* ======================================================================
     Pages WITH #player: no second audio. Inject the MP3 logo badge so the
     existing player reads as the same floating pill, and track its
     visibility so the robot lifts clear of it.
     ====================================================================== */
  function initExistingPlayer() {
    var player = document.getElementById('player');
    if (!player) return false;
    safe(function () {
      if (!player.querySelector('.mnd-mp3-badge')) {
        var row = player.querySelector('.songrow') || player.querySelector('.player-in') || player;
        row.insertBefore(makeBadge(), row.firstChild);
      }
      var sync = function () { setBodyPlayerClass(!player.hidden); };
      sync();
      if (window.MutationObserver) {
        new MutationObserver(sync).observe(player, {
          attributes: true, attributeFilter: ['hidden']
        });
      }
    });
    return true;
  }

  /* ======================================================================
     Soft blur transitions
     ====================================================================== */
  function initTransitions() {
    var root = document.documentElement;
    /* Transitions must ALWAYS end clear: clear on animationend, on a
       timeout fallback, and on pageshow (bfcache back-restore would
       otherwise resurrect the mnd-leaving blur forever). */
    var clearTransitions = function () {
      root.classList.remove('mnd-enter');
      root.classList.remove('mnd-leaving');
    };
    document.addEventListener('animationend', function (ev) {
      if (ev && ev.animationName === 'mndEnter') clearTransitions();
    });
    window.addEventListener('pageshow', clearTransitions);
    /* Round 2: text is sharp immediately — no enter fade/blur at all.
       Leaving keeps only a very subtle blur and always clears. */
    clearTransitions();

    document.addEventListener('click', function (ev) {
      safe(function () {
        if (reducedMotion) return;
        if (ev.defaultPrevented) return;      /* page already handled it */
        if (ev.button !== 0) return;          /* left click / tap only */
        if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
        var node = ev.target;
        var link = (node && node.closest) ? node.closest('a[href]') : null;
        if (!link) return;
        if (link.hasAttribute('download')) return;
        var target = link.getAttribute('target');
        if (target && target !== '_self') return;
        if (link.hasAttribute('data-no-transition')) return;
        var href = link.getAttribute('href') || '';
        if (!href || href.charAt(0) === '#') return;
        if (/^(javascript:|mailto:|tel:|sms:)/i.test(href)) return;
        var url;
        try { url = new URL(link.href, window.location.href); } catch (e) { return; }
        if (url.origin !== window.location.origin) return;
        var isPage = /\.html?$/i.test(url.pathname) || url.pathname === '/';
        if (!isPage) return;
        if (url.pathname === window.location.pathname && url.search === window.location.search) {
          return; /* same page (hash jump): no transition */
        }
        ev.preventDefault();
        saveState(true); /* hand the song to the next page at this position */
        root.classList.add('mnd-leaving');
        window.setTimeout(function () {
          window.location.href = url.href;
        }, 220);
        /* If navigation is cancelled/blocked, never stay blurred. */
        window.setTimeout(clearTransitions, 1500);
      });
    });
  }

  /* ======================================================================
     Mockup shell: app header + right drawer + raised-center tab bar.
     Existing controls are MOVED, never replaced, so IDs and page handlers
     (menu toggle, Upgrade, chat created menu, sign out, language/theme)
     keep working. Account values come only from the existing session/user
     cache; unknown values render as an em dash, never mockup samples.
     ====================================================================== */
  var shellRefs = { creditValues: [], avatarInitials: [], drawerName: null,
    drawerSub: null, drawerAvatar: null, authRow: null };

  function pagePrefix() {
    return /\/Movai\.MusicGenerate\//.test(window.location.pathname) ? '../../' : '';
  }
  function pageHref(path) { return pagePrefix() + path; }
  function svgIcon(paths, viewBox) {
    return '<svg viewBox="' + (viewBox || '0 0 24 24') + '" fill="none" stroke="currentColor" ' +
      'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' +
      paths + '</svg>';
  }
  var ICONS = {
    wave: '<svg viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4"/></svg>',
    coin: '<svg viewBox="0 0 24 24" fill="none" stroke="#fbbf24" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 6v12M15.2 8.2c-.7-1-1.8-1.5-3.2-1.5-1.9 0-3.2 1-3.2 2.5 0 3.4 6.6 1.8 6.6 4.8 0 1.5-1.5 2.5-3.4 2.5-1.5 0-2.7-.6-3.4-1.7"/></svg>',
    menu: svgIcon('<path d="M4 7h16M4 12h16M4 17h10"/>'),
    close: svgIcon('<path d="M6 6l12 12M18 6L6 18"/>'),
    user: svgIcon('<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/>'),
    mv: svgIcon('<rect x="3" y="6" width="13" height="12" rx="3"/><path d="m16 10 5-3v10l-5-3"/>'),
    download: svgIcon('<path d="M12 3v12M7 10l5 5 5-5M4 21h16"/>'),
    api: svgIcon('<path d="m8 8-4 4 4 4M16 8l4 4-4 4"/>'),
    market: svgIcon('<path d="M4 10v10h16V10M3 6l1.5-3h15L21 6c0 2-1.5 3.5-3.5 3.5S14 8 14 6c0 2-1 3.5-2 3.5S10 8 10 6c0 2-1.5 3.5-3.5 3.5S3 8 3 6Z"/><path d="M9 20v-6h6v6"/>'),
    crown: svgIcon('<path d="m3 8 4 4 5-7 5 7 4-4-2 11H5L3 8Z"/><path d="M5 22h14"/>'),
    settings: svgIcon('<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M19.1 4.9 17 7M7 17l-2.1 2.1"/>'),
    help: svgIcon('<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.7 2.7 0 1 1 3.9 2.3c-.9.4-1.4 1-1.4 2.2"/><path d="M12 17h.01"/>'),
    signout: svgIcon('<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 8l-4 4 4 4M6 12h11"/>'),
    plus: svgIcon('<path d="M12 5v14M5 12h14"/>'),
    sun: svgIcon('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>'),
    moon: svgIcon('<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z"/>'),
    auto: svgIcon('<circle cx="12" cy="12" r="9"/><path d="M12 3v18"/><path d="M12 3a9 9 0 0 1 0 18Z" fill="currentColor" stroke="none"/>')
  };

  /* ===== Stay signed in until Log out is tapped (Oun 2026-12-22) =====
     Root cause of the constant sign-out: the session lived ONLY in
     localStorage, which iPhone Safari/PWA can evict, and nothing ever
     restored it. Now the session email is mirrored to a 10-year cookie
     + IndexedDB and restored from whichever survives, on every page.
     It is cleared ONLY when the user taps Log out / Sign Out himself
     (every sign-out handler also clears the cookie; see pages). */
  function sessCookieGet(){try{var m=document.cookie.match(/(?:^|;\s*)movai-session-persist=([^;]+)/);return m?decodeURIComponent(m[1]):''}catch(e){return ''}}
  function sessCookieSet(v){try{document.cookie='movai-session-persist='+encodeURIComponent(v)+'; Max-Age=315360000; Path=/; SameSite=Lax'+(location.protocol==='https:'?'; Secure':'')}catch(e){}}
  function sessIdb(op,val){return new Promise(function(res){try{var rq=indexedDB.open('movai-session-db',1);
    rq.onupgradeneeded=function(){try{rq.result.createObjectStore('kv')}catch(e){}};
    rq.onerror=function(){res(null)};
    rq.onsuccess=function(){try{var db=rq.result;var tx=db.transaction('kv',op==='get'?'readonly':'readwrite');var st=tx.objectStore('kv');
      var r=op==='get'?st.get('email'):op==='put'?st.put(val,'email'):st.delete('email');
      r.onsuccess=function(){res(r.result||null)};r.onerror=function(){res(null)};
      tx.oncomplete=function(){try{db.close()}catch(e){}}}catch(e){res(null)}};
  }catch(e){res(null)}})}
  window.movaiPersistSession=function(email){if(!email)return;sessCookieSet(email);sessIdb('put',email);
    try{if(navigator.storage&&navigator.storage.persist)navigator.storage.persist()}catch(e){}};
  window.movaiClearPersistedSession=function(){try{document.cookie='movai-session-persist=; Max-Age=0; Path=/; SameSite=Lax'}catch(e){}sessIdb('delete')};
  (function restoreSession(){
    var em='';try{em=(localStorage.getItem('movai-session')||'').trim()}catch(e){}
    if(em){window.movaiPersistSession(em);return}
    var ck=sessCookieGet();
    if(ck&&ck.indexOf('@')>0){try{localStorage.setItem('movai-session',ck)}catch(e){}return}
    sessIdb('get').then(function(v){if(v&&String(v).indexOf('@')>0){
      try{if(!(localStorage.getItem('movai-session')||'').trim())localStorage.setItem('movai-session',String(v))}catch(e){}
      sessCookieSet(String(v));}});
  })();

  function readAccount() {
    var email = '', user = null;
    try { email = (localStorage.getItem('movai-session') || '').trim(); } catch (e) {}
    try {
      var all = JSON.parse(localStorage.getItem('movai-users') || '{}') || {};
      if (email && all[email.toLowerCase()]) user = all[email.toLowerCase()];
    } catch (e) {}
    if (!user) {
      try {
        var one = JSON.parse(localStorage.getItem('movai-user') || 'null');
        if (one && (!email || !one.email || String(one.email).toLowerCase() === email.toLowerCase())) user = one;
      } catch (e) {}
    }
    if (user && user.email) email = String(user.email);
    var name = '';
    if (user) {
      name = String(user.name || '').trim() ||
        [user.firstName || '', user.lastName || ''].join(' ').trim();
    }
    if (!name && email) name = email.split('@')[0];
    var credits = user && isFinite(Number(user.songCredits)) ? Math.floor(Number(user.songCredits)) : null;
    var plan = user && user.songPlan ? String(user.songPlan) : '';
    plan = plan ? plan.charAt(0).toUpperCase() + plan.slice(1) : '';
    return { email: email, user: user, name: name, credits: credits, plan: plan };
  }

  /* Empty pill/badge/tag/chip elements (no text, no artwork) are hidden;
     the moment page JS fills one with real text it reappears. Runs on the
     same refresh tick as the account pill. */
  function sweepEmptyPills() {
    safe(function () {
      document.querySelectorAll(
        '.pill, .badge, .tag, .chip, .hdr-sec, [class*="pill"], [class*="badge"], ' +
        '.note, .hint, .status, .count, .chips, .menu-user, .buy-hint, ' +
        '.dl-note, .dl-status, .dl-err, #modeHint, #keyEmailLine, #buySummary'
      ).forEach(function (el) {
        var empty = !(el.textContent || '').trim() &&
          !el.querySelector('svg, img, input, select, textarea');
        el.classList.toggle('mnd-empty-hide', empty);
      });
    });
  }

  function refreshSubRowVisibility() {
    safe(function () {
      var extra = document.querySelector('.mnd-header-extra');
      if (!extra) return;
      var visible = extra.querySelectorAll(
        '.mnd-sub-left > *:not([hidden]):not(.mnd-legacy-hidden), ' +
        '.mnd-sub-right > *:not([hidden]):not(.mnd-legacy-hidden):not(#createdBtn)');
      var hasText = false;
      visible.forEach(function (el) {
        if ((el.textContent || '').trim() || el.querySelector('svg, img')) hasText = true;
      });
      extra.classList.toggle('mnd-extra-empty', !visible.length || !hasText);
    });
  }

  function refreshShellAccount() {
    safe(function () {
      refreshSubRowVisibility();
      var a = readAccount();
      /* Real balance when known; signed out = coin + Sign in (tap goes to
         Profile/sign-in); signed in but balance not cached yet = coin +
         Credits (tap opens Upgrade). Never a bare dash placeholder. */
      var creditText = a.credits !== null ? a.credits.toLocaleString('en-US')
        : (a.email ? 'Credits' : 'Sign in');
      shellRefs.creditValues.forEach(function (el) { el.textContent = creditText; });
      document.querySelectorAll('.mnd-credit-pill').forEach(function (el) {
        el.classList.toggle('is-signin', !a.email);
        el.setAttribute('aria-label', a.email ? 'Song Credits and Upgrade' : 'Sign in');
      });
      sweepEmptyPills();
      var initial = a.name ? a.name.trim().charAt(0).toUpperCase() : '';
      shellRefs.avatarInitials.forEach(function (el) {
        el.innerHTML = initial ? '' : ICONS.user;
        if (initial) el.textContent = initial;
      });
      if (shellRefs.drawerName) shellRefs.drawerName.textContent = a.email ? (a.name || a.email) : 'Sign in';
      if (shellRefs.drawerSub) {
        shellRefs.drawerSub.textContent = a.email
          ? ((a.plan ? a.plan + ' · ' : '') + (a.credits === null ? 'Song Credits' : creditText + ' credits'))
          : 'Your songs, credits and studio tools';
      }
      if (shellRefs.authRow) {
        var title = shellRefs.authRow.querySelector('.mnd-menu-title');
        var sub = shellRefs.authRow.querySelector('.mnd-menu-sub');
        if (title) title.textContent = a.email ? 'Sign Out' : 'Sign In';
        if (sub) sub.textContent = a.email ? ('Signed in as ' + (a.name || a.email)) : 'Sign in to your MovAi account';
        shellRefs.authRow.classList.toggle('is-danger', !!a.email);
      }
    });
  }

  function closeDrawer() {
    safe(function () {
      var menu = document.getElementById('menu');
      var veil = document.getElementById('menuVeil');
      var fab = document.getElementById('menuFab');
      if (menu) menu.classList.remove('open');
      if (veil) veil.classList.remove('open');
      if (document.body) document.body.classList.remove('drawer-open');
      if (fab) fab.setAttribute('aria-expanded', 'false');
    });
  }
  function toggleDrawer() {
    safe(function () {
      var menu = document.getElementById('menu');
      if (!menu) return;
      var open = !menu.classList.contains('open');
      menu.classList.toggle('open', open);
      var veil = document.getElementById('menuVeil');
      if (veil) veil.classList.toggle('open', open);
      if (document.body) document.body.classList.toggle('drawer-open', open);
      var fab = document.getElementById('menuFab');
      if (fab) fab.setAttribute('aria-expanded', open ? 'true' : 'false');
      refreshShellAccount();
    });
  }

  function openUpgrade(pkg) {
    var pane = document.getElementById('mndUpgradePane');
    if (pane) {
      pane.hidden = false;
      if (pane.tagName === 'DETAILS') pane.open = true;
      pane.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    if (pkg && pkg !== '1') {
      var pkgBtn = document.querySelector('.pkg-buy-btn[data-pkg="' + pkg + '"]');
      if (pkgBtn) { pkgBtn.click(); return; }
    }
    var btn = document.getElementById('upgradeBtn') || document.getElementById('nhCredit') ||
      document.getElementById('footerUpgradeBtn');
    if (btn) { btn.click(); return; }
    window.location.href = pageHref('index.html?upgrade=1');
  }

  function makeMenuRow(icon, tone, title, sub, action) {
    var row = document.createElement('button');
    row.type = 'button';
    row.className = 'mnd-menu-row';
    row.innerHTML = '<span class="mnd-menu-icon ' + (tone || '') + '">' + icon + '</span>' +
      '<span class="mnd-menu-copy"><span class="mnd-menu-title"></span>' +
      '<span class="mnd-menu-sub"></span></span><span class="mnd-chevron" aria-hidden="true">›</span>';
    row.querySelector('.mnd-menu-title').textContent = title;
    row.querySelector('.mnd-menu-sub').textContent = sub;
    row.addEventListener('click', function () { safe(action); });
    return row;
  }

  function initDrawer() {
    var menu = document.getElementById('menu');
    var veil = document.getElementById('menuVeil');
    if (!menu) {
      veil = document.createElement('div');
      veil.className = 'menu-veil';
      veil.id = 'menuVeil';
      menu = document.createElement('nav');
      menu.className = 'menu';
      menu.id = 'menu';
      menu.setAttribute('aria-label', 'Menu');
      document.body.appendChild(veil);
      document.body.appendChild(menu);
      veil.addEventListener('click', closeDrawer);
    }
    if (menu.querySelector('.mnd-drawer-head')) return;
    menu.classList.add('mnd-drawer');

    var contentRoot = menu;
    var existing = Array.prototype.slice.call(contentRoot.childNodes);
    var more = document.createElement('div');
    more.className = 'mnd-drawer-more';
    existing.forEach(function (node) {
      if (node.nodeType === 1 && node.classList.contains('rowline') &&
          node.querySelector('.wordmark')) {
        node.classList.add('mnd-legacy-drawer-head');
      }
      if (node.nodeType === 1 && (node.id === 'menuUser' || node.id === 'menuSignIn' ||
          node.id === 'menuSignOut')) {
        node.classList.add('mnd-legacy-hidden');
      }
      more.appendChild(node);
    });
    more.querySelectorAll('.rowline').forEach(function (node) {
      if (node.querySelector('.wordmark')) node.classList.add('mnd-legacy-drawer-head');
    });
    ['menuUser', 'menuSignIn', 'menuSignOut'].forEach(function (id) {
      var node = more.querySelector('#' + id);
      if (node) node.classList.add('mnd-legacy-hidden');
    });

    var head = document.createElement('div');
    head.className = 'mnd-drawer-head';
    head.innerHTML = '<span class="mnd-drawer-brand">Mov<span class="mnd-grad-text">Ai</span></span>';
    var closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'mnd-drawer-close';
    closeBtn.setAttribute('aria-label', 'Close menu');
    closeBtn.innerHTML = ICONS.close;
    closeBtn.addEventListener('click', closeDrawer);
    head.appendChild(closeBtn);

    var profile = document.createElement('a');
    profile.className = 'mnd-profile-card';
    profile.href = pageHref('movai-new-profile.html');
    profile.innerHTML = '<span class="mnd-avatar-ring" aria-hidden="true"><span class="mnd-avatar-initial"></span></span>' +
      '<span><span class="mnd-profile-name"></span><span class="mnd-profile-sub"></span></span>';
    shellRefs.drawerName = profile.querySelector('.mnd-profile-name');
    shellRefs.drawerSub = profile.querySelector('.mnd-profile-sub');
    shellRefs.avatarInitials.push(profile.querySelector('.mnd-avatar-initial'));

    var card = document.createElement('div');
    card.className = 'mnd-menu-card';
    card.appendChild(makeMenuRow(ICONS.mv, '', 'MV Maker', 'Karaoke videos from your songs', function () {
      var existingMv = menu.querySelector('[data-mv]');
      closeDrawer();
      if (existingMv) existingMv.click();
      else window.location.href = pageHref('movai-new-mv.html');
    }));
    card.appendChild(makeMenuRow(ICONS.download, 'mnd-tone-blue', 'Download', 'MP3s and stems, offline', function () {
      closeDrawer(); window.location.href = pageHref('movai-new-download.html');
    }));
    card.appendChild(makeMenuRow(ICONS.api, 'mnd-tone-coral', 'API', 'MovAi in your own app', function () {
      closeDrawer(); window.location.href = pageHref('movai-new-api.html');
    }));
    card.appendChild(makeMenuRow(ICONS.market, 'mnd-tone-teal', 'Marketplace', 'Buy and sell creator songs', function () {
      closeDrawer(); window.location.href = pageHref('market.html');
    }));
    card.appendChild(makeMenuRow(ICONS.crown, '', 'Upgrade', 'Plans and Song Credits', function () {
      closeDrawer(); openUpgrade();
    }));
    card.appendChild(makeMenuRow(ICONS.settings, 'mnd-tone-blue', 'Settings', 'Account, notifications, privacy', function () {
      var target = document.querySelector('.mnd-theme-block') || document.getElementById('themeSeg') || document.getElementById('langSeg') ||
        document.getElementById('mndSettings');
      if (target && menu.contains(target)) {
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      } else {
        closeDrawer(); window.location.href = pageHref('movai-new-profile.html#mndSettings');
      }
    }));
    card.appendChild(makeMenuRow(ICONS.help, 'mnd-tone-coral', 'Help & Support', 'Chat with the MovAi team', function () {
      closeDrawer(); window.location.href = pageHref('movai-new-chat.html');
    }));
    var authRow = makeMenuRow(ICONS.signout, 'mnd-tone-pink', 'Sign Out', '', function () {
      var a = readAccount();
      closeDrawer();
      if (!a.email) { window.location.href = pageHref('movai-new-profile.html'); return; }
      var out = document.getElementById('menuSignOut') || document.getElementById('signOutBtn');
      if (out) { out.click(); return; }
      try {
        localStorage.removeItem('movai-session');
        if(window.movaiClearPersistedSession)window.movaiClearPersistedSession();
        localStorage.removeItem('movai-session-at');
        localStorage.removeItem('movai-user');
      } catch (e) {}
      window.location.href = pageHref('movai-new-profile.html');
    });
    shellRefs.authRow = authRow;
    card.appendChild(authRow);

    contentRoot.appendChild(head);
    contentRoot.appendChild(profile);
    contentRoot.appendChild(card);
    contentRoot.appendChild(more);
  }

  function initHeader() {
    var header = document.getElementById('hdr') || document.querySelector('header');
    if (!header) {
      header = document.createElement('header');
      header.id = 'hdr';
      var main = document.querySelector('main');
      if (main && main.parentNode) main.parentNode.insertBefore(header, main);
      else document.body.insertBefore(header, document.body.firstChild);
    }
    if (header.querySelector('.mnd-header-main')) return;
    header.classList.add('mnd-app-header');

    var menuFab = document.getElementById('menuFab');
    /* DOUBLE-HEADER FIX: the old page header rows are dismantled, not
       stacked under the mockup header. Logo rows are hidden (the mockup
       brand replaces them); every real control is MOVED, never cloned,
       so IDs, i18n text updates and page handlers keep working:
         - back link + section title  -> one clean sub-row
         - Sign Out / header action links / created-items button /
           renewal pill (when the page unhides it) -> sub-row right
         - language / theme segments  -> drawer settings block
         - Upgrade button             -> hidden (credit pill opens it)
       Anything unrecognised that is interactive is kept in the sub-row;
       unrecognised non-interactive rows are hidden, not duplicated. */
    var subLeft = [], subRight = [], drawerSettings = [], legacyHidden = [];
    function classify(node) {
      if (!node || node.nodeType !== 1) return;
      if (node === menuFab) return;
      if (node.classList.contains('hdr-logo') || node.classList.contains('chat-logo')) {
        node.classList.add('mnd-legacy-hidden'); legacyHidden.push(node); return;
      }
      if (node.id === 'upgradeBtn') {
        node.classList.add('mnd-legacy-hidden'); legacyHidden.push(node); return;
      }
      if (node.id === 'langSeg' || node.id === 'themeSeg') { drawerSettings.push(node); return; }
      if (node.id === 'signOutBtn' || node.id === 'createdBtn' || node.id === 'renewBob') {
        subRight.push(node); return;
      }
      if (node.classList.contains('hdr-back')) { subLeft.push(node); return; }
      if (node.classList.contains('hdr-sec-name')) { subLeft.push(node); return; }
      if (node.classList.contains('hdr-sec')) {
        var name = node.querySelector('.hdr-sec-name');
        if (name) subLeft.push(name);
        else if ((node.textContent || '').trim()) subLeft.push(node);
        else { node.classList.add('mnd-legacy-hidden'); legacyHidden.push(node); }
        return;
      }
      if (node.classList.contains('hdr-row') || node.classList.contains('chat-hdr') ||
          node.classList.contains('hdr-right')) {
        Array.prototype.slice.call(node.childNodes).forEach(classify);
        node.classList.add('mnd-legacy-hidden'); legacyHidden.push(node);
        return;
      }
      if (/^(A|BUTTON|SELECT|INPUT)$/.test(node.tagName)) { subRight.push(node); return; }
      if (node.querySelector && node.querySelector('button, a, select, input')) {
        var inner = node.querySelectorAll('#langSeg, #themeSeg, #signOutBtn, #createdBtn, #renewBob, .hdr-back, .hdr-sec-name');
        if (inner.length) {
          inner.forEach(classify);
          node.classList.add('mnd-legacy-hidden'); legacyHidden.push(node);
        } else {
          subRight.push(node);
        }
        return;
      }
      node.classList.add('mnd-legacy-hidden'); legacyHidden.push(node);
    }
    Array.prototype.slice.call(header.childNodes).forEach(classify);
    /* Chat's created-items button may live outside the old header rows. */
    ['createdBtn'].forEach(function (id) {
      var node = document.getElementById(id);
      if (node && !header.contains(node) && subRight.indexOf(node) < 0) subRight.push(node);
    });

    var mainRow = document.createElement('div');
    mainRow.className = 'mnd-header-main';
    var brand = document.createElement('a');
    brand.className = 'mnd-brand';
    brand.href = pageHref('index.html');
    brand.setAttribute('aria-label', 'MovAi home');
    brand.innerHTML = '<span class="mnd-logo-tile" aria-hidden="true">' + ICONS.wave + '</span>' +
      '<span class="mnd-brand-text"><span class="mnd-wordmark">Mov<span class="mnd-ai">Ai</span></span>' +
      '<span class="mnd-brand-sub">AI MUSIC STUDIO</span></span>';

    var credit = document.createElement('button');
    credit.type = 'button';
    credit.className = 'mnd-credit-pill';
    credit.setAttribute('aria-label', 'Song Credits and Upgrade');
    credit.innerHTML = ICONS.coin + '<span class="mnd-credit-value">Sign in</span>';
    shellRefs.creditValues.push(credit.querySelector('.mnd-credit-value'));
    credit.addEventListener('click', function () {
      if (!readAccount().email) { window.location.href = pageHref('movai-new-profile.html'); return; }
      openUpgrade();
    });

    if (!menuFab) {
      menuFab = document.createElement('button');
      menuFab.type = 'button';
      menuFab.id = 'menuFab';
      menuFab.setAttribute('aria-label', 'Menu');
      menuFab.setAttribute('aria-expanded', 'false');
      menuFab.addEventListener('click', function (ev) { ev.stopPropagation(); toggleDrawer(); });
    }
    menuFab.classList.add('mnd-icon-btn');
    menuFab.innerHTML = ICONS.menu;
    menuFab.setAttribute('aria-label', 'Menu');

    var avatar = document.createElement('button');
    avatar.type = 'button';
    avatar.className = 'mnd-avatar-ring';
    avatar.setAttribute('aria-label', 'Profile');
    avatar.innerHTML = '<span class="mnd-avatar-initial"></span>';
    shellRefs.avatarInitials.push(avatar.querySelector('.mnd-avatar-initial'));
    avatar.addEventListener('click', function () {
      window.location.href = pageHref('movai-new-profile.html');
    });

    mainRow.appendChild(brand);
    mainRow.appendChild(credit);
    mainRow.appendChild(menuFab);
    mainRow.appendChild(avatar);

    /* Clean sub-row: back + page title left, page actions right.
       Only rendered when the page actually has such controls. */
    var extra = document.createElement('div');
    extra.className = 'mnd-header-extra';
    if (subLeft.length || subRight.length) {
      var left = document.createElement('div');
      left.className = 'mnd-sub-left';
      subLeft.forEach(function (node) { left.appendChild(node); });
      var right = document.createElement('div');
      right.className = 'mnd-sub-right';
      subRight.forEach(function (node) { right.appendChild(node); });
      extra.appendChild(left);
      extra.appendChild(right);
    }
    /* Hidden legacy nodes stay in the DOM (IDs/handlers intact). */
    legacyHidden.forEach(function (node) { extra.appendChild(node); });
    if (!subLeft.length && !subRight.length) extra.classList.add('mnd-extra-empty');

    /* Language / Day-Night-Auto segments move into the drawer, labelled,
       so they stay reachable without a second header row. */
    if (drawerSettings.length) {
      var menu = document.getElementById('menu');
      var more = menu && menu.querySelector('.mnd-drawer-more');
      if (more) {
        drawerSettings.forEach(function (seg) {
          var block = document.createElement('div');
          block.className = 'menu-set mnd-drawer-setting';
          var lbl = document.createElement('div');
          lbl.className = 'lbl';
          lbl.textContent = seg.id === 'langSeg' ? 'Language' : 'Theme';
          block.appendChild(lbl);
          block.appendChild(seg);
          more.appendChild(block);
        });
      } else {
        drawerSettings.forEach(function (seg) { extra.appendChild(seg); });
        extra.classList.remove('mnd-extra-empty');
      }
    }

    header.appendChild(mainRow);
    header.appendChild(extra);
  }

  function initTabBar() {
    var links = document.querySelectorAll(
      '.d4-tabbar a, .movai-tabbar a, .tabbar a, nav.tabbar a');
    links.forEach(function (link) {
      var href = (link.getAttribute('href') || '').toLowerCase();
      var label = (link.textContent || '').trim().toLowerCase();
      var kind = '';
      if (href.indexOf('musicgenerate') >= 0 || label === 'create') kind = 'create';
      else if (href.indexOf('movai-new-songs') >= 0 || label === 'songs') kind = 'songs';
      else if (href.indexOf('movai-new-chat') >= 0 || label === 'chat') kind = 'chat';
      else if (href.indexOf('movai-new-profile') >= 0 || label === 'profile') kind = 'profile';
      else if (href.indexOf('index.html') >= 0 || href === '/' || label === 'home') kind = 'home';
      if (!kind) return;
      link.classList.add('mnd-tab-' + kind);
      if (kind === 'create') {
        var labelEl = link.querySelector('span');
        link.innerHTML = ICONS.plus + '<span>' + (labelEl ? labelEl.textContent : 'Create') + '</span>';
        link.setAttribute('aria-label', 'Create');
      }
    });
  }

  function normalizeTitleText(text) {
    return String(text || '').replace(/\s+/g, ' ').trim().toLowerCase()
      .replace(/^[‹<]\s*/, '').replace(/\s*[›>]$/, '');
  }

  /* Title once: if the sub-header repeats the page H1/title, keep the
     in-page title (and the back button) and hide only the duplicate
     sub-header label. Nodes stay in the DOM; IDs/handlers untouched. */
  function dedupePageTitle() {
    safe(function () {
      var sub = document.querySelector('.mnd-sub-left .hdr-sec-name, .mnd-sub-left .hdr-sec');
      var main = document.querySelector('main');
      if (!main) return;
      var path = window.location.pathname;
      var subText = sub ? normalizeTitleText(sub.textContent) : '';
      var headings = main.querySelectorAll('h1, .page-title, .title');
      for (var i = 0; i < headings.length; i++) {
        var headText = normalizeTitleText(headings[i].textContent);
        if (!headText) continue;
        var dup = subText && (headText === subText ||
          headText.indexOf(subText) === 0 || subText.indexOf(headText) === 0);
        /* API: sub-row title ("MovAi API \u00b7 API Key") is the identity;
           the in-page H1 would repeat it, so it yields. */
        if (!dup && subText && /movai-new-api/.test(path) &&
            headings[i].tagName === 'H1') dup = true;
        if (dup) { headings[i].classList.add('mnd-duplicate-heading'); return; }
      }
    });
  }

  /* Round 3 sub-row: back + title | actions, never an orphan back in
     an empty bar. MV's back button lives in main; move it (handler
     intact) into the sub-row with the page title. Pages whose extra
     row has actions but no title get the title injected. */
  function initSubRow() {
    safe(function () {
      var header = document.querySelector('header.mnd-app-header');
      if (!header) return;
      var extra = header.querySelector('.mnd-header-extra');
      if (!extra) return;
      var left = extra.querySelector('.mnd-sub-left');
      var right = extra.querySelector('.mnd-sub-right');
      function ensureLeft() {
        if (!left) {
          left = document.createElement('div');
          left.className = 'mnd-sub-left';
          extra.insertBefore(left, extra.firstChild);
        }
        return left;
      }
      var mvBack = document.getElementById('mvBackBtn');
      if (mvBack && !extra.contains(mvBack)) ensureLeft().appendChild(mvBack);
      var hasBack = !!extra.querySelector('.hdr-back, #mvBackBtn');
      var titleEl = extra.querySelector('.hdr-sec-name, .hdr-sec, .mnd-sub-title');
      /* Hidden/duplicate actions are not actions: Home's hidden renew
         pill and Chat's duplicate Created button (hidden by page CSS,
         with the real Created card in main) must not build a mostly
         empty tagline/small pill bar or steal the in-page title. */
      var hasAction = !!(right && right.querySelector(
        'a:not([hidden]):not(#createdBtn), ' +
        'button:not([hidden]):not(#createdBtn)'));
      if ((hasBack || hasAction) && !titleEl) {
        var h1 = document.querySelector('main h1, main .title, main .d4-title');
        /* Never steal the hero headline into the sub-row (Home). */
        if (h1 && h1.closest && h1.closest('.mnd-hero')) h1 = null;
        var text = h1 ? (h1.textContent || '').replace(/\s+/g, ' ').trim() : '';
        if (!text) {
          text = (document.title || '').replace(/^MovAi\s*[\u2014-]\s*/, '').trim();
        }
        if (text) {
          var span = document.createElement('span');
          span.className = 'mnd-sub-title';
          span.textContent = text;
          ensureLeft().appendChild(span);
          if (h1) h1.classList.add('mnd-duplicate-heading');
        }
      }
      var visibleKids = extra.querySelectorAll(
        '.mnd-sub-left > *:not([hidden]):not(.mnd-legacy-hidden), ' +
        '.mnd-sub-right > *:not([hidden]):not(.mnd-legacy-hidden):not(#createdBtn)');
      if (visibleKids.length) extra.classList.remove('mnd-extra-empty');
      else extra.classList.add('mnd-extra-empty');
    });
  }

  /* ================= Day / Night / Auto theme =================
     One clear toggle on every page: header pill (icon + label, tap
     cycles) + segmented Day/Night/Auto at the TOP of the drawer.
     Persists in the existing "movai-theme" key (day/night/auto);
     Auto follows the system and updates live. Existing page theme
     segments are clicked through so page logic/i18n still runs, and
     kept in sync; their duplicate drawer block is hidden. */
  var THEME_MODES = [
    { val: 'day', label: 'Day', icon: 'sun' },
    { val: 'night', label: 'Night', icon: 'moon' },
    { val: 'auto', label: 'Auto', icon: 'auto' }
  ];
  function themeMode() {
    var v = '';
    try { v = localStorage.getItem('movai-theme') || ''; } catch (e) {}
    return (v === 'day' || v === 'night' || v === 'auto') ? v : 'night';
  }
  function applyThemeMode(mode, persist) {
    if (persist) { try { localStorage.setItem('movai-theme', mode); } catch (e) {} }
    var dark = mode === 'night' ||
      (mode === 'auto' && window.matchMedia &&
       window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    syncThemeUI(mode);
  }
  function setThemeMode(mode) {
    var segBtn = document.querySelector(
      '#themeSeg button[data-theme-val="' + mode + '"]');
    if (segBtn) {
      segBtn.click(); /* page setTheme: storage + data-theme + i18n */
      window.setTimeout(function () { syncThemeUI(themeMode()); }, 60);
    } else {
      applyThemeMode(mode, true);
    }
  }
  function syncThemeUI(mode) {
    mode = mode || themeMode();
    var meta = THEME_MODES.filter(function (m) { return m.val === mode; })[0] || THEME_MODES[1];
    document.querySelectorAll('.mnd-theme-btn').forEach(function (btn) {
      btn.innerHTML = ICONS[meta.icon] +
        '<span class="mnd-theme-label">' + meta.label + '</span>';
      btn.setAttribute('aria-label', 'Theme: ' + meta.label + '. Tap to change');
      btn.setAttribute('title', 'Theme: ' + meta.label);
    });
    document.querySelectorAll('.mnd-theme-seg button').forEach(function (btn) {
      var on = btn.getAttribute('data-mnd-theme') === mode;
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    document.querySelectorAll('#themeSeg button[data-theme-val]').forEach(function (btn) {
      btn.classList.toggle('on', btn.getAttribute('data-theme-val') === mode);
    });
  }
  function initTheme() {
    safe(function () {
      /* Header pill, before the menu button. */
      var mainRow = document.querySelector('.mnd-header-main');
      if (mainRow && !mainRow.querySelector('.mnd-theme-btn')) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'mnd-theme-btn';
        btn.addEventListener('click', function () {
          var order = ['day', 'night', 'auto'];
          var next = order[(order.indexOf(themeMode()) + 1) % order.length];
          setThemeMode(next);
        });
        var menuFab = mainRow.querySelector('#menuFab');
        if (menuFab) mainRow.insertBefore(btn, menuFab);
        else mainRow.appendChild(btn);
      }
      /* Segmented control at the top of the drawer. */
      var menu = document.getElementById('menu');
      if (menu && !menu.querySelector('.mnd-theme-block')) {
        var block = document.createElement('div');
        block.className = 'mnd-theme-block';
        block.innerHTML = '<div class="mnd-theme-lbl">Theme</div>';
        var seg = document.createElement('div');
        seg.className = 'mnd-theme-seg';
        seg.setAttribute('role', 'group');
        seg.setAttribute('aria-label', 'Theme');
        THEME_MODES.forEach(function (m) {
          var b = document.createElement('button');
          b.type = 'button';
          b.setAttribute('data-mnd-theme', m.val);
          b.innerHTML = ICONS[m.icon] + '<span>' + m.label + '</span>';
          b.addEventListener('click', function () { setThemeMode(m.val); });
          seg.appendChild(b);
        });
        block.appendChild(seg);
        var head = menu.querySelector('.mnd-drawer-head');
        if (head && head.nextSibling) menu.insertBefore(block, head.nextSibling);
        else menu.insertBefore(block, menu.firstChild);
      }
      /* Hide the duplicate legacy theme block in drawer settings
         (nodes/handlers stay; our seg clicks through to them). */
      document.querySelectorAll('.mnd-drawer-setting').forEach(function (blk) {
        if (blk.querySelector('#themeSeg')) blk.classList.add('mnd-legacy-theme-block');
      });
      syncThemeUI(themeMode());
      if (window.matchMedia) {
        var mq = window.matchMedia('(prefers-color-scheme: dark)');
        var onChange = function () {
          if (themeMode() === 'auto') applyThemeMode('auto', false);
        };
        if (mq.addEventListener) mq.addEventListener('change', onChange);
        else if (mq.addListener) mq.addListener(onChange);
      }
      window.addEventListener('storage', function (ev) {
        if (ev.key === 'movai-theme') applyThemeMode(themeMode(), false);
      });
    });
  }

  /* Composed footer: settles at the bottom of short pages instead of
     a dead dark half; real navigation, no invented content. */
  function initPageFooter() {
    safe(function () {
      var main = document.querySelector('main');
      if (!main || main.querySelector('.mnd-page-footer')) return;
      if (main.querySelector('#siteFooter')) return; /* Home has its own */
      var host = main;
      var foot = document.createElement('footer');
      foot.className = 'mnd-page-footer';
      foot.innerHTML =
        '<span class="mnd-foot-brand">Mov<span class="mnd-grad-text">Ai</span></span>' +
        '<a href="' + pageHref('index.html') + '">Home</a>' +
        '<a href="' + pageHref('Movai.MusicGenerate/kh/index.html') + '">Create</a>' +
        '<a href="' + pageHref('movai-new-songs.html') + '">My Songs</a>' +
        '<a href="' + pageHref('movai-new-chat.html') + '">AI Chat</a>' +
        '<a href="' + pageHref('movai-new-profile.html') + '">Profile</a>' +
        '<span class="mnd-foot-note">MovAi AI Music Studio \u2014 turn an idea into a finished song.</span>';
      host.appendChild(foot);
    });
  }

  /* Same chat FAB placement on every page. Pages that already ship one
     keep their node/handler; missing pages (API/MV/Chat) get the same
     button wired to Chat. Shared CSS owns position/visibility. */
  function ensureChatFab() {
    safe(function () {
      var fab = document.getElementById('chatFab') || document.querySelector('.chat-fab');
      if (!fab) {
        fab = document.createElement('button');
        fab.type = 'button';
        fab.id = 'chatFab';
        fab.className = 'chat-fab';
        fab.setAttribute('aria-label', 'AI Chat');
        fab.innerHTML = svgIcon('<path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/>');
        fab.addEventListener('click', function () {
          window.location.href = pageHref('movai-new-chat.html');
        });
        document.body.appendChild(fab);
      }
      fab.classList.add('in');
      fab.classList.remove('out');
    });
  }

  /* Round 5 column geometry: measure the ACTUAL main column (its width
     and side padding differ by page/device) and publish the gutter
     positions shared CSS uses for robot/FAB/player/composer/sub-bar.
     Fixed controls therefore sit fully inside the column gutter on
     tablet/computer and never cover card text or thumbnails, instead
     of floating in the margins from a fixed assumed column width. */
  function updateColumnGeometry() {
    safe(function () {
      var main = document.querySelector('main');
      if (!main || !document.documentElement) return;
      var rect = main.getBoundingClientRect();
      var style = window.getComputedStyle ? window.getComputedStyle(main) : null;
      var padLeft = style ? (parseFloat(style.paddingLeft) || 0) : 0;
      var padRight = style ? (parseFloat(style.paddingRight) || 0) : 0;
      var vw = Math.round((window.visualViewport && window.visualViewport.width) ||
        window.innerWidth || document.documentElement.clientWidth || rect.width);
      var header = document.querySelector('header.mnd-app-header');
      var headerStyle = header && window.getComputedStyle ?
        window.getComputedStyle(header) : null;
      var headerPadLeft = headerStyle ?
        (parseFloat(headerStyle.paddingLeft) || 0) : 0;
      var inset = vw >= 1100 ? 20 : 16;
      var innerLeft = rect.left + padLeft;
      var innerRight = vw - (rect.right - padRight);
      var rootStyle = document.documentElement.style;
      rootStyle.setProperty('--mnd-col-left', Math.round(rect.left) + 'px');
      rootStyle.setProperty('--mnd-col-right', Math.round(vw - rect.right) + 'px');
      rootStyle.setProperty('--mnd-col-inner-left', Math.round(innerLeft) + 'px');
      rootStyle.setProperty('--mnd-col-inner-right', Math.round(innerRight) + 'px');
      rootStyle.setProperty('--mnd-robot-left', Math.round(rect.left + inset) + 'px');
      rootStyle.setProperty('--mnd-fab-right', Math.round((vw - rect.right) + inset) + 'px');
      rootStyle.setProperty('--mnd-sub-offset',
        Math.max(0, Math.round(innerLeft - headerPadLeft)) + 'px');
      if (document.body) document.body.classList.add('mnd-geometry-ready');
    });
  }
  function initColumnGeometry() {
    safe(function () {
      var raf = 0;
      function schedule() {
        if (raf) return;
        raf = window.requestAnimationFrame(function () {
          raf = 0;
          updateColumnGeometry();
        });
      }
      updateColumnGeometry();
      window.addEventListener('resize', schedule);
      window.addEventListener('orientationchange', function () {
        schedule();
        window.setTimeout(updateColumnGeometry, 160);
        window.setTimeout(updateColumnGeometry, 450);
      });
      window.addEventListener('movai:devicechange', schedule);
      window.addEventListener('load', schedule);
      if (window.visualViewport && window.visualViewport.addEventListener) {
        window.visualViewport.addEventListener('resize', schedule);
      }
      if (window.ResizeObserver) {
        var main = document.querySelector('main');
        if (main) new ResizeObserver(schedule).observe(main);
      }
      window.setTimeout(updateColumnGeometry, 0);
      window.setTimeout(updateColumnGeometry, 350);
    });
  }

  function initShell() {
    /* Repair the known broken Marketplace target everywhere it appears. */
    document.querySelectorAll('a[href$="movai-new-market.html"]').forEach(function (a) {
      a.setAttribute('href', pageHref('market.html'));
    });
    initDrawer();
    initHeader();
    initTabBar();
    initSubRow();
    dedupePageTitle();
    initTheme();
    initPageFooter();
    ensureChatFab();
    initColumnGeometry();
    refreshShellAccount();
    safe(function () {
      if (!window.MutationObserver || !document.body) return;
      var pending = false;
      new MutationObserver(function (muts) {
        var relevant = muts.some(function (m) {
          var t = m.target;
          return t && t.nodeType === 1 && t.closest &&
            t.closest('.pill, .badge, .tag, .chip, .hdr-sec, [class*="pill"], [class*="badge"], .note, .hint, .status, .count, .chips, #renewBob, #signOutBtn');
        });
        if (!relevant || pending) return;
        pending = true;
        window.setTimeout(function () { pending = false; sweepEmptyPills(); refreshSubRowVisibility(); }, 120);
      }).observe(document.body, { subtree: true, childList: true, characterData: true });
    });
    window.addEventListener('storage', refreshShellAccount);
    window.addEventListener('focus', refreshShellAccount);
    window.setInterval(refreshShellAccount, 2500);

    /* Profile Buy Credits card uses the real KHQR/USDT package flow on Home. */
    document.addEventListener('click', function (ev) {
      var buy = ev.target && ev.target.closest ? ev.target.closest('#buyCreditBtn.mnd-action-card') : null;
      var choose = ev.target && ev.target.closest ? ev.target.closest('.pkg-buy') : null;
      if (!buy && !choose) return;
      var pkg = '1';
      if (choose) {
        var card = choose.closest('.pkg-card');
        var name = card && card.querySelector('.pkg-name');
        if (name) pkg = name.textContent.trim().toLowerCase();
      }
      ev.preventDefault();
      ev.stopPropagation();
      window.location.href = pageHref('index.html?upgrade=' + encodeURIComponent(pkg));
    }, true);

    var upgradeMatch = window.location.search.match(/[?&]upgrade=([a-z]+|1)(?:&|$)/);
    if (upgradeMatch) {
      window.setTimeout(function () { openUpgrade(upgradeMatch[1]); }, 650);
    }
  }

  /* ---------------- boot (idempotent, DOM-ready safe) ---------------- */
  function boot() {
    safe(initShell);
    safe(initTransitions);
    safe(function () {
      if (!initExistingPlayer()) initMiniPlayer();
    });
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
