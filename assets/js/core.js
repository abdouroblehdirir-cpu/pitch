/* PITCH — shared chrome, i18n, animated background, auto-refresh, helpers */
(function () {
  'use strict';
  var P = window.PITCH = window.PITCH || {};
  var STORE_LANG = 'pitch_lang', STORE_AUTO = 'pitch_auto';
  var REFRESH_SEC = 30 * 60;

  /* ---------- language ---------- */
  var saved = null;
  try { saved = localStorage.getItem(STORE_LANG); } catch (e) {}
  P.lang = saved || ((navigator.language || 'en').toLowerCase().indexOf('fr') === 0 ? 'fr' : 'en');

  P.t = function (key, vars) {
    var d = (window.I18N || {})[P.lang] || (window.I18N || {}).en || {};
    var s = (d[key] !== undefined ? d[key] : ((window.I18N || {}).en || {})[key]);
    if (s === undefined) s = key;
    if (vars) { for (var k in vars) { if (Object.prototype.hasOwnProperty.call(vars, k)) s = s.split('{' + k + '}').join(String(vars[k])); } }
    return s;
  };
  P.esc = function (s) { return String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]; }); };
  P.pct = function (x, d) { return (x === null || x === undefined || isNaN(x)) ? '—' : (x * 100).toFixed(d === undefined ? 1 : d) + '%'; };
  P.num = function (x, d) { return (x === null || x === undefined || isNaN(x)) ? '—' : Number(x).toFixed(d === undefined ? 2 : d); };
  P.signed = function (x, d) { if (x === null || x === undefined || isNaN(x)) return '—'; var v = Number(x) * 100; return (v >= 0 ? '+' : '') + v.toFixed(d === undefined ? 1 : d) + '%'; };
  P.int = function (n) { return (n === null || n === undefined) ? '—' : Number(n).toLocaleString(P.lang === 'fr' ? 'fr-FR' : 'en-GB'); };
  P.locale = function () { return P.lang === 'fr' ? 'fr-FR' : 'en-GB'; };
  P.fmtClock = function (date) {
    try { return date.toLocaleTimeString(P.locale(), { timeZone: 'Africa/Nairobi', hour: '2-digit', minute: '2-digit', hour12: false }); } catch (e) { return '--:--'; }
  };
  P.fmtTime = function (iso) { return P.fmtClock(new Date(iso)); };
  P.fmtDate = function (dstr, opts) {
    try {
      var o = opts || { weekday: 'short', day: '2-digit', month: 'short' };
      o.timeZone = 'Africa/Nairobi';
      return new Date(dstr + 'T12:00:00+03:00').toLocaleDateString(P.locale(), o);
    } catch (e) { return dstr; }
  };
  P.fmtDateTime = function (iso) {
    try { return new Date(iso).toLocaleString(P.locale(), { timeZone: 'Africa/Nairobi', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }) + ' EAT'; } catch (e) { return iso; }
  };
  P.eatDate = function (iso) {
    var d = new Date(new Date(iso).getTime() + 3 * 3600 * 1000);
    return d.toISOString().slice(0, 10);
  };
  P.eatHour = function (iso) {
    var d = new Date(new Date(iso).getTime() + 3 * 3600 * 1000);
    return d.getUTCHours() + d.getUTCMinutes() / 60;
  };

  /* ---------- i18n binding ---------- */
  function applyI18n() {
    document.documentElement.lang = P.lang;
    document.documentElement.setAttribute('data-lang', P.lang);
    var els = document.querySelectorAll('[data-i18n]');
    for (var i = 0; i < els.length; i++) {
      var k = els[i].getAttribute('data-i18n');
      if (k) els[i].textContent = P.t(k);
    }
    var ar = document.querySelectorAll('[data-i18n-aria]');
    for (var j = 0; j < ar.length; j++) ar[j].setAttribute('aria-label', P.t(ar[j].getAttribute('data-i18n-aria')));
    var ph = document.querySelectorAll('[data-i18n-ph]');
    for (var m = 0; m < ph.length; m++) ph[m].setAttribute('placeholder', P.t(ph[m].getAttribute('data-i18n-ph')));
    P.langHandlers.forEach(function (fn) { try { fn(); } catch (e) { console.error(e); } });
  }
  P.langHandlers = [];
  P.onLang = function (fn) { P.langHandlers.push(fn); };
  P.refreshHandlers = [];
  P.onRefresh = function (fn) { P.refreshHandlers.push(fn); };
  P.setLang = function (lang) {
    P.lang = (lang === 'fr') ? 'fr' : 'en';
    try { localStorage.setItem(STORE_LANG, P.lang); } catch (e) {}
    applyI18n();
  };
  P.applyI18n = applyI18n;

  /* ---------- data ---------- */
  P.loadJSON = function (path) {
    var sep = path.indexOf('?') >= 0 ? '&' : '?';
    return fetch(path + sep + 'v=' + Date.now(), { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error(path + ' → HTTP ' + r.status);
      return r.json();
    });
  };
  P.index = null;
  P.loadIndex = function () {
    return P.loadJSON('data/index.json').then(function (idx) {
      P.index = idx;
      P.setGenerated(idx.generated);
      P.setTickerFromIndex(idx);
      return idx;
    });
  };

  /* ---------- market labels ---------- */
  P.marketLabel = function (key) {
    var i = key.indexOf('_'); if (i < 0) return key;
    var mk = key.slice(0, i), sel = key.slice(i + 1);
    var T = P.t;
    if (mk === '1x2') return { H: T('m.home'), D: T('m.draw'), A: T('m.away') }[sel] || key;
    if (mk === 'dc') return { '1X': T('m.homeOrDraw'), '12': T('m.homeOrAway'), 'X2': T('m.drawOrAway') }[sel] || key;
    if (mk === 'dnb') return (sel === 'H' ? T('m.home') : T('m.away')) + ' · ' + T('m.dnb');
    if (mk === 'ou') return (sel.charAt(0) === 'O' ? T('m.over') : T('m.under')) + ' ' + sel.slice(1);
    if (mk === 'btts') return T('m.btts') + ': ' + (sel === 'Y' ? T('common.yes') : T('common.no'));
    if (mk === 'tth') return T('m.homeTeam') + ' ' + (sel.charAt(0) === 'O' ? T('m.over') : T('m.under')) + ' ' + sel.slice(1);
    if (mk === 'tta') return T('m.awayTeam') + ' ' + (sel.charAt(0) === 'O' ? T('m.over') : T('m.under')) + ' ' + sel.slice(1);
    if (mk === 'cs') return T('m.cscore') + ' ' + sel;
    if (mk === 'csy') return T('m.cleanSheet') + ': ' + (sel === 'H' ? T('m.homeTeam') : T('m.awayTeam'));
    if (mk === 'ht') return T('m.halftime') + ': ' + { H: T('m.home'), D: T('m.draw'), A: T('m.away') }[sel];
    if (mk === 'htou') return T('m.halftime') + ' ' + (sel.charAt(0) === 'O' ? T('m.over') : T('m.under')) + ' ' + sel.slice(1);
    if (mk === 'par') return T('m.parity') + ': ' + (sel === 'E' ? T('m.even') : T('m.odd'));
    return key;
  };
  P.groupOf = function (key) {
    var i = key.indexOf('_'); if (i < 0) return key;
    var mk = key.slice(0, i), sel = key.slice(i + 1);
    if (mk === 'ou' || mk === 'tth' || mk === 'tta' || mk === 'htou') return mk + '_' + sel.slice(1);
    return mk;
  };
  P.groupLabel = function (g) {
    var T = P.t;
    if (g === '1x2') return T('m.result');
    if (g === 'dc') return T('m.dc');
    if (g === 'dnb') return T('m.dnbG');
    if (g === 'btts') return T('m.bttsG');
    if (g === 'cs') return T('m.cs');
    if (g === 'csy') return T('m.csy');
    if (g === 'ht') return T('m.ht');
    if (g === 'par') return T('m.par');
    var i = g.indexOf('_'); if (i < 0) return g;
    var mk = g.slice(0, i), line = g.slice(i + 1);
    if (mk === 'ou') return T('m.ou') + ' ' + line;
    if (mk === 'tth') return T('m.tth') + ' ' + line;
    if (mk === 'tta') return T('m.tta') + ' ' + line;
    if (mk === 'htou') return T('m.htou') + ' ' + line;
    return g;
  };

  /* ---------- visual helpers ---------- */
  P.bar = function (p, w, cls) {
    w = w || 10;
    var k = Math.max(0, Math.min(w, Math.round((Number(p) || 0) * w)));
    return '<span class="bar ' + (cls || '') + '" aria-hidden="true">' + new Array(k + 1).join('█') + '<span class="empty">' + new Array(w - k + 1).join('░') + '</span></span>';
  };
  P.probClass = function (p) { return p >= 0.85 ? '' : (p >= 0.68 ? 'mid' : 'low'); };
  P.prob = function (p, w) {
    return '<span class="prob-wrap"><span class="prob-num ' + P.probClass(p) + '">' + P.pct(p) + '</span>' + P.bar(p, w || 8, p >= 0.85 ? '' : (p >= 0.68 ? 'amber' : 'cyan')) + '</span>';
  };
  P.marketHTML = function (mk, pickKey) {
    var cats = [
      { t: 'common.drawer.result', keys: ['1x2', 'dc', 'dnb'] },
      { t: 'common.drawer.goals', keys: ['ou', 'btts', 'tth', 'tta'] },
      { t: 'common.drawer.score', keys: ['cs'] },
      { t: 'common.drawer.ht', keys: ['ht', 'htou', 'par', 'csy'] }
    ];
    var byMk = {}, groups = {};
    (mk || []).forEach(function (kv) {
      var k = kv[0], p = kv[1], m = k.split('_')[0];
      (byMk[m] = byMk[m] || []).push([k, p]);
      var g = P.groupOf(k);
      if (!groups[g] || p > groups[g]) groups[g] = p;
    });
    var html = '';
    cats.forEach(function (cat) {
      var rows = [];
      cat.keys.forEach(function (m) {
        var arr = byMk[m] || [];
        if (m === 'cs') arr = arr.slice().sort(function (a, b) { return b[1] - a[1]; });
        else if (m === 'ou' || m === 'tth' || m === 'tta' || m === 'htou') {
          arr = arr.slice().sort(function (a, b) {
            var sa = a[0].split('_')[1], sb = b[0].split('_')[1];
            var la = parseFloat(sa.slice(1)), lb = parseFloat(sb.slice(1));
            if (la !== lb) return la - lb;
            return sa.charAt(0) === 'O' ? -1 : 1;
          });
        }
        arr.forEach(function (kv) {
          var k = kv[0], p = kv[1], fav = (groups[P.groupOf(k)] === p);
          rows.push('<div class="mk-row' + (fav ? ' fav' : '') + '">' +
            '<span class="mk-name">' + P.esc(P.marketLabel(k)) + (k === pickKey ? ' <span class="tag lime">★</span>' : '') + '</span>' +
            '<span class="mk-p">' + P.pct(p) + '</span>' +
            P.bar(p, 8, fav ? '' : 'cyan') + '</div>');
        });
      });
      if (rows.length) html += '<div class="mb-cat"><h4>' + P.esc(P.t(cat.t)) + '</h4><div class="mk-grid">' + rows.join('') + '</div></div>';
    });
    return html;
  };
  P.reveal = function (root) {
    var els = (root || document).querySelectorAll('.rv:not(.in)');
    if (!('IntersectionObserver' in window) || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      for (var i = 0; i < els.length; i++) els[i].classList.add('in');
      return;
    }
    if (!P._io) {
      P._io = new IntersectionObserver(function (entries) {
        entries.forEach(function (en) { if (en.isIntersecting) { en.target.classList.add('in'); P._io.unobserve(en.target); } });
      }, { rootMargin: '0px 0px -6% 0px', threshold: 0.04 });
    }
    for (var j = 0; j < els.length; j++) P._io.observe(els[j]);
  };
  P.countUp = function (el, to, opts) {
    opts = opts || {};
    var dec = opts.decimals || 0, suffix = opts.suffix || '', prefix = opts.prefix || '';
    var fmt = function (v) { return prefix + (dec ? Number(v).toFixed(dec) : Math.round(v).toLocaleString(P.locale())) + suffix; };
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches || to === null || to === undefined || isNaN(to)) { el.textContent = (to === null || to === undefined || isNaN(to)) ? '—' : fmt(to); return; }
    var start = null, dur = 900, from = 0;
    function step(ts) {
      if (!start) start = ts;
      var t = Math.min(1, (ts - start) / dur), e = 1 - Math.pow(1 - t, 3);
      el.textContent = fmt(from + (to - from) * e);
      if (t < 1) requestAnimationFrame(step); else el.textContent = fmt(to);
    }
    requestAnimationFrame(step);
  };

  /* ---------- header / footer ---------- */
  function headerHTML(page) {
    return '<header class="hdr" id="siteTop">' +
      '<a class="brand" href="index.html">' +
        '<span class="brand-logo" aria-hidden="true">⚽</span>' +
        '<span class="brand-txt"><span class="brand-name">PITCH</span><span class="brand-sub" data-i18n="brand.sub"></span></span>' +
      '</a>' +
      '<nav class="nav" data-i18n-aria="nav.main">' +
        '<a class="nav-a' + (page === 'home' ? ' on' : '') + '" href="index.html" data-i18n="nav.home"' + (page === 'home' ? ' aria-current="page"' : '') + '></a>' +
        '<a class="nav-a' + (page === 'predict' ? ' on' : '') + '" href="prediction-center.html" data-i18n="nav.predict"' + (page === 'predict' ? ' aria-current="page"' : '') + '></a>' +
        '<a class="nav-a' + (page === 'perf' ? ' on' : '') + '" href="performance.html" data-i18n="nav.perf"' + (page === 'perf' ? ' aria-current="page"' : '') + '></a>' +
      '</nav>' +
      '<div class="hdr-right">' +
        '<button class="lang" id="langBtn" type="button" data-i18n-aria="hdr.lang"><span class="lang-en">EN</span><span class="lang-fr">FR</span></button>' +
        '<span class="clock" id="eatClock" title="East Africa Time · UTC+3"><span class="clock-dot" aria-hidden="true"></span><span id="clockTxt">--:--:--</span><b data-i18n="hdr.eat"></b></span>' +
        '<span class="fresh" id="fresh" role="status"><i class="pulse" aria-hidden="true"></i><span id="freshTxt" data-i18n="common.loading"></span></span>' +
      '</div>' +
    '</header>';
  }
  function footerHTML() {
    return '<footer class="ftr">' +
      '<div class="ticker" aria-hidden="true"><div class="ticker-track" id="tickerTrack"></div></div>' +
      '<div class="ftr-row">' +
        '<span class="ftr-note" data-i18n="footer.tagline"></span>' +
        '<label class="switch"><input type="checkbox" id="autoRef"><span class="switch-ui" aria-hidden="true"></span><span data-i18n="footer.refresh"></span> <b id="refCd" class="cd">30:00</b></label>' +
        '<button class="btn tiny" id="toTop" type="button" data-i18n="footer.top"></button>' +
      '</div>' +
      '<div class="ftr-adv" data-i18n="footer.advice"></div>' +
    '</footer>';
  }
  function initChrome(page) {
    var top = document.getElementById('chrome-top'), bot = document.getElementById('chrome-bottom');
    if (top) top.innerHTML = headerHTML(page);
    if (bot) bot.innerHTML = footerHTML();
    var langBtn = document.getElementById('langBtn');
    if (langBtn) langBtn.addEventListener('click', function () { P.setLang(P.lang === 'en' ? 'fr' : 'en'); });
    var toTop = document.getElementById('toTop');
    if (toTop) toTop.addEventListener('click', function () { window.scrollTo({ top: 0, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); });
    initClock();
    initAutoRefresh();
    initFreshness();
  }

  /* ---------- EAT clock ---------- */
  function initClock() {
    var el = document.getElementById('clockTxt');
    if (!el) return;
    function tick() {
      try {
        el.textContent = new Date().toLocaleTimeString('en-GB', { timeZone: 'Africa/Nairobi', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
      } catch (e) { el.textContent = '--:--:--'; }
    }
    tick();
    setInterval(tick, 1000);
  }

  /* ---------- freshness badge ---------- */
  P.generatedAt = null;
  P.setGenerated = function (iso) {
    P.generatedAt = iso ? new Date(iso) : null;
    updateFresh();
  };
  function updateFresh() {
    var box = document.getElementById('fresh'), txt = document.getElementById('freshTxt');
    if (!box || !txt) return;
    if (!P.generatedAt || isNaN(P.generatedAt.getTime())) {
      box.classList.add('stale');
      txt.textContent = P.t('hdr.stale');
      return;
    }
    var mins = Math.max(0, Math.floor((Date.now() - P.generatedAt.getTime()) / 60000));
    if (mins > 45) {
      box.classList.add('stale');
      txt.textContent = P.t('hdr.stale') + ' · ' + P.fmtDateTime(P.generatedAt.toISOString());
    } else {
      box.classList.remove('stale');
      txt.textContent = P.t('hdr.fresh') + ' ' + (mins < 1 ? P.t('hdr.now') : mins + ' min ' + P.t('hdr.ago'));
    }
  }
  function initFreshness() {
    updateFresh();
    setInterval(updateFresh, 20000);
    P.langHandlers.push(updateFresh);
  }

  /* ---------- auto refresh countdown ---------- */
  var cdTimer = null, remaining = REFRESH_SEC, autoOn = true;
  try { var s = localStorage.getItem(STORE_AUTO); if (s === '0') autoOn = false; } catch (e) {}
  function fmtCd(sec) { var m = Math.floor(sec / 60), r = sec % 60; return (m < 10 ? '0' : '') + m + ':' + (r < 10 ? '0' : '') + r; }
  function paintCd() {
    var cd = document.getElementById('refCd'), sw = document.getElementById('autoRef');
    if (sw) sw.checked = autoOn;
    if (cd) cd.textContent = autoOn ? fmtCd(remaining) : 'OFF';
  }
  function initAutoRefresh() {
    var sw = document.getElementById('autoRef');
    if (sw) {
      sw.checked = autoOn;
      sw.addEventListener('change', function () {
        autoOn = sw.checked;
        try { localStorage.setItem(STORE_AUTO, autoOn ? '1' : '0'); } catch (e) {}
        if (autoOn) remaining = REFRESH_SEC;
        paintCd();
      });
    }
    paintCd();
    if (cdTimer) clearInterval(cdTimer);
    cdTimer = setInterval(function () {
      if (!autoOn || document.hidden) { paintCd(); return; }
      remaining--;
      if (remaining <= 0) {
        remaining = REFRESH_SEC;
        paintCd();
        P.refreshHandlers.forEach(function (fn) { try { fn(); } catch (e) { console.error(e); } });
      } else paintCd();
    }, 1000);
  }

  /* ---------- ticker ---------- */
  P.setTicker = function (items) {
    var tr = document.getElementById('tickerTrack');
    if (!tr) return;
    var list = (items && items.length) ? items : ['PITCH', '3D ASCII MATCH ENGINE', 'EN / FR', 'EAT UTC+3', '6 MODEL FAMILIES', 'WALK-FORWARD LEDGER', 'FREE · AUTOMATED'];
    var one = list.map(function (s) { return '<span>' + P.esc(s) + '</span>'; }).join('');
    tr.innerHTML = one + one;
  };
  P.setTickerFromIndex = function (idx) {
    var bits = ['PITCH', P.t('brand.sub'), P.t('footer.tagline')];
    if (idx) {
      bits.push(P.t('news.cover', { n: (idx.comps || []).length, m: idx.history ? idx.history.matches : 0 }));
      bits.push('EAT ' + P.fmtDateTime(idx.generated));
    }
    bits.push('EN / FR', 'FREE · OPEN JSON');
    P.setTicker(bits);
  };

  /* ---------- animated ASCII background (canvas "video") ---------- */
  function initBg() {
    var cv = document.getElementById('bg');
    if (!cv || !cv.getContext) return;
    var ctx = cv.getContext('2d');
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var GLYPHS = '0123456789+-×÷=≠≈∑∫√∞πΔθλμαβγ∂%^&*<>{}[]#/\\|!?;:'.split('');
    var COLORS = ['#b6ff3c', '#2ff3ff', '#ff3fd1', '#ffd23c', '#8b5cff', '#39ffb6', '#ff8a3c'];
    var W, H, dpr, streams = [], blobs = [], lastT = 0, t0 = 0, started = false;

    function makeState() {
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      W = cv.width = Math.max(320, Math.floor(window.innerWidth * dpr));
      H = cv.height = Math.max(320, Math.floor(window.innerHeight * dpr));
      cv.style.width = window.innerWidth + 'px';
      cv.style.height = window.innerHeight + 'px';
      var step = Math.floor((window.innerWidth < 700 ? 30 : 27) * dpr);
      var cols = Math.ceil(W / step) + 1;
      var rows = Math.ceil(H / step) + 1;
      streams = [];
      for (var i = 0; i < cols; i++) {
        var chars = [];
        for (var r = 0; r < rows + 1; r++) chars.push(GLYPHS[Math.floor(Math.random() * GLYPHS.length)]);
        streams.push({ x: i * step + step * 0.05, y: Math.random() * H, sp: (0.35 + Math.random() * 1.15) * dpr, step: step, size: Math.floor(step * 0.72), color: COLORS[i % COLORS.length], chars: chars, glow: Math.random() < 0.16, swapAt: Math.random() * 1.5, t: Math.random() * 10 });
      }
      blobs = [];
      for (var b = 0; b < 5; b++) {
        blobs.push({ x: Math.random() * W, y: Math.random() * H, r: (0.28 + Math.random() * 0.3) * Math.min(W, H), c: COLORS[(b * 2) % COLORS.length], vx: (Math.random() - 0.5) * 0.12 * dpr, vy: (Math.random() - 0.5) * 0.12 * dpr, ph: Math.random() * 6.28 });
      }
    }

    function draw(ts) {
      if (!started) { started = true; t0 = ts || 0; }
      var t = ((ts || 0) - t0) / 1000;
      if (ts && ts - lastT < 30) { requestAnimationFrame(draw); return; }
      lastT = ts || 0;
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = 'rgba(9, 3, 28, 0.30)';
      ctx.fillRect(0, 0, W, H);
      ctx.globalCompositeOperation = 'lighter';
      for (var b = 0; b < blobs.length; b++) {
        var bl = blobs[b];
        bl.x += bl.vx + Math.sin(t * 0.2 + bl.ph) * 0.25 * dpr;
        bl.y += bl.vy + Math.cos(t * 0.17 + bl.ph) * 0.2 * dpr;
        if (bl.x < -bl.r) bl.x = W + bl.r; if (bl.x > W + bl.r) bl.x = -bl.r;
        if (bl.y < -bl.r) bl.y = H + bl.r; if (bl.y > H + bl.r) bl.y = -bl.r;
        var gr = ctx.createRadialGradient(bl.x, bl.y, 0, bl.x, bl.y, bl.r);
        gr.addColorStop(0, bl.c + '5a');
        gr.addColorStop(0.45, bl.c + '22');
        gr.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = gr;
        ctx.beginPath(); ctx.arc(bl.x, bl.y, bl.r, 0, 6.2832); ctx.fill();
      }
      ctx.globalCompositeOperation = 'source-over';
      ctx.textBaseline = 'top';
      for (var i = 0; i < streams.length; i++) {
        var st = streams[i];
        st.t += 0.016;
        st.y += st.sp;
        if (st.y - st.step * 3 > H) { st.y = -Math.random() * H * 0.4; st.sp = (0.35 + Math.random() * 1.15) * dpr; }
        st.swapAt -= 0.016;
        if (st.swapAt <= 0) { st.swapAt = 0.4 + Math.random() * 1.8; st.chars[Math.floor(Math.random() * st.chars.length)] = GLYPHS[Math.floor(Math.random() * GLYPHS.length)]; }
        ctx.font = st.size + 'px "Share Tech Mono", "Courier New", monospace';
        ctx.fillStyle = st.color;
        for (var k = 0; k < st.chars.length; k++) {
          var yy = st.y - k * st.step;
          if (yy < -st.step || yy > H + st.step) continue;
          var flick = st.glow ? (0.45 + 0.4 * Math.abs(Math.sin(st.t * 3 + k * 0.7))) : (0.2 + 0.3 * (1 - k / st.chars.length));
          var xx = st.x + Math.sin(t * 0.35 + i * 0.35 + k * 0.12) * (st.step * 0.42);
          ctx.globalAlpha = Math.max(0.05, Math.min(0.85, flick));
          if (st.glow) { ctx.shadowColor = st.color; ctx.shadowBlur = st.step * 0.55; } else { ctx.shadowBlur = 0; }
          ctx.fillText(st.chars[k], xx, yy);
        }
      }
      ctx.globalAlpha = 1; ctx.shadowBlur = 0;
      if (!reduce) requestAnimationFrame(draw);
    }

    makeState();
    draw(0);
    if (!reduce) requestAnimationFrame(draw); else { setTimeout(function () { draw(performance.now()); }, 60); }
    var rz = null;
    window.addEventListener('resize', function () { clearTimeout(rz); rz = setTimeout(function () { makeState(); draw(performance.now()); }, 180); });
  }

  /* ---------- boot ---------- */
  P.readyQueue = [];
  P.ready = function (fn) { P.readyQueue.push(fn); };
  document.addEventListener('DOMContentLoaded', function () {
    var page = document.body.getAttribute('data-page') || 'home';
    initChrome(page);
    initBg();
    applyI18n();
    P.setTickerFromIndex(null);
    P.readyQueue.forEach(function (fn) { try { fn(); } catch (e) { console.error(e); } });
    P.reveal(document);
  });
  window.addEventListener('pitch:lang', applyI18n);
})();
