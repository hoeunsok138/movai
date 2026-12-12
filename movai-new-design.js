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

  function tryPlay() {
    if (!mini) return;
    safe(function () {
      var p = mini.audio.play();
      if (p && typeof p.catch === 'function') {
        /* Autoplay refused: stay visible in the paused state; one tap plays. */
        p.catch(function () { updatePlayButton(); });
      }
    });
  }

  function loadUrl(index, seekTo, autoplay) {
    if (!mini || !current) return;
    urlIndex = index;
    pendingSeek = (typeof seekTo === 'number' && seekTo > 0) ? seekTo : null;
    safe(function () {
      mini.audio.src = current.urls[index];
      mini.audio.load();
      if (autoplay) tryPlay();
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
          tryPlay();
        } else {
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
    audio.addEventListener('error', function () {
      safe(function () {
        if (!current) return;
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
    if (!reducedMotion) {
      safe(function () {
        root.classList.add('mnd-enter');
        window.setTimeout(function () { root.classList.remove('mnd-enter'); }, 550);
      });
    }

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
      });
    });
  }

  /* ---------------- boot (idempotent, DOM-ready safe) ---------------- */
  function boot() {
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
