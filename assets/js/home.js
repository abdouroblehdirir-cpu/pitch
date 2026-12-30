/* PITCH — Home page */
(function () {
  'use strict';
  var P = window.PITCH;
  var S = { idx: null, meta: null, day: null, perf: null };

  function findDay(idx) {
    var dates = (idx.dates || []).filter(function (d) { return d.n > 0; });
    var today = idx.today_eat, pick = null, i;
    for (i = 0; i < dates.length; i++) { if (dates[i].d === today) { pick = dates[i]; break; } }
    if (!pick) {
      var live = dates.filter(function (d) { return d.src === 'live'; });
      if (live.length) pick = live[live.length - 1];
    }
    if (!pick && dates.length) pick = dates[dates.length - 1];
    return pick;
  }

  function statHTML(label, value, cls, sub, integer) {
    var num = (typeof value === 'number' && integer !== false)
      ? '<div class="stat-num ' + (cls || '') + '" data-count="' + value + '">0</div>'
      : '<div class="stat-num ' + (cls || '') + '">' + value + '</div>';
    return '<div class="stat"><div class="stat-label">' + P.esc(label) + '</div>' + num + (sub ? '<div class="stat-sub">' + P.esc(sub) + '</div>' : '') + '</div>';
  }
  function runCounts() {
    var els = document.querySelectorAll('[data-count]');
    for (var i = 0; i < els.length; i++) P.countUp(els[i], parseFloat(els[i].getAttribute('data-count')), {});
  }

  function renderToday() {
    var idx = S.idx; if (!idx) return;
    var entries = (S.day && S.day.entries) || [];
    var meta = S.meta || { d: idx.today_eat, src: 'live' };
    var tag = document.getElementById('todayTag');
    if (tag) {
      tag.textContent = (meta.src === 'live' ? 'LIVE' : 'REPLAY') + ' · ' + P.fmtDate(meta.d, { weekday: 'long', day: '2-digit', month: 'long' });
    }
    var line = document.getElementById('todayLine');
    if (line) line.textContent = P.t('home.since') + ': ' + P.fmtDateTime(idx.generated);
    var settled = 0, hits = 0, misses = 0, picks = 0;
    if (S.perf && S.perf.daily) {
      S.perf.daily.forEach(function (x) {
        if (x.d === meta.d && x.src === meta.src) { hits += x.hits; misses += (x.picks - x.hits); settled += x.n; picks += x.picks; }
      });
    }
    var upcoming = entries.filter(function (e) { return e.st === 'NS' || e.st === 'LIVE'; }).length;
    if (meta.src === 'replay') upcoming = 0;
    var comps = {};
    entries.forEach(function (e) { comps[e.c[0] + '|' + e.c[1]] = 1; });
    var box = document.getElementById('todayStats');
    if (!box) return;
    box.innerHTML =
      statHTML(P.t('home.stat.matches'), entries.length, '') +
      statHTML(P.t('home.stat.forecasts'), upcoming, '') +
      statHTML(P.t('home.stat.settled'), settled, '') +
      statHTML(P.t('home.stat.hits'), hits, '') +
      statHTML(P.t('home.stat.misses'), misses, 'pink') +
      statHTML(P.t('home.stat.comps'), Object.keys(comps).length, '');
    runCounts();
  }

  function renderRecord() {
    var box = document.getElementById('recordStats'); if (!box) return;
    var p = S.perf; if (!p) { box.innerHTML = ''; return; }
    function part(titleKey, r, cls) {
      return statHTML(P.t(titleKey) + ' · ' + P.t('common.hitrate'), r.hit_rate == null ? '—' : P.pct(r.hit_rate), cls,
        (r.hits || 0) + ' ' + P.t('common.hits') + ' / ' + (r.misses || 0) + ' ' + P.t('common.misses') + ' · ' + P.t('perf.brier') + ' ' + P.num(r.brier, 3), false);
    }
    box.innerHTML =
      part('home.live', p.live, '') +
      part('home.replay', p.replay, 'cyan') +
      part('common.all', p.combined, 'pink') +
      statHTML(P.t('perf.brier') + ' (' + P.t('common.all') + ')', P.num(p.combined.brier, 3), 'amber', null, false) +
      statHTML(P.t('perf.logloss') + ' (' + P.t('common.all') + ')', P.num(p.combined.logloss, 3), 'amber', null, false) +
      statHTML(P.t('perf.cal.samples'), p.calibration ? p.calibration.n : 0, '');
    runCounts();
  }

  function topEntries() {
    var entries = (S.day && S.day.entries) || [];
    return entries.filter(function (e) { return e.pick && e.pick.length; })
      .sort(function (a, b) { return b.pick[1] - a.pick[1]; });
  }

  function pickRow(e, rank) {
    var sc = e.res ? '<span class="sc">' + e.res[0] + '–' + e.res[1] + '</span>' : '';
    var body = '<div class="mb-top">' +
      '<div class="mb-xg"><b>' + P.esc(P.t('pred.xg')) + '</b> ' + P.esc(e.h) + ' ' + P.num(e.x[0], 2) + ' · ' + P.esc(e.a) + ' ' + P.num(e.x[1], 2) + '</div>' +
      '<div class="mb-xg"><b>1X2</b> ' + P.pct(e.p[0]) + ' / ' + P.pct(e.p[1]) + ' / ' + P.pct(e.p[2]) + '</div>' +
      '</div>' + P.marketHTML(e.mk, e.pick[0]);
    return '<details class="pick-row">' +
      '<summary>' +
        '<span class="pr-time">' + P.fmtTime(e.t) + '<br><small>' + P.esc(P.t('pred.status.' + (e.st || 'NS'))) + '</small></span>' +
        '<span class="pr-teams"><span class="rank' + (rank <= 3 ? ' top' : '') + '">' + (rank < 10 ? '0' : '') + rank + '</span>' + P.esc(e.h) + ' <span class="dim">vs</span> ' + P.esc(e.a) + sc +
          '<small>' + P.esc(e.c[0] + ' · ' + e.c[1]) + '</small></span>' +
        '<span class="pr-pick">' + P.esc(P.marketLabel(e.pick[0])) + '</span>' +
        '<span class="pr-conf">' + P.prob(e.pick[1], 8) + '</span>' +
      '</summary>' +
      '<div class="pr-body">' + body + '</div>' +
    '</details>';
  }

  function renderPicks() {
    var box = document.getElementById('picks'); if (!box) return;
    var list = topEntries();
    var dEl = document.getElementById('picksDate');
    if (dEl && S.meta) dEl.textContent = P.fmtDate(S.meta.d) + ' · ' + (S.meta.src === 'live' ? 'LIVE' : 'REPLAY');
    if (!list.length) {
      box.innerHTML = '<div class="empty"><b>' + P.esc(P.t('home.picks.empty')) + '</b>' + P.esc(P.t('common.nodata.sub')) + '</div>';
      return;
    }
    var html = '';
    list.slice(0, 12).forEach(function (e, i) { html += pickRow(e, i + 1); });
    box.innerHTML = html;
  }

  function renderNews() {
    var box = document.getElementById('news'); if (!box) return;
    var items = [], top = topEntries();
    top.slice(0, 4).forEach(function (e) {
      items.push(P.t('news.pick', { h: e.h, a: e.a, pick: P.marketLabel(e.pick[0]), p: P.pct(e.pick[1]), c: e.c[0] + ' · ' + e.c[1] }));
    });
    var entries = (S.day && S.day.entries) || [];
    var up = entries.filter(function (e) { return e.x && (e.st === 'NS' || e.st === 'LIVE'); });
    if (up.length) {
      var big = up.slice().sort(function (a, b) { return (b.x[0] + b.x[1]) - (a.x[0] + a.x[1]); })[0];
      items.push(P.t('news.xg', { h: big.h, a: big.a, lh: P.num(big.x[0], 2), la: P.num(big.x[1], 2) }));
    }
    if (S.idx) items.push(P.t('news.cover', { n: (S.idx.comps || []).length, m: S.idx.history ? P.int(S.idx.history.matches) : '—' }));
    if (S.perf) {
      var lastDay = (S.perf.daily || []).filter(function (x) { return x.picks > 0; }).slice(-1)[0];
      if (lastDay) items.push(P.t('news.day', { n: lastDay.picks, s: lastDay.n, hit: lastDay.hits, mis: lastDay.picks - lastDay.hits }));
      if (S.perf.calibration) items.push(P.t('news.cal', { T: P.num(S.perf.calibration.T, 2), n: P.int(S.perf.calibration.n) }));
      if (S.perf.live && S.perf.live.picks > 0) items.push(P.t('news.live', { n: S.perf.live.picks, r: P.pct(S.perf.live.hit_rate) }));
      if (S.perf.value && S.perf.value.bets > 0) items.push(P.t('news.value', { n: S.perf.value.bets }));
    }
    box.innerHTML = items.slice(0, 10).map(function (t) { return '<li><span class="n-ico">▸</span><span>' + P.esc(t) + '</span></li>'; }).join('');
  }

  function renderRadar() {
    var idx = S.idx; if (!idx) return;
    var stats = document.getElementById('radarStats'), chips = document.getElementById('radarChips');
    var p = S.perf || {};
    var cov = p.coverage || {};
    if (stats) {
      stats.innerHTML =
        statHTML(P.t('home.radar.comps'), (idx.comps || []).length, '') +
        statHTML(P.t('home.radar.history'), idx.history ? idx.history.matches : 0, 'cyan') +
        statHTML(P.t('perf.cov.historycomps'), idx.history ? idx.history.comps : 0, 'pink') +
        statHTML(P.t('home.radar.odds'), cov.odds_matches || 0, 'pink');
      runCounts();
    }
    if (chips) {
      chips.innerHTML = (idx.comps || []).slice(0, 18).map(function (c) {
        var parts = c.k.split('|');
        return '<span class="chip"><b>' + P.esc(parts[0]) + '</b> · ' + P.esc(parts[1]) + ' <b>' + c.n + '</b></span>';
      }).join('');
    }
  }

  function ticker() {
    if (!S.idx) return;
    var bits = ['PITCH', P.t('brand.sub'), P.t('footer.tagline')];
    var top = topEntries()[0];
    if (top) bits.push(P.t('news.pick', { h: top.h, a: top.a, pick: P.marketLabel(top.pick[0]), p: P.pct(top.pick[1]), c: top.c[0] }));
    bits.push(P.t('news.cover', { n: (S.idx.comps || []).length, m: S.idx.history ? P.int(S.idx.history.matches) : '—' }));
    bits.push('EAT ' + P.fmtDateTime(S.idx.generated), 'EN / FR', 'FREE · OPEN JSON');
    P.setTicker(bits);
  }

  function render() {
    renderToday(); renderRecord(); renderPicks(); renderNews(); renderRadar(); ticker();
    P.reveal();
  }

  function load() {
    return P.loadIndex().then(function (idx) {
      var meta = findDay(idx);
      var jobs = [
        meta ? P.loadJSON('data/days/' + meta.d + '.json').catch(function () { return null; }) : Promise.resolve(null),
        P.loadJSON('data/performance.json').catch(function () { return null; })
      ];
      return Promise.all(jobs).then(function (r) {
        S.idx = idx; S.meta = meta; S.day = r[0] || { entries: [] }; S.perf = r[1];
        render();
      });
    }).catch(function (err) {
      console.error(err);
      var p = document.getElementById('picks');
      if (p) p.innerHTML = '<div class="empty"><b>!</b>' + P.esc(P.t('common.error')) + '</div>';
    });
  }

  P.onLang(function () { if (S.idx) render(); else P.setTickerFromIndex(null); });
  P.onRefresh(load);
  P.ready(load);
})();
