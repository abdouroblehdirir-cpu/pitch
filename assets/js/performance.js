/* PITCH — Performance & Methodology */
(function () {
  'use strict';
  var P = window.PITCH;
  var S = { perf: null, status: null, idx: null };
  var REPO = 'https://github.com/abdouroblehdirir-cpu/pitch';

  function thead(cells) {
    return '<thead><tr>' + cells.map(function (c) { return '<th' + (c[1] ? ' class="' + c[1] + '"' : '') + '>' + P.esc(P.t(c[0])) + '</th>'; }).join('') + '</tr></thead>';
  }
  function setTbl(id, cells, rows) {
    var el = document.getElementById(id); if (!el) return;
    el.innerHTML = thead(cells) + '<tbody>' + rows.join('') + '</tbody>';
  }
  function rateCell(rate, cls) {
    if (rate == null) return '<td class="num">—</td>';
    return '<td class="num"><span class="' + (cls || 'lime') + '">' + P.pct(rate) + '</span> ' + P.bar(rate, 8, cls || '') + '</td>';
  }
  function tag(text, cls) { return '<span class="tag ' + (cls || '') + '">' + P.esc(text) + '</span>'; }

  function renderHealth() {
    var st = S.status;
    var ok = !st || st.ok !== false;
    var html = '<span class="health' + (ok ? '' : ' bad') + '"><span class="dot" aria-hidden="true"></span>' +
      P.esc(P.t(ok ? 'perf.ledger.healthy' : 'perf.ledger.bad')) + '</span>' +
      ' <span class="kbd-note">' + P.esc(P.t('perf.ledger.last')) + ': ' + P.esc(st ? P.fmtDateTime(st.last_run) : '—') + '</span>';
    var el = document.getElementById('health'); if (el) el.innerHTML = html;
  }

  function renderRecord() {
    var p = S.perf, box = document.getElementById('recordGrid'); if (!box || !p) return;
    function col(titleKey, subKey, r, cls) {
      function cell(k, v, c) { return '<div class="rc-cell ' + (c || '') + '"><div class="k">' + P.esc(P.t(k)) + '</div><div class="v">' + v + '</div></div>'; }
      r = r || {};
      return '<div class="record-col"><h3>' + P.esc(P.t(titleKey)) + '</h3><div class="rc-sub">' + P.esc(P.t(subKey)) + '</div><div class="rc-grid">' +
        cell('common.settled', P.int(r.n), 'cyan') +
        cell('common.hits', P.int(r.hits), '') +
        cell('common.misses', P.int(r.misses), 'pink') +
        cell('common.hitrate', r.hit_rate == null ? '—' : P.pct(r.hit_rate), '') +
        cell('perf.brier', P.num(r.brier, 3), 'amber') +
        cell('perf.logloss', P.num(r.logloss, 3), 'amber') +
        '</div></div>';
    }
    box.innerHTML = col('perf.live.title', 'perf.live.sub', p.live) + col('perf.replay.title', 'perf.replay.sub', p.replay) + col('perf.combined.title', 'perf.combined.sub', p.combined);
  }

  function renderWalk() {
    var p = S.perf; if (!p) return;
    var rows = (p.daily || []).map(function (d) {
      var isLive = d.src === 'live';
      return '<tr><td>' + P.esc(P.fmtDate(d.d, { weekday: 'short', day: '2-digit', month: 'short' })) + '</td>' +
        '<td>' + tag(P.t(isLive ? 'perf.src.live' : 'perf.src.replay'), isLive ? 'lime' : 'amber') + '</td>' +
        '<td class="num">' + P.int(d.n) + '</td>' +
        '<td class="num lime">' + P.int(d.hits) + '</td>' +
        '<td class="num ' + ((d.picks - d.hits) > 0 ? 'red' : '') + '">' + P.int(d.picks - d.hits) + '</td>' +
        rateCell(d.hit_rate, isLive ? 'cyan' : '') +
        '<td class="num amber">' + P.num(d.brier, 3) + '</td>' +
        '<td class="num amber">' + P.num(d.logloss, 3) + '</td></tr>';
    }).reverse();
    setTbl('walkTbl', [['perf.th.date'], ['perf.th.src'], ['perf.th.n', 'num'], ['perf.th.hits', 'num'], ['perf.th.misses', 'num'], ['common.hitrate', 'num'], ['perf.brier', 'num'], ['perf.logloss', 'num']], rows);
    var m = document.getElementById('walkMeta');
    if (m) m.textContent = (p.daily || []).length + ' ' + P.t('perf.cov.days');
  }

  function renderCal() {
    var p = S.perf; if (!p || !p.calibration) return;
    var bands = p.calibration.bands || [];
    var rows = bands.map(function (b) {
      var gap = (b.rate == null || b.avg_p == null) ? null : b.rate - b.avg_p;
      return '<tr><td>' + P.esc(b.band) + '</td>' +
        '<td class="num">' + P.int(b.n) + '</td>' +
        '<td class="num cyan">' + P.pct(b.avg_p) + ' ' + P.bar(b.avg_p, 8, 'cyan') + '</td>' +
        '<td class="num lime">' + P.pct(b.rate) + ' ' + P.bar(b.rate, 8, '') + '</td>' +
        '<td class="num ' + (gap != null && gap >= 0 ? 'lime' : 'red') + '">' + (gap == null ? '—' : P.signed(gap)) + '</td></tr>';
    });
    setTbl('calTbl', [['perf.cal.band'], ['perf.cal.n', 'num'], ['perf.cal.avgp', 'num'], ['perf.cal.obs', 'num'], ['perf.cal.gap', 'num']], rows);
    var m = document.getElementById('calMeta');
    if (m) m.textContent = bands.reduce(function (a, b) { return a + b.n; }, 0) + ' ' + P.t('perf.cal.n').toLowerCase();
    var pe = document.getElementById('pickEval');
    if (pe && p.pick_eval) {
      pe.textContent = P.t('perf.pickEval', { n: P.int(p.pick_eval.n), p: P.pct(p.pick_eval.avg_p), o: P.pct(p.pick_eval.n ? p.pick_eval.hits / p.pick_eval.n : null), g: P.signed(p.pick_eval.excess) });
    }
  }

  var MODEL_SHORT = { poisson: 'P', dixon_coles: 'DC', bivariate: 'BP', form: 'F', elo: 'E', trueskill: 'TS' };
  function renderCalAuto() {
    var p = S.perf; if (!p || !p.calibration) return;
    var c = p.calibration, box = document.getElementById('calAuto');
    var w = c.w || {};
    var wTxt = Object.keys(MODEL_SHORT).map(function (k) { return MODEL_SHORT[k] + ' ' + P.pct(w[k]); }).join(' · ');
    function item(k, v) { return '<div class="cal-item"><div class="k">' + P.esc(P.t(k)) + '</div><div class="v">' + v + '</div></div>'; }
    if (box) box.innerHTML =
      item('perf.cal.T', P.num(c.T, 3)) +
      item('perf.cal.b', (c.b || []).map(function (x) { return P.num(x, 3); }).join(' / ')) +
      item('perf.cal.w', wTxt) +
      item('perf.cal.samples', P.int(c.n)) +
      item('perf.cal.ll', P.num(c.ll, 4)) +
      item('perf.cal.updated', c.updates && c.updates.length ? P.fmtDateTime(c.updates[c.updates.length - 1].at) : '—');
    var ups = (c.updates || []).slice().reverse();
    var m = document.getElementById('autoMeta');
    if (m) m.textContent = ups.length + ' ×';
    var host = document.getElementById('calUpdates');
    if (!host) return;
    if (!ups.length) {
      host.innerHTML = '<div class="empty">' + P.esc(P.t('perf.cal.noupdates')) + '</div>';
      return;
    }
    var rows = ups.map(function (u) {
      var ws = u.w ? [u.w[0], u.w[1], u.w[2], u.w[3], u.w[4], u.w[5]] : [];
      return '<tr><td>' + P.esc(P.fmtDateTime(u.at)) + '</td>' +
        '<td class="num">' + P.int(u.new_settled) + '</td>' +
        '<td class="num lime">' + P.num(u.T, 3) + '</td>' +
        '<td class="num">' + (u.b || []).map(function (x) { return P.num(x, 3); }).join(' / ') + '</td>' +
        '<td class="num amber">' + P.num(u.ll, 4) + '</td>' +
        '<td class="num tiny">' + P.esc(ws.map(function (x) { return P.num(x, 3); }).join(' / ')) + '</td></tr>';
    });
    host.innerHTML = '<div class="tbl-wrap tbl-scroll"><table class="tbl">' +
      thead([['perf.cal.th.at'], ['perf.cal.th.new', 'num'], ['perf.cal.th.T', 'num'], ['perf.cal.th.b', 'num'], ['perf.cal.th.ll', 'num'], ['perf.cal.th.w', 'num']]) +
      '<tbody>' + rows.join('') + '</tbody></table></div>';
  }

  function renderModels() {
    var p = S.perf; if (!p) return;
    var rows = (p.models || []).map(function (m) {
      var ens = m.id === 'ensemble';
      return '<tr><td class="' + (ens ? 'lime' : '') + '">' + (ens ? '★ ' : '') + P.esc(P.t('perf.model.' + m.id)) + '</td>' +
        '<td class="num">' + (m.weight != null ? P.pct(m.weight) + ' ' + P.bar(m.weight * 2.2, 8, 'pink') : '—') + '</td>' +
        '<td class="num">' + P.int(m.n) + '</td>' +
        '<td class="num amber">' + P.num(m.brier, 4) + '</td>' +
        '<td class="num amber">' + P.num(m.ll, 4) + '</td></tr>';
    });
    setTbl('modelTbl', [['perf.th.model'], ['perf.th.weight', 'num'], ['perf.th.n', 'num'], ['perf.th.brier', 'num'], ['perf.th.ll', 'num']], rows);
    var meta = document.getElementById('modelMeta');
    if (meta) meta.textContent = (p.models && p.models[0] && p.models[0].n ? P.int(p.models[0].n) : '—') + ' ' + P.t('common.matches');
  }

  function renderMarkets() {
    var p = S.perf; if (!p) return;
    var rows = (p.markets || []).map(function (m) {
      var gapCls = (m.gap != null && m.gap >= 0) ? 'lime' : 'red';
      return '<tr><td>' + P.esc(P.groupLabel(m.k)) + '</td>' +
        '<td class="num">' + P.int(m.n) + '</td>' +
        rateCell(m.rate, '') +
        '<td class="num cyan">' + P.pct(m.avg_p) + '</td>' +
        '<td class="num ' + gapCls + '">' + P.signed(m.gap) + '</td></tr>';
    });
    setTbl('mktTbl', [['perf.th.market'], ['perf.cal.n', 'num'], ['perf.th.rate', 'num'], ['perf.th.avgp', 'num'], ['perf.th.gap', 'num']], rows);
    var meta = document.getElementById('mktMeta');
    if (meta) meta.textContent = (p.markets || []).length + ' ' + P.t('perf.th.market').toLowerCase();
  }

  function renderLeagues() {
    var p = S.perf; if (!p) return;
    var rows = (p.leagues || []).map(function (l) {
      return '<tr><td>' + P.esc(l.c[0] + ' · ' + l.c[1]) + '</td>' +
        '<td class="num">' + P.int(l.n) + '</td>' +
        '<td class="num lime">' + P.int(l.hits) + '</td>' +
        rateCell(l.rate, '') +
        '<td class="num cyan">' + P.pct(l.avg_p) + '</td></tr>';
    });
    setTbl('lgTbl', [['perf.th.comp'], ['perf.th.picks', 'num'], ['perf.th.hits', 'num'], ['perf.th.rate', 'num'], ['perf.th.avgp', 'num']], rows);
    var meta = document.getElementById('lgMeta');
    if (meta) meta.textContent = (p.leagues || []).length + ' ' + P.t('pred.comp').toLowerCase();
  }

  function renderOdds() {
    var p = S.perf; if (!p) return;
    var v = p.value || {};
    var vb = document.getElementById('valueBox');
    if (vb) {
      if (!v.bets) vb.innerHTML = '<div class="empty" style="grid-column:1/-1">' + P.esc(P.t('perf.value.none')) + '</div>';
      else vb.innerHTML =
        '<div class="stat"><div class="stat-label">' + P.esc(P.t('perf.value.bets')) + '</div><div class="stat-num">' + P.int(v.bets) + '</div></div>' +
        '<div class="stat"><div class="stat-label">' + P.esc(P.t('perf.value.wins')) + '</div><div class="stat-num">' + P.int(v.wins) + '</div><div class="stat-sub">' + P.pct(v.hit_rate) + '</div></div>' +
        '<div class="stat"><div class="stat-label">' + P.esc(P.t('perf.value.profit')) + '</div><div class="stat-num ' + (v.profit >= 0 ? '' : 'pink') + '">' + (v.profit >= 0 ? '+' : '') + P.num(v.profit, 2) + '</div></div>' +
        '<div class="stat"><div class="stat-label">' + P.esc(P.t('perf.value.roi')) + '</div><div class="stat-num ' + (v.roi >= 0 ? '' : 'pink') + '">' + P.signed(v.roi) + '</div></div>' +
        '<div class="stat"><div class="stat-label">' + P.esc(P.t('perf.value.avg')) + '</div><div class="stat-num">' + P.num(v.avg_odds, 2) + '</div></div>' +
        '<div class="stat"><div class="stat-label">' + P.esc(P.t('perf.cov.odds')) + '</div><div class="stat-num">' + P.int(p.coverage ? p.coverage.odds_matches : 0) + '</div></div>';
    }
    var rows = (p.bookmakers || []).map(function (b) {
      var isBest = b.name === 'best_price';
      var name = isBest ? P.t('pred.odds.best') : P.esc(b.name);
      return '<tr><td class="' + (isBest ? 'lime' : '') + '">' + (isBest ? '★ ' : '') + name + '</td>' +
        '<td class="num">' + P.int(b.n) + '</td>' +
        '<td class="num amber">' + (isBest ? '—' : P.pct(b.overround)) + '</td>' +
        '<td class="num">' + (isBest || b.brier == null ? '—' : P.num(b.brier, 4) + ' / ' + P.num(b.logloss, 4)) + '</td>' +
        '<td class="num">' + P.int(b.bets) + '</td>' +
        '<td class="num lime">' + P.int(b.wins) + '</td>' +
        '<td class="num ' + (b.profit >= 0 ? 'lime' : 'red') + '">' + (b.profit >= 0 ? '+' : '') + P.num(b.profit, 2) + '</td>' +
        '<td class="num ' + (b.roi != null && b.roi >= 0 ? 'lime' : 'red') + '">' + (b.roi == null ? '—' : P.signed(b.roi)) + '</td></tr>';
    });
    setTbl('bkTbl', [['perf.th.bk'], ['perf.cal.n', 'num'], ['perf.th.over', 'num'], ['perf.th.implied', 'num'], ['perf.th.bets', 'num'], ['perf.th.wins', 'num'], ['perf.th.profit', 'num'], ['perf.th.roi', 'num']], rows);
    var meta = document.getElementById('bkMeta');
    if (meta) meta.textContent = (p.coverage ? p.coverage.odds_matches : 0) + ' ' + P.t('common.matches');
  }

  function renderCoverage() {
    var p = S.perf; if (!p) return;
    var c = p.coverage || {}, idx = S.idx || {};
    var h = idx.history || {};
    var box = document.getElementById('covStats');
    if (box) {
      function cell(k, v) { return '<div class="stat"><div class="stat-label">' + P.esc(P.t(k)) + '</div><div class="stat-num">' + v + '</div></div>'; }
      box.innerHTML =
        cell('perf.cov.comps', P.int(c.comps_days)) +
        cell('perf.cov.history', P.int(c.history_matches)) +
        cell('perf.cov.historycomps', P.int(c.history_comps)) +
        cell('perf.cov.days', P.int(c.days)) +
        cell('perf.cov.odds', P.int(c.odds_matches)) +
        '<div class="stat"><div class="stat-label">' + P.esc(P.t('perf.cov.window')) + '</div><div class="stat-num" style="font-size:.8rem">' + P.esc((h.from || '—') + ' → ' + (h.to || '—')) + '</div></div>';
    }
    var chips = document.getElementById('covChips');
    if (chips) {
      chips.innerHTML = (idx.comps || []).slice(0, 80).map(function (x) {
        var parts = x.k.split('|');
        return '<span class="chip"><b>' + P.esc(parts[0]) + '</b> · ' + P.esc(parts[1]) + ' <b>' + x.n + '</b></span>';
      }).join('');
    }
    var meta = document.getElementById('covMeta');
    if (meta) meta.textContent = P.int(c.comps_days) + ' ' + P.t('pred.comp').toLowerCase();
  }

  function renderLedger() {
    var p = S.perf, st = S.status, idx = S.idx;
    var host = document.getElementById('ledgerBox'); if (!host) return;
    var ok = !st || st.ok !== false;
    var html = '<div class="health' + (ok ? '' : ' bad') + '"><span class="dot" aria-hidden="true"></span>' + P.esc(P.t(ok ? 'perf.ledger.healthy' : 'perf.ledger.bad')) + '</div>';
    html += '<p class="odds-note">' + P.esc(P.t('perf.ledger.last')) + ': ' + P.esc(st ? P.fmtDateTime(st.last_run) : '—') +
      (p && p.generated ? ' · ' + P.esc(P.t('common.updated')) + ' ' + P.esc(P.fmtDateTime(p.generated)) : '') + '</p>';
    var src = (st && st.sources) || {}, bits = [];
    if (src.livescore) bits.push('Livescore: ' + src.livescore.dates + ' dates · ' + P.int(src.livescore.matches) + ' ' + P.t('common.matches') + ' · ' + src.livescore.errors + ' errors');
    if (src.football_data) bits.push('football-data.co.uk: ' + src.football_data.fixtures_rows + ' fixture rows');
    if (bits.length) html += '<p class="odds-note"><b>' + P.esc(P.t('perf.ledger.sources')) + ':</b> ' + P.esc(bits.join(' · ')) + '</p>';
    if (st && st.errors && st.errors.length) html += '<p class="err">' + P.esc(st.errors.join(' | ')) + '</p>';
    var dayFile = idx && idx.today_eat ? 'data/days/' + idx.today_eat + '.json' : null;
    var links = [
      ['data/performance.json', P.t('perf.ledger.perf')],
      ['data/index.json', P.t('perf.ledger.index')],
      ['data/calibration.json', P.t('perf.ledger.cal')],
      ['data/status.json', P.t('perf.ledger.status')]
    ];
    if (dayFile) links.push([dayFile, P.t('perf.ledger.days') + ' (' + idx.today_eat + ')']);
    links.push([REPO + '/tree/main/data/days', P.t('perf.ledger.days') + ' ↗']);
    links.push([REPO, P.t('perf.ledger.repo') + ' ↗']);
    html += '<div class="ledger-links">' + links.map(function (l) {
      var ext = l[0].indexOf('http') === 0 ? ' target="_blank" rel="noopener"' : ' download';
      return '<a class="btn tiny alt" href="' + P.esc(l[0]) + '"' + ext + '>' + P.esc(l[1]) + '</a>';
    }).join('') + '</div>';
    host.innerHTML = html;
    var lm = document.getElementById('ledMeta');
    if (lm) lm.textContent = 'JSON · ' + P.t('common.rawjson');
  }

  function ticker() {
    var bits = ['PITCH', P.t('perf.title')];
    if (S.perf) {
      var c = S.perf.combined || {};
      bits.push(P.t('common.hitrate') + ' ' + (c.hit_rate == null ? '—' : P.pct(c.hit_rate)), 'BRIER ' + P.num(c.brier, 3), 'LOG LOSS ' + P.num(c.logloss, 3));
      bits.push(P.t('news.cal', { T: P.num(S.perf.calibration.T, 2), n: P.int(S.perf.calibration.n) }));
    }
    bits.push('EN / FR', 'FREE · OPEN JSON');
    P.setTicker(bits);
  }

  function render() {
    renderHealth(); renderRecord(); renderWalk(); renderCal(); renderCalAuto(); renderModels();
    renderMarkets(); renderLeagues(); renderOdds(); renderCoverage(); renderLedger(); ticker();
    P.reveal();
  }

  function load() {
    return Promise.all([
      P.loadJSON('data/performance.json'),
      P.loadJSON('data/status.json').catch(function () { return null; }),
      P.loadIndex().catch(function () { return null; })
    ]).then(function (r) {
      S.perf = r[0]; S.status = r[1]; S.idx = r[2];
      render();
    }).catch(function (err) {
      console.error(err);
      var box = document.getElementById('recordGrid');
      if (box) box.innerHTML = '<div class="empty" style="grid-column:1/-1"><b>!</b>' + P.esc(P.t('common.error')) + '</div>';
    });
  }

  P.onLang(function () { if (S.perf) render(); else P.setTickerFromIndex(null); });
  P.onRefresh(load);
  P.ready(load);
})();
