/* PITCH — Prediction Center */
(function () {
  'use strict';
  var P = window.PITCH;
  var PAGE = 24;
  var S = { idx: null, cache: {}, day: null, date: null, comp: 'all', time: 'all', board: false, page: 0 };

  function datesList() { return (S.idx && S.idx.dates) ? S.idx.dates.filter(function (d) { return d.n > 0; }) : []; }

  function defDate() {
    var ds = datesList(); if (!ds.length) return null;
    var today = S.idx.today_eat, i;
    for (i = 0; i < ds.length; i++) if (ds[i].d === today) return today;
    var live = ds.filter(function (d) { return d.src === 'live'; });
    if (live.length) return live[live.length - 1].d;
    return ds[ds.length - 1].d;
  }

  function getDayFile(d) {
    if (S.cache[d]) return Promise.resolve(S.cache[d]);
    return P.loadJSON('data/days/' + d + '.json').then(function (day) { S.cache[d] = day; return day; });
  }

  function bind() {
    document.getElementById('compSel').addEventListener('change', function (e) { S.comp = e.target.value; S.page = 0; render(); });
    document.getElementById('timeSel').addEventListener('change', function (e) { S.time = e.target.value; S.page = 0; render(); });
    document.getElementById('boardChk').addEventListener('change', function (e) { S.board = e.target.checked; S.page = 0; render(); });
    document.getElementById('dateInput').addEventListener('change', function (e) { if (e.target.value) setDate(e.target.value); });
    document.getElementById('prevDate').addEventListener('click', function () { stepDate(-1); });
    document.getElementById('nextDate').addEventListener('click', function () { stepDate(1); });
    document.getElementById('dateChips').addEventListener('click', function (e) {
      var b = e.target.closest('[data-d]'); if (b) setDate(b.getAttribute('data-d'));
    });
    var slate = document.getElementById('slate');
    slate.addEventListener('click', function (e) {
      var head = e.target.closest('.match-head'); if (!head) return;
      var card = head.closest('.match-card'); if (card) toggleCard(card, head);
    });
    slate.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      var head = e.target.closest('.match-head'); if (!head) return;
      e.preventDefault();
      var card = head.closest('.match-card'); if (card) toggleCard(card, head);
    });
    document.getElementById('pager').addEventListener('click', function (e) {
      var b = e.target.closest('[data-pg]'); if (!b) return;
      var n = parseInt(b.getAttribute('data-pg'), 10); if (isNaN(n)) return;
      S.page += n; render();
      try { window.scrollTo({ top: Math.max(0, document.getElementById('slate').offsetTop - 110), behavior: 'smooth' }); } catch (err) {}
    });
  }
  function toggleCard(card, head) {
    var open = card.classList.toggle('open');
    head.setAttribute('aria-expanded', open ? 'true' : 'false');
    var c = head.querySelector('.mh-caret');
    if (c) c.textContent = (open ? '▲ ' + P.t('pred.less') : '▼ ' + P.t('pred.more'));
  }

  function renderChips() {
    var box = document.getElementById('dateChips'); if (!box) return;
    var ds = datesList(); if (!ds.length) { box.innerHTML = ''; return; }
    var cur = S.date, idx = -1;
    for (var i = 0; i < ds.length; i++) if (ds[i].d === cur) { idx = i; break; }
    var start = idx < 0 ? 0 : Math.max(0, idx - 4), end = Math.min(ds.length, start + 10);
    start = Math.max(0, end - 10);
    box.innerHTML = ds.slice(start, end).map(function (d) {
      return '<button type="button" class="date-chip' + (d.d === cur ? ' on' : '') + '" data-d="' + P.esc(d.d) + '">' +
        P.esc(P.fmtDate(d.d)) + '<small>' + d.n + (d.src === 'live' ? '●' : '◌') + '</small></button>';
    }).join('');
  }

  function setDate(d) {
    S.date = d; S.page = 0;
    var inp = document.getElementById('dateInput'); if (inp) inp.value = d;
    renderChips();
    var prev = document.getElementById('prevDate'), next = document.getElementById('nextDate');
    var ds = datesList(), i = -1;
    for (var k = 0; k < ds.length; k++) if (ds[k].d === d) { i = k; break; }
    if (prev) prev.disabled = (i <= 0);
    if (next) next.disabled = (i < 0 || i >= ds.length - 1);
    document.getElementById('slate').innerHTML = '<div class="loader">…</div>';
    document.getElementById('pager').innerHTML = '';
    document.getElementById('slateMeta').innerHTML = '';
    return getDayFile(d).then(function (day) {
      if (S.date !== d) return;
      S.day = day; render();
    }).catch(function () {
      if (S.date !== d) return;
      S.day = null; render();
    });
  }
  function stepDate(delta) {
    var ds = datesList(), i = -1;
    for (var k = 0; k < ds.length; k++) if (ds[k].d === S.date) { i = k; break; }
    var j = i + delta;
    if (j >= 0 && j < ds.length) setDate(ds[j].d);
  }

  function filtered() {
    var entries = (S.day && S.day.entries) || [];
    return entries.filter(function (e) {
      if (S.comp !== 'all' && (e.c[0] + '|' + e.c[1]) !== S.comp) return false;
      if (S.time !== 'all') {
        var h = P.eatHour(e.t);
        if (S.time === 'm' && !(h < 12)) return false;
        if (S.time === 'a' && !(h >= 12 && h < 18)) return false;
        if (S.time === 'e' && !(h >= 18)) return false;
      }
      return true;
    });
  }

  /* ---------- value helpers ---------- */
  function bestPrices(odds) {
    var bk = odds.bk || {}, r = { h: 0, d: 0, a: 0, o: 0, u: 0 };
    Object.keys(bk).forEach(function (n) {
      var o = bk[n];
      if (o[0] > r.h) r.h = o[0];
      if (o[1] > r.d) r.d = o[1];
      if (o[2] > r.a) r.a = o[2];
    });
    var ou = odds.ou || {};
    Object.keys(ou).forEach(function (n) {
      if (ou[n][0] > r.o) r.o = ou[n][0];
      if (ou[n][1] > r.u) r.u = ou[n][1];
    });
    return r;
  }
  function mkProb(e, key) {
    var mk = e.mk || [];
    for (var i = 0; i < mk.length; i++) if (mk[i][0] === key) return mk[i][1];
    return null;
  }
  function valueInfo(e) {
    if (!e.odds || !e.p) return null;
    var bp = bestPrices(e.odds), cands = [];
    if (bp.h) cands.push({ label: P.marketLabel('1x2_H'), odds: bp.h, prob: e.p[0] });
    if (bp.d) cands.push({ label: P.marketLabel('1x2_D'), odds: bp.d, prob: e.p[1] });
    if (bp.a) cands.push({ label: P.marketLabel('1x2_A'), odds: bp.a, prob: e.p[2] });
    var po = mkProb(e, 'ou_O2.5'), pu = mkProb(e, 'ou_U2.5');
    if (bp.o && po != null) cands.push({ label: P.marketLabel('ou_O2.5'), odds: bp.o, prob: po });
    if (bp.u && pu != null) cands.push({ label: P.marketLabel('ou_U2.5'), odds: bp.u, prob: pu });
    var best = null;
    cands.forEach(function (c) { c.edge = c.prob * c.odds - 1; if (!best || c.edge > best.edge) best = c; });
    if (best) best.isValue = best.edge >= 0.05;
    return best;
  }

  var BK_ORDER = ['b365', 'pinnacle', 'betfair_ex', 'betfair', 'max', 'avg', 'betvictor', 'betway', 'sportingbet'];
  var BK_LABELS = { b365: 'Bet365', pinnacle: 'Pinnacle', betfair: 'Betfair Sportsbook', betvictor: 'BetVictor', betway: 'Betway', sportingbet: 'Sportingbet', max: 'Max price', avg: 'Average', betfair_ex: 'Betfair Exchange' };
  function oddsHTML(e) {
    var bk = e.odds.bk || {}, ou = e.odds.ou || {};
    var rows = '';
    BK_ORDER.forEach(function (n) {
      if (!bk[n]) return;
      var o = bk[n], oo = ou[n];
      rows += '<tr><td>' + P.esc(BK_LABELS[n] || n) + '</td><td class="num">' + o[0].toFixed(2) + '</td><td class="num">' + o[1].toFixed(2) + '</td><td class="num">' + o[2].toFixed(2) + '</td><td class="num">' + (oo ? oo[0].toFixed(2) : '—') + '</td><td class="num">' + (oo ? oo[1].toFixed(2) : '—') + '</td></tr>';
    });
    var bp = bestPrices(e.odds);
    var edgeCell = function (prob, price) {
      if (!price || prob == null) return '—';
      var edge = prob * price - 1;
      return '<span class="' + (edge >= 0 ? 'lime' : 'red') + '">' + P.signed(edge) + '</span>';
    };
    var po = mkProb(e, 'ou_O2.5'), pu = mkProb(e, 'ou_U2.5');
    var bestRow = '<tr><td class="lime">' + P.esc(P.t('pred.odds.best')) + '</td>' +
      ['h', 'd', 'a', 'o', 'u'].map(function (k) { return '<td class="num lime">' + (bp[k] ? bp[k].toFixed(2) : '—') + '</td>'; }).join('') + '</tr>';
    var probRow = '<tr><td class="cyan">' + P.esc(P.t('pred.odds.model')) + '</td>' +
      '<td class="num">' + P.pct(e.p[0]) + '</td><td class="num">' + P.pct(e.p[1]) + '</td><td class="num">' + P.pct(e.p[2]) + '</td>' +
      '<td class="num">' + (po != null ? P.pct(po) : '—') + '</td><td class="num">' + (pu != null ? P.pct(pu) : '—') + '</td></tr>';
    var edgeRow = '<tr><td class="cyan">' + P.esc(P.t('pred.odds.edge')) + '</td>' +
      '<td class="num">' + edgeCell(e.p[0], bp.h) + '</td><td class="num">' + edgeCell(e.p[1], bp.d) + '</td><td class="num">' + edgeCell(e.p[2], bp.a) + '</td>' +
      '<td class="num">' + edgeCell(po, bp.o) + '</td><td class="num">' + edgeCell(pu, bp.u) + '</td></tr>';
    var vi = valueInfo(e);
    return '<div class="odds-box"><h4>' + P.esc(P.t('pred.odds.title')) +
      (vi && vi.isValue ? ' <span class="tag lime">' + P.esc(P.t('pred.value')) + ' ' + P.signed(vi.edge) + '</span>' : '') + '</h4>' +
      '<div class="odds-scroll"><table class="tbl"><thead><tr><th>' + P.esc(P.t('pred.odds.bk')) + '</th><th class="num">' + P.esc(P.t('pred.odds.h')) + '</th><th class="num">' + P.esc(P.t('pred.odds.d')) + '</th><th class="num">' + P.esc(P.t('pred.odds.a')) + '</th><th class="num">' + P.esc(P.t('pred.odds.o')) + '</th><th class="num">' + P.esc(P.t('pred.odds.u')) + '</th></tr></thead><tbody>' +
      rows + bestRow + probRow + edgeRow + '</tbody></table></div><p class="odds-note">' + P.esc(P.t('pred.odds.note')) + '</p></div>';
  }

  function cardHTML(e) {
    var score = e.res ? '<span class="sc">' + e.res[0] + '–' + e.res[1] + '</span>' : '';
    var st = e.st || 'NS';
    var stTag = st === 'FT' ? '<span class="tag amber">' + P.esc(P.t('pred.status.FT')) + '</span>'
      : (st === 'LIVE' ? '<span class="tag red blink">' + P.esc(P.t('pred.status.LIVE')) + '</span>'
        : (st === 'OFF' ? '<span class="tag red">' + P.esc(P.t('pred.status.OFF')) + '</span>' : ''));
    var xg = e.x ? '<span>xG ' + P.num(e.x[0], 2) + ' – ' + P.num(e.x[1], 2) + '</span>' : '';
    var vi = valueInfo(e);
    var valTag = (vi && vi.isValue) ? ' <span class="tag lime">' + P.esc(P.t('pred.value')) + ' ' + P.signed(vi.edge) + '</span>' : '';
    var head = '<div class="match-head" role="button" tabindex="0" aria-expanded="false" aria-label="' + P.esc(e.h + ' vs ' + e.a) + '">' +
      '<div class="mh-time">' + P.fmtTime(e.t) + '<small>EAT</small></div>' +
      '<div class="mh-teams"><div class="mh-name">' + P.esc(e.h) + ' <span class="dim">vs</span> ' + P.esc(e.a) + score + '</div>' +
        '<div class="mh-sub">' + xg + ' ' + stTag + valTag + '</div></div>' +
      '<div class="mh-pick"><span class="pk">' + (e.pick ? P.esc(P.marketLabel(e.pick[0])) : '—') + '</span>' +
        (e.pick ? P.prob(e.pick[1], 8) : '') + '</div>' +
      '<div class="mh-caret">▼ ' + P.esc(P.t('pred.more')) + '</div>' +
    '</div>';
    var body = '<div class="match-body">';
    if (e.pick) {
      body += '<div class="mb-top">' +
        '<div class="mb-xg"><b>' + P.esc(P.t('pred.xg')) + '</b> ' + P.esc(e.h) + ' ' + P.num(e.x[0], 2) + ' · ' + P.esc(e.a) + ' ' + P.num(e.x[1], 2) + '</div>' +
        '<div class="mb-xg"><b>1X2</b> ' + P.pct(e.p[0]) + ' / ' + P.pct(e.p[1]) + ' / ' + P.pct(e.p[2]) + '</div>' +
        '<div class="mb-xg"><b>' + P.esc(P.t('pred.topPick')) + '</b> ' + P.esc(P.marketLabel(e.pick[0])) + ' · ' + P.pct(e.pick[1]) + '</div>' +
        '</div>' + P.marketHTML(e.mk, e.pick[0]);
    } else {
      body += '<p class="odds-note">' + P.esc(P.t('common.noforecast')) + '</p>';
    }
    if (e.odds) body += oddsHTML(e);
    body += '</div>';
    return '<article class="match-card' + (e.res ? ' settled' : '') + '" data-id="' + P.esc(e.id) + '">' + head + body + '</article>';
  }

  function renderMeta(n, picks, ncomps) {
    var box = document.getElementById('slateMeta'); if (!box) return;
    if (!S.day) { box.innerHTML = ''; return; }
    var src = S.day.src === 'live' ? 'live' : 'replay';
    box.innerHTML = '<span class="tag ' + (src === 'live' ? 'lime' : 'amber') + '">' + P.esc(P.t(src === 'live' ? 'pred.src.live' : 'pred.src.replay')) + '</span>' +
      '<span>' + P.esc(P.t('pred.count', { n: n, p: picks, c: ncomps })) + '</span>' +
      '<span class="dim">· ' + P.esc(P.fmtDate(S.day.date, { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' })) + ' · EAT</span>';
  }

  function renderPager(total, pages) {
    var box = document.getElementById('pager'); if (!box) return;
    if (pages <= 1) { box.innerHTML = ''; return; }
    box.innerHTML = '<button type="button" class="btn tiny alt" data-pg="-1"' + (S.page <= 0 ? ' disabled' : '') + '>◀ ' + P.esc(P.t('common.prev').replace('◀ ', '')) + '</button>' +
      '<span>' + (S.page + 1) + ' / ' + pages + ' · ' + P.int(total) + ' ' + P.esc(P.t('common.matches')) + '</span>' +
      '<button type="button" class="btn tiny alt" data-pg="1"' + (S.page >= pages - 1 ? ' disabled' : '') + '>' + P.esc(P.t('common.next').replace(' ▶', '')) + ' ▶</button>';
  }

  function renderCards(el, list) {
    var sorted = list.slice().sort(function (a, b) {
      var ca = a.c[0] + ' ' + a.c[1], cb = b.c[0] + ' ' + b.c[1];
      if (ca !== cb) return ca < cb ? -1 : 1;
      return a.t < b.t ? -1 : (a.t > b.t ? 1 : 0);
    });
    var pages = Math.ceil(sorted.length / PAGE);
    S.page = Math.max(0, Math.min(S.page, pages - 1));
    var slice = sorted.slice(S.page * PAGE, (S.page + 1) * PAGE);
    var html = '', cur = null, open = false;
    slice.forEach(function (e) {
      var compKey = e.c[0] + '|' + e.c[1];
      if (compKey !== cur) {
        if (open) html += '</div>';
        cur = compKey; open = true;
        var total = sorted.filter(function (x) { return (x.c[0] + '|' + x.c[1]) === compKey; }).length;
        html += '<div class="comp-block"><h3 class="comp-title"><span class="flag">◆</span> ' + P.esc(e.c[0]) + ' · ' + P.esc(e.c[1]) + '<span class="cnt">(' + total + ')</span></h3>';
      }
      html += cardHTML(e);
    });
    if (open) html += '</div>';
    el.innerHTML = html;
    renderPager(sorted.length, pages);
  }

  function renderBoard(el, list) {
    var rows = list.filter(function (e) { return e.pick && e.pick.length; }).sort(function (a, b) { return b.pick[1] - a.pick[1]; }).slice(0, 40);
    if (!rows.length) { el.innerHTML = '<div class="empty"><b>' + P.esc(P.t('common.nodata.title')) + '</b>' + P.esc(P.t('common.nodata.sub')) + '</div>'; return; }
    var html = '<div class="panel" style="padding:8px 10px"><h3 class="comp-title"><span class="flag">◆</span> ' + P.esc(P.t('pred.board.title')) + '</h3><p class="odds-note">' + P.esc(P.t('pred.board.sub')) + '</p>' +
      '<div class="board-row head"><span>' + P.esc(P.t('pred.th.rank')) + '</span><span>' + P.esc(P.t('pred.th.time')) + '</span><span>' + P.esc(P.t('pred.th.match')) + '</span><span>' + P.esc(P.t('pred.th.pick')) + '</span><span>' + P.esc(P.t('pred.th.conf')) + '</span></div>';
    rows.forEach(function (e, i) {
      var vi = valueInfo(e);
      var valTag = (vi && vi.isValue) ? ' <span class="tag lime">' + P.esc(P.t('pred.value')) + ' ' + P.signed(vi.edge) + '</span>' : '';
      var sc = e.res ? ' <span class="sc">' + e.res[0] + '–' + e.res[1] + '</span>' : '';
      html += '<div class="board-row">' +
        '<span><span class="rank' + (i < 3 ? ' top' : '') + '">' + (i < 9 ? '0' : '') + (i + 1) + '</span></span>' +
        '<span class="pr-time" style="font-family:var(--pix);font-size:.54rem;color:var(--amber)">' + P.fmtTime(e.t) + '</span>' +
        '<span class="b-match">' + P.esc(e.h) + ' <span class="dim">vs</span> ' + P.esc(e.a) + sc + '<small>' + P.esc(e.c[0] + ' · ' + e.c[1]) + '</small></span>' +
        '<span class="b-pick">' + P.esc(P.marketLabel(e.pick[0])) + valTag + '</span>' +
        '<span class="b-conf">' + P.prob(e.pick[1], 8) + '</span>' +
      '</div>';
    });
    html += '</div>';
    el.innerHTML = html;
    renderPager(0, 0);
  }

  function render() {
    var el = document.getElementById('slate');
    var hint = document.getElementById('boardHint'); if (hint) hint.hidden = !S.board;
    var bt = document.getElementById('boardTxt'); if (bt) bt.textContent = P.t('pred.board') + (S.board ? ' ● ON' : '');
    if (!S.day) {
      el.innerHTML = '<div class="empty"><b>' + P.esc(P.t('common.nodata.title')) + '</b>' + P.esc(P.t('common.nodata.sub')) + '</div>';
      renderMeta(0, 0, 0); renderPager(0, 0);
      return;
    }
    var list = filtered();
    var comps = {};
    list.forEach(function (e) { comps[e.c[0] + '|' + e.c[1]] = 1; });
    renderMeta(list.length, list.filter(function (e) { return e.pick; }).length, Object.keys(comps).length);
    if (!list.length) {
      el.innerHTML = '<div class="empty"><b>' + P.esc(P.t('common.nodata.title')) + '</b>' + P.esc(P.t('common.nodata.sub')) + '</div>';
      renderPager(0, 0);
      return;
    }
    if (S.board) renderBoard(el, list);
    else renderCards(el, list);
    P.reveal(el);
  }

  function init() {
    return P.loadIndex().then(function (idx) {
      S.idx = idx;
      var sel = document.getElementById('compSel');
      var html = '<option value="all">' + P.esc(P.t('pred.allcomps')) + '</option>';
      (idx.comps || []).forEach(function (c) {
        var parts = c.k.split('|');
        html += '<option value="' + P.esc(c.k) + '">' + P.esc(parts[0] + ' · ' + parts[1]) + ' (' + c.n + ')</option>';
      });
      sel.innerHTML = html;
      var ds = datesList();
      var inp = document.getElementById('dateInput');
      if (ds.length) { inp.min = ds[0].d; inp.max = ds[ds.length - 1].d; }
      S.date = defDate();
      inp.value = S.date || '';
      S.comp = 'all'; S.time = 'all';
      document.getElementById('compSel').value = 'all';
      document.getElementById('timeSel').value = 'all';
      bind();
      return setDate(S.date);
    }).catch(function (err) {
      console.error(err);
      document.getElementById('slate').innerHTML = '<div class="empty"><b>!</b>' + P.esc(P.t('common.error')) + '</div>';
    });
  }

  function refresh() {
    S.cache = {};
    return P.loadIndex().then(function (idx) {
      S.idx = idx;
      return setDate(S.date || defDate());
    }).catch(function () {});
  }

  P.onLang(function () {
    if (!S.idx) { P.setTickerFromIndex(null); return; }
    var sel = document.getElementById('compSel');
    if (sel && sel.options.length) sel.options[0].textContent = P.t('pred.allcomps');
    renderChips(); render();
  });
  P.onRefresh(refresh);
  P.ready(init);
})();
