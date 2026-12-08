(function () {
  'use strict';
  var DATA = window.RADAR;
  if (!DATA) return;
  var EVAL = DATA.model_eval || null;
  var WATCH = {};
  (DATA.watchlist || []).forEach(function (s) { WATCH[s] = true; });
  var state = {
    tab: 'pre-token',
    q: '',
    category: 'all',
    chain: 'all',
    sort: 'value',
    desc: true,
    watch: false,
    sel: null
  };
  var DASH = '\u2014';
  function isNum(n) { return typeof n === 'number' && isFinite(n); }
  function fmtUsd(n) {
    if (!isNum(n)) return DASH;
    var a = Math.abs(n);
    if (a >= 1e12) return '$' + (n / 1e12).toFixed(2) + 'T';
    if (a >= 999950000) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (a >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + Math.round(n);
  }
  function fmtPct(n) {
    if (!isNum(n)) return DASH;
    return (n > 0 ? '+' : n < 0 ? '\u2212' : '') + Math.abs(n).toFixed(1) + '%';
  }
  function fmtAgeShort(days) {
    if (!isNum(days)) return DASH;
    if (days >= 730) return (days / 365).toFixed(1) + 'y';
    if (days >= 365) return '1y';
    if (days >= 60) return Math.round(days / 30) + 'mo';
    return Math.round(days) + 'd';
  }
  function fmtAgeLong(days) {
    if (!isNum(days)) return 'not recorded';
    if (days >= 730) return (days / 365).toFixed(1) + ' years';
    if (days >= 365) return '1 year';
    if (days >= 60) return Math.round(days / 30) + ' months';
    return Math.round(days) + ' days';
  }
  function fmtMult(n) { return isNum(n) ? n.toFixed(2) + 'x' : DASH; }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function signClass(n) { return !isNum(n) ? 'dim' : n > 0 ? 'up' : n < 0 ? 'down' : 'dim'; }
  function el(id) { return document.getElementById(id); }
  el('asof').textContent = DATA.as_of;
  var SEP = ' <span class="sep">&#183;</span> ';
  var top = DATA.rows.length ? DATA.rows[0] : null;
  var sumVal = DATA.rows.reduce(function (a, r) { return a + r.implied_value_usd; }, 0);
  el('snapshot').innerHTML =
    '<span class="leadfig"><b>' + fmtUsd(sumVal) + '</b> unpriced across <b>' + DATA.board_size + '</b> protocols</span>' +

    '<span class="fine">' + DATA.early_size + ' of the ranked below the $' + Math.round(DATA.floor_usd / 1e6) + 'M floor' + SEP +
    'median multiple <b>' + DATA.global_multiple.toFixed(2) + 'x</b> from ' + DATA.global_sample + ' priced' + SEP +
    DATA.live_size + ' trading' + SEP + DATA.watchlist_size + '/' + DATA.watchlist_size + ' watchlist ranked' +
    (EVAL ? SEP + 'AUC <b>' + EVAL.cv_auc_mean.toFixed(2) + '</b> over ' + EVAL.folds + ' folds, Brier <b>' +
      EVAL.brier.toFixed(3) + '</b> against ' + EVAL.base_rate.toFixed(3) : '') + '</span>';
  var bar = document.querySelector('.bar');
  function setHead() {
    document.documentElement.style.setProperty('--head', Math.round(bar.getBoundingClientRect().height) + 'px');
  }
  setHead();
  window.addEventListener('resize', setHead);
  var catSel = el('f-category');
  var chainSel = el('f-chain');
  var sortSel = el('f-sort');
  var dirBtn = el('dir');
  var watchBox = el('f-watch');
  var qBox = el('q');
  var countEl = el('count');
  var tbody = el('rows');
  var detail = el('detail');
  var cats = {}, chains = {};
  DATA.rows.forEach(function (r) {
    var c = r.category || 'Uncategorised';
    cats[c] = (cats[c] || 0) + 1;
    r.chains.forEach(function (x) { chains[x] = (chains[x] || 0) + 1; });
  });
  Object.keys(cats).sort().forEach(function (c) {
    catSel.insertAdjacentHTML('beforeend', '<option value="' + esc(c) + '">' + esc(c) + ' (' + cats[c] + ')</option>');
  });
  Object.keys(chains).sort().forEach(function (c) {
    chainSel.insertAdjacentHTML('beforeend', '<option value="' + esc(c) + '">' + esc(c) + ' (' + chains[c] + ')</option>');
  });
  function matches(r, q) {
    if (state.category !== 'all' && (r.category || 'Uncategorised') !== state.category) return false;
    if (state.chain !== 'all' && r.chains.indexOf(state.chain) < 0) return false;
    if (state.watch && !WATCH[r.slug]) return false;
    if (q) {
      var hay = (r.name + ' ' + r.slug + ' ' + (r.category || '') + ' ' + r.chains.join(' ')).toLowerCase();
      if (hay.indexOf(q) < 0) return false;
    }
    return true;
  }
  function keyOf(r, key) {
    if (key === 'tvl') return r.tvl_usd;
    if (key === 'growth') return isNum(r.change_7d) ? r.change_7d : -Infinity;
    if (key === 'age') return isNum(r.age_days) ? r.age_days : -Infinity;
    if (key === 'name') return (r.name || '').toLowerCase();
    if (key === 'multiple') return r.category_multiple;
    if (key === 'odds') return isNum(r.odds) ? r.odds : -Infinity;
    return r.implied_value_usd;
  }
  function visible() {
    var q = state.q.trim().toLowerCase();
    var rows = DATA.rows.filter(function (r) { return matches(r, q); });
    rows.sort(function (a, b) {
      var av = keyOf(a, state.sort), bv = keyOf(b, state.sort);
      if (typeof av === 'string' || typeof bv === 'string') {
        var c = String(av).localeCompare(String(bv));
        return c === 0 ? a.rank - b.rank : state.desc ? -c : c;
      }
      if (av === bv) return a.rank - b.rank;
      if (!isFinite(av)) return 1;
      if (!isFinite(bv)) return -1;
      return state.desc ? bv - av : av - bv;
    });
    return rows;
  }
  var scaleMax = 1;
  DATA.rows.forEach(function (r) {
    scaleMax = Math.max(scaleMax, r.implied_value_usd, r.value_high_usd);
  });
  function band(r) {
    var lo = Math.min(r.value_low_usd, r.implied_value_usd);
    var hi = Math.max(r.value_high_usd, r.implied_value_usd);
    var left = (lo / scaleMax) * 100;
    var right = (hi / scaleMax) * 100;
    var w = Math.max(1.5, right - left);
    if (left + w > 100) left = 100 - w;
    var mark = (r.implied_value_usd / scaleMax) * 100;
    return '<span class="band" title="category quartiles put this between ' + fmtUsd(r.value_low_usd) +
      ' and ' + fmtUsd(r.value_high_usd) + '">' +
      '<span class="span" style="left:' + left.toFixed(1) + '%;width:' + w.toFixed(1) + '%"></span>' +
      '<span class="mark" style="left:' + Math.max(0, Math.min(99, mark)).toFixed(1) + '%"></span></span>';
  }
  function fmtOdds(n) {
    if (!isNum(n)) return DASH;
    if (n > 0 && n < 0.01) return '<1%';
    return (n >= 1 ? 100 : Math.min(99.9, n * 100)).toFixed(1) + '%';
  }
  function oddsCell(r) {
    if (!isNum(r.odds)) return '<span class="dim">' + DASH + '</span>';
    return fmtOdds(r.odds);
  }
  function rangeCell(r) {
    if (!isNum(r.rank_p10) || !isNum(r.rank_p90)) return '<span class="dim">' + DASH + '</span>';
    return '<span class="rrange">' + r.rank_p10 + '\u2013' + r.rank_p90 + '</span>';
  }
  function multipleCell(r) {
    if (!isNum(r.category_multiple)) return '<span class="dim">' + DASH + '</span>';
    return '<span class="mult" title="measured on ' + r.category_sample + ' trading protocols in this category">' +
      fmtMult(r.category_multiple) + ' <span class="dim">n=' + r.category_sample + '</span></span>';
  }
  function renderTable() {
    var rows = visible();
    var html = '';
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      var sel = state.sel === r.slug;
      html +=
        '<tr data-slug="' + esc(r.slug) + '"' + (sel ? ' class="is-sel"' : '') + ' tabindex="' + (sel || (!state.sel && i === 0) ? '0' : '-1') + '">' +
          '<td class="c-rank">' + r.rank + '</td>' +
          '<td class="c-name"><span class="pname">' + esc(r.name) + '</span>' +
            '<span class="pmeta">' + esc(r.category || 'Uncategorised') + '<span class="dot">&#183;</span>' +
            esc(r.chains.slice(0, 2).join(', ')) + (r.chains.length > 2 ? ' +' + (r.chains.length - 2) : '') +
            (isNum(r.min_ticket_usd) ? '<span class="dot">&#183;</span>' + fmtUsd(r.min_ticket_usd) : '') + '</span></td>' +
          '<td class="num opt">' + fmtUsd(r.tvl_usd) + '</td>' +
          '<td class="num opt ' + signClass(r.change_7d) + '">' + fmtPct(r.change_7d) + '</td>' +
          '<td class="num opt dim">' + fmtAgeShort(r.age_days) + '</td>' +
          '<td class="num c-value"><span class="cell-value"><span class="vfig">' + fmtUsd(r.implied_value_usd) +
            '</span>' + band(r) + '</span></td>' +
          '<td class="num c-odds">' + oddsCell(r) + '</td>' +
          '<td class="num opt">' + rangeCell(r) + '</td>' +
          '<td class="num c-verdict">' + multipleCell(r) + '</td>' +
        '</tr>';
    }
    tbody.innerHTML = html ||
      '<tr><td colspan="9" class="empty-rows"><b>Nothing matches these filters.</b>Clear the search or the ' +
        'category filter.</td></tr>';
    countEl.textContent = rows.length + ' of ' + DATA.board_size + ' ranked';
    document.querySelectorAll('#table thead th[data-sort]').forEach(function (th) {
      var on = th.getAttribute('data-sort') === state.sort;
      th.classList.toggle('is-sorted', on);
      th.classList.toggle('is-asc', on && !state.desc);
      if (on) th.setAttribute('aria-sort', state.desc ? 'descending' : 'ascending');
      else th.removeAttribute('aria-sort');
    });
    // A filter that hides the row on screen must not quietly swap the sheet for a different protocol:
    // the reader keeps what they were reading, and the count line tells them it is out of the filter.
    var still = rows.some(function (r) { return r.slug === state.sel; });
    if (!still && !bySlug(state.sel)) {
      state.sel = rows.length ? rows[0].slug : null;
      renderDetail(state.sel);
    }
  }
  function bySlug(slug) {
    for (var i = 0; i < DATA.rows.length; i++) if (DATA.rows[i].slug === slug) return DATA.rows[i];
    return null;
  }
  function kvs(list) {
    var html = '<div class="dkpis">';
    for (var i = 0; i < list.length; i++) {
      html += '<div><div class="k">' + esc(list[i][0]) + '</div><div class="v">' + list[i][1] + '</div></div>';
    }
    return html + '</div>';
  }
  function peersBlock(r) {
    var list = r.peers || [];
    var basis = '<p class="note">Read from ' + esc(r.category) + ': <b>' + fmtMult(r.category_multiple) + '</b> from ' +
      r.category_sample + (r.category_sample === 1 ? ' comparable, ' : ' comparables, ') +
      (r.category_sample >= 6 ? 'unshrunk' : 'shrunk part-way') + ' toward the snapshot median <b>' +
      fmtMult(DATA.global_multiple) + '</b>.</p>';
    if (!list.length) return '<p class="hint">Nothing in this category trades yet, so there is no comparable.</p>' + basis;
    var body = list.map(function (p) {
      return '<tr><td>' + esc(p.name) + '</td><td class="n">' + fmtUsd(p.tvl_usd) + '</td><td class="n">' + fmtMult(p.multiple) + '</td></tr>';
    }).join('');
    var pctl = isNum(r.pctl) && r.pctl_n > 1
      ? '<p class="note">Above ' + r.pctl + '% of the ' + r.pctl_n + ' trading multiples in ' + esc(r.category) + '.</p>'
      : '';
    return basis + '<p class="note">Nearest traded protocols by TVL, shown for scale' + (r.pctl_n >= 3 ? ', same category' : '; the category is too thin, so they do not set the multiple') + '.</p>' +
      '<table class="cattable"><thead><tr><th>Protocol</th><th class="n">TVL</th><th class="n">mcap / TVL</th></tr></thead><tbody>' +
      body + '</tbody></table>' + pctl;
  }

  // The multiplication, carried out in front of the reader: TVL, then each factor, then the value.
  function waterfall(r) {
    var run = r.tvl_usd, rows = '<tr><td>TVL today</td><td class="n dim">\u00b7</td><td class="n">' + fmtUsd(run) + '</td></tr>';
    [['Category multiple, n=' + r.category_sample, r.category_multiple],
     ['Momentum, ' + fmtPct(r.change_7d), r.growth_multiplier],
     ['Maturity, ' + fmtAgeLong(r.age_days), r.maturity_multiplier],
     ['Breadth, ' + r.chains.length + (r.chains.length === 1 ? ' chain' : ' chains'), r.breadth_multiplier]].forEach(function (p) {
      run = run * (isNum(p[1]) ? p[1] : 1);
      rows += '<tr><td>' + p[0] + '</td><td class="n">' + (isNum(p[1]) ? p[1].toFixed(3) : '\u2014') + '</td><td class="n">' + fmtUsd(run) + '</td></tr>';
    });
    return '<table class="cattable wf"><thead><tr><th>Step</th><th class="n">Factor</th><th class="n">Carried value</th></tr></thead>' +
      '<tbody>' + rows + '<tr class="wlast"><td>Implied value</td><td class="n dim">\u00b7</td><td class="n">' + fmtUsd(r.implied_value_usd) + '</td></tr>' +
      '</tbody></table><p class="note">Odds are not a factor here. They are a separate claim, printed above.</p>';
  }
  // What a position of this size returns if the token lists and the market pays up to 10x its cost.
  function sensitivity(r, ps) {
    var odds = isNum(r.odds) ? r.odds : 0, gas = isNum(ps.gas_usd) ? ps.gas_usd : 8, head = '<tr><th>Position</th>';
    [1, 3, 10].forEach(function (m) { head += '<th class="n">' + m + '\u00d7 exit</th>'; });
    var body = '';
    [50, 150, 500].forEach(function (size) {
      body += '<tr><td>' + fmtUsd(size) + '</td>';
      [1, 3, 10].forEach(function (m) {
        var net = size * (m * odds - 1) - gas;
        body += '<td class="n' + (net >= 0 ? ' pos' : '') + '">' + (net >= 0 ? '+' : '\u2212') + Math.abs(Math.round(net)) + '</td>';
      });
      body += '</tr>';
    });
    return '<table class="cattable sens"><thead>' + head + '</tr></thead><tbody>' + body + '</tbody></table>' +
      '<p class="note">Each cell is the position, the exit multiple and the launch odds of ' + fmtOdds(odds) +
      ', minus the $' + gas + ' of gas and the position itself. Nothing here clears its own cost, which is why the ' +
      'row reads skip.</p>';
  }

  function renderDetail(slug, page) {
    var r = slug ? bySlug(slug) : null;
    if (!r) {
      detail.innerHTML = '<p class="hint"><b>No protocol open.</b>Its value, the odds the model gives it and the plan ' +
        'to farm it appear here as soon as a row is back on the board.</p>';
      document.body.classList.remove('has-sheet');
    document.body.classList.remove('is-detail');
      detail.classList.remove('is-open');
      return;
    }
    var ps = r.plan_summary || {};
    var alc = isNum(ps.allocation_usd) ? ps.allocation_usd : null;
    var chips = '';
    if (isNum(ps.capital_usd)) chips += '<li>' + fmtUsd(ps.capital_usd) + ' capital</li>';
    if (isNum(ps.gas_usd)) chips += '<li>' + fmtUsd(ps.gas_usd) + ' gas</li>';
    if (isNum(ps.hold_days)) chips += '<li>' + ps.hold_days + ' days held</li>';
    if (isNum(ps.weekly_minutes)) chips += '<li>' + ps.weekly_minutes + ' min a week</li>';
    if (alc !== null) chips += '<li>' + (alc < 0.01 ? 'under $0.01' : alc < 1 ? '$' + alc.toFixed(2) : fmtUsd(alc)) + ' if it lists</li>';
    var steps = '';
    (r.plan || []).forEach(function (s, i) {
      var text = typeof s === 'string' ? s : s.text;
      var meta = typeof s === 'string' ? '' : [s.cost, s.time].filter(Boolean).join(' \u00b7 ');
      steps += '<li>' + esc(text) + (meta ? ' <span class="meta">' + esc(meta) + '</span>' : '') + '</li>';
    });
    var n = r.category_sample, thin = isNum(n) && n < 4;
    var lowHigh = thin
      ? '<div class="note">' + (n === 0
          ? 'Nothing in this category trades yet, so the value is read off the snapshot median multiple and carries no band.'
          : n === 1 ? 'One trading protocol sets this category\u2019s multiple, so the value is a single reading and carries no band.'
          : n + ' comparables are too few to quote a quartile band, so the value is a single reading.') + '</div>'
      : isNum(r.value_low_usd) && isNum(r.value_high_usd)
      ? '<div class="band">' +
          '<span class="span" style="left:0%;width:' +
            Math.max(1.5, Math.min(100, ((r.value_high_usd - r.value_low_usd) / Math.max(r.value_high_usd, 1)) * 100)).toFixed(1) + '%"></span>' +
        '</div>' +
        '<div class="note">Quartiles of the multiples its category actually pays: ' + fmtUsd(r.value_low_usd) +
        ' at ' + fmtMult(r.category_multiple_low) + ' to ' + fmtUsd(r.value_high_usd) + ' at ' +
        fmtMult(r.category_multiple_high) + ', measured on ' + r.category_sample + ' trading protocol' +
        (r.category_sample === 1 ? '' : 's') + '.' +
        (r.implied_value_usd < r.value_low_usd ? ' This row prices below its category\u2019s 25th percentile.' : '') +
        '</div>'
      : '';
    detail.innerHTML =
      '<div class="dhead"><div><h2 tabindex="-1">' + esc(r.name) + '</h2>' +
        '<div class="dsub">' + esc(r.slug) + ' \u00b7 rank ' + r.rank + ' of ' + DATA.board_size + '</div></div>' +
        '<button class="dclose" type="button" aria-label="Close the protocol sheet">' +
          '<svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M2.6 2.6l6.8 6.8M9.4 2.6l-6.8 6.8" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>' +
        '</button></div>' +
      '<div class="dvalue"><div class="lab">Implied value</div>' +
        '<div class="fig">' + fmtUsd(r.implied_value_usd) + '</div>' +
        '<div class="cap">if it issued a token, at ' + (r.category_sample ? 'its category\u2019s learned multiple' : 'the snapshot median multiple') + '</div></div>' +
      '<div class="dband">' + lowHigh + '</div>' +
      kvs([
        ['Launch odds', EVAL ? fmtOdds(r.odds) + (isNum(r.odds) && r.odds > 0.005 && r.odds <= 0.5 ? ' <span class="dim">1 in ' + Math.round(1 / r.odds) + '</span>' : '') : DASH],
        ['Rank interval', isNum(r.rank_p10) && isNum(r.rank_p90) ? r.rank_p10 + '\u2013' + r.rank_p90 : DASH],
        ['Category multiple', fmtMult(r.category_multiple) + ' <span class="dim">n=' + r.category_sample + '</span>'],
        ['TVL today', fmtUsd(r.tvl_usd)]
      ]) +
      '<div class="dsec"><h3>How the value is built</h3>' + waterfall(r) + '</div>' +
      '<div class="dsec"><h3>Net after gas, by position and exit</h3>' + sensitivity(r, ps) + '</div>' +
      '<div class="dsec"><h3>What it costs to farm</h3><ul class="plan">' + chips + '</ul>' +
        '<p class="note"><b>' + esc(r.verdict) + '</b> \u00b7 ' + esc(r.verdict_why) + '</p>' +
        (isNum(r.min_ticket_usd) ? '<p class="note">At ' + fmtOdds(r.odds) + ' odds, a ticket of about ' +
        fmtUsd(r.min_ticket_usd) + ' repays the gas, before the cost of locked capital.</p>' : '') + '</div>' +
      '<div class="dsec"><h3>Steps</h3><ol class="steps">' + steps + '</ol></div>' +
      '<div class="dsec"><h3>Comparables</h3>' + peersBlock(r) + '</div>';
    markRows(slug);
    document.body.classList[page ? 'add' : 'remove']('is-detail');
    var close = detail.querySelector('.dclose');
    if (close) close.addEventListener('click', function () { closeSheet(); });
  }
  function openSheet() {
    // The narrow sheet is an overlay over the board, not a page: is-detail would push it into flow.
    if (window.matchMedia('(max-width: 900px)').matches) {
      detail.classList.add('is-open');
      document.body.classList.add('has-sheet');
    }
  }
  function closeSheet() {
    detail.classList.remove('is-open');
    document.body.classList.remove('has-sheet');
    // On a detail route the sheet is the page, so closing it has to go back to the board.
    if (document.body.classList.contains('is-detail')) {
      document.body.classList.remove('is-detail');
      state.sel = null;
      detail.innerHTML = '';
      markRows('');
      if (history.replaceState) history.replaceState(null, '', location.pathname + location.search);
    }
    var sel = document.querySelector('#rows tr.is-sel');
    if (sel) sel.focus();
  }
  function markRows(slug) {
    document.querySelectorAll('#rows tr').forEach(function (tr) {
      var on = tr.getAttribute('data-slug') === slug;
      tr.classList.toggle('is-sel', on);
      tr.setAttribute('tabindex', on ? '0' : '-1');
    });
  }
  function select(slug, moveFocus, page, writeHash) {
    state.sel = slug;
    renderDetail(slug, page);
    markRows(slug);
    openSheet();
    if (moveFocus) {
      var h = detail.querySelector('.dhead h2');
      if (h && !window.matchMedia('(max-width: 900px)').matches) h.focus();
    }
    if (writeHash && history.replaceState) history.replaceState(null, '', '#/p/' + encodeURIComponent(slug));
  }
  function num(text, change, extra) {
    var cls = 'num' + (extra ? ' ' + extra : '') + (change == null ? '' : ' ' + signClass(change));
    return '<td class="' + cls + '">' + text + '</td>';
  }
  function plainRows(list, cells) {
    return list.map(function (r, i) {
      return '<tr><td class="c-rank">' + (i + 1) + '</td>' +
        '<td class="c-name"><span class="pname">' + esc(r.name) + '</span><span class="pmeta">' +
        esc(r.category || 'Uncategorised') + '</span></td>' + cells(r) + '</tr>';
    }).join('');
  }
  // One line for the whole board: implied value against rank on a log scale, with the cut the game
  // screens at (place 40) drawn where it falls. Sorted by rank, so the x axis is the ranking itself.
  function renderPlot() {
    var rows = DATA.rows, n = rows.length;
    if (!n) return;
    var W = 1000, H = 128, pad = 8;
    var vals = rows.map(function (r) { return Math.max(r.implied_value_usd, 1); });
    var lo = Math.log10(Math.min.apply(null, vals)), hi = Math.log10(Math.max.apply(null, vals));
    var y = function (v) { return (pad + (H - pad * 2) * (1 - (Math.log10(v) - lo) / ((hi - lo) || 1))).toFixed(1); };
    var x = function (i) { return (W * i / Math.max(n - 1, 1)).toFixed(1); };
    var d = vals.map(function (v, i) { return (i ? 'L' : 'M') + x(i) + ' ' + y(v); }).join('');
    var cut = x(Math.min(39, n - 1));
    el('plot').innerHTML =
      '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" role="img" ' +
      'aria-label="Implied value by rank on a log scale, with the place 40 cut marked">' +
      '<path class="pl-area" d="' + d + 'L' + W + ' ' + H + 'L0 ' + H + 'Z"/><path class="pl-line" d="' + d + '"/><line class="pl-cut" x1="' + cut + '" x2="' + cut + '" y1="0" y2="' + H + '"/>' +
      '</svg><figcaption id="plot-cap">Implied value by rank, log scale \u00b7 the dashed line is place 40, ' +
      'where the game stops paying \u00b7 highest ' + fmtUsd(vals[0]) + ', median ' + fmtUsd(vals[Math.floor(n / 2)]) + '</figcaption>';
  }
  function renderLive() {
    el('live-lead').innerHTML = 'These <b>' + DATA.live_size + '</b> protocols already trade, so the board never ranks them: ' +
      'the market has priced them. Their market cap over TVL is what the model learns from and then applies to the ' +
      DATA.board_size + ' protocols that have no token yet.';
    el('live-rows').innerHTML = plainRows(DATA.live, function (r) {
      return num(fmtUsd(r.mcap_usd)) + num(fmtUsd(r.tvl_usd)) + num(fmtMult(r.multiple)) + num(fmtPct(r.change_7d), r.change_7d);
    });
  }
  function renderUnpriced() {
    var rows = DATA.unpriced || [];
    el('unpriced-lead').innerHTML = 'These <b>' + rows.length + '</b> protocols carry a token id but no market cap in this ' +
      'snapshot, so the board neither ranks them as pre-token nor learns a multiple from them. They are listed, and ' +
      'the snapshot cannot price them \u2014 naming them is the honest answer.';
    el('unpriced-rows').innerHTML = plainRows(rows, function (r) {
      return num(fmtUsd(r.tvl_usd)) + num(esc(r.symbol || DASH), null, 'dim') +
        num(esc(r.listed_at || DASH), null, 'dim') + num(fmtPct(r.change_7d), r.change_7d);
    });
  }
  var LOGLO = Math.log(0.01), LOGHI = Math.log(4);
  function at(v) { return Math.max(0, Math.min(100, ((Math.log(Math.max(v, 0.01)) - LOGLO) / (LOGHI - LOGLO)) * 100)); }
  function strip(c) {
    var a = at(c.low), b = at(c.high);
    return '<span class="box"><i style="left:' + a.toFixed(1) + '%;width:' + Math.max(1.5, b - a).toFixed(1) + '%"></i>' +
      '<b style="left:' + at(c.multiple).toFixed(1) + '%"></b></span>';
  }
  function renderMethod() {
    var rows = DATA.categories.slice(0, 24).map(function (c) {
      return '<tr><td>' + esc(c.category) + '</td><td class="n">' + c.multiple.toFixed(2) + 'x</td>' +
        '<td class="n">' + c.sample + '</td><td class="sp">' + strip(c) + '</td></tr>';
    }).join('');
    var figs = EVAL
      ? '<div class="figs">' +
          '<div><div class="k">Odds AUC, held out</div><div class="v">' + EVAL.cv_auc_mean.toFixed(3) + ' \u00b1 ' + EVAL.cv_auc_sd.toFixed(3) + '</div></div>' +
          '<div><div class="k">Brier / base rate</div><div class="v">' + EVAL.brier.toFixed(3) + ' / ' + EVAL.base_rate.toFixed(3) + '</div></div>' +
          '<div><div class="k">Value, rows reproduced</div><div class="v" id="recomp-fig">' +
            (window.RECOMP ? window.RECOMP.ok + ' / ' + window.RECOMP.n : '\u2014') + '</div></div>' +
        '</div>'
      : '';
    // Ten buckets by modelled odds against the share that actually listed in each. A dot on the
    // diagonal is a model that is right; the gap at the bottom is the model being conservative on thin data.
    var cal = (function () {
      if (!EVAL || !EVAL.cal || !EVAL.cal.length) return '';
      var W = 300, H = 300, m = 24;
      var px = function (v) { return (m + (W - m * 2) * v).toFixed(1); };
      var py = function (v) { return (H - m - (H - m * 2) * v).toFixed(1); };
      var dots = EVAL.cal.map(function (b) {
        return '<circle cx="' + px(b.p) + '" cy="' + py(b.o) + '" r="' + (3 + Math.sqrt(b.n) / 4).toFixed(1) + '"/>';
      }).join('');
      var first = EVAL.cal[0];
      return '<h3 class="mh">Predicted against observed</h3><figure class="cal">' +
        '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Modelled odds against realised listing rate, ten buckets">' +
        '<line class="cal-diag" x1="' + px(0) + '" y1="' + (H - m) + '" x2="' + px(1) + '" y2="' + m + '"/>' +
        '<line class="cal-axis" x1="' + px(0) + '" y1="' + (H - m) + '" x2="' + px(1) + '" y2="' + (H - m) + '"/>' +
        '<line class="cal-axis" x1="' + px(0) + '" y1="' + (H - m) + '" x2="' + px(0) + '" y2="' + m + '"/>' + dots + '</svg>' +
        '<figcaption>Each dot is a tenth of the universe, modelled odds across and the share that listed up. ' +
        'A dot on the diagonal is a model that is right. The lowest tenth is called ' + (first.p * 100).toFixed(0) +
        '% and realised ' + (first.o * 100).toFixed(0) + '%, so the model is conservative where the data is thinnest.</figcaption></figure>';
    })();
    var ledger = EVAL && EVAL.terms && EVAL.terms.length
      ? '<h3 class="mh">What each odds term is worth</h3>' +
        '<p class="note">Each term is dropped in turn and refitted five ways; the figure is the held-out AUC it loses. ' +
        'Under 0.002 reads tested, not kept.</p>' +
        '<table class="cattable"><thead><tr><th>Term</th><th class="n">AUC lost</th><th>Reads</th></tr></thead><tbody>' +
        EVAL.terms.map(function (t) {
          var kept = t.d >= 0.002;
          return '<tr><td>' + esc(t.f) + '</td><td class="n">' + (t.d < -0.0005 ? '\u2212' : '') + Math.abs(t.d).toFixed(3) +
            '</td><td class="' + (kept ? 'pos' : 'dim') + '">' + (kept ? 'kept' : 'tested, not kept') + '</td></tr>';
        }).join('') + '</tbody></table>'
      : '';
    el('method').innerHTML =
      '<h2>What this board claims, and what it does not</h2>' +
      '<p>A protocol with no token has a TVL the market has not priced. The board asks what that TVL would be worth if ' +
      'it issued a token: its category&rsquo;s traded multiple, pulled toward the all-category median when the category is ' +
      'thin, then adjusted for momentum, age and breadth. A price per dollar of TVL, not a promise of a date. The odds ' +
      'a launch sit beside that value, never multiplied into it.</p>' +
      figs +
      '<h3>Value: a category multiple, pulled in when the category is thin</h3>' +
      '<p>The ' + DATA.global_sample + ' traded protocols each give a realised multiple. A category with one comparable ' +
      'keeps a seventh of the weight of its own median, so one name moves the row without setting it: the thinner the ' +
      'category, the closer its multiple to the all-category median. The band is the category&rsquo;s own 25th\u201375th ' +
      'percentile.</p>' +
      '<h3>Odds: a logistic model, tested held out</h3>' +
      '<p>Every protocol is labelled by whether it lists a token. A logistic regression on nine regressors is fitted on ' +
      'four fifths and scored on the fifth it never saw, five times over: the held-out folds give the AUC above' +
      (EVAL && EVAL.fold_auc ? ': ' + EVAL.fold_auc.map(function (a) { return a.toFixed(3); }).join(' \u00b7 ') : '') + '.</p>' +
      ledger + cal +
      '<h3>Rank intervals</h3>' +
      '<p>Category multiples are resampled with a fixed seed; each row is revalued on every resample and its 10th and ' +
      '90th percentile ranks sit beside its rank. A wide interval is a row the data cannot place.</p>' +
      '<h3>What the market pays, by category</h3>' +
      '<table class="cattable"><thead><tr><th>Category</th><th class="n">Multiple</th><th class="n">n</th><th>Spread, 25th\u201375th</th></tr></thead>' +
      '<tbody>' + rows + '</tbody></table>' +
      '<h3>What is left out</h3>' +
      '<p>A trading protocol is never ranked against one that does not trade. Wrapped, staked and bridged products are ' +
      'left out: their token exists under another name. A token id with no market cap goes to its own tab.</p>';
  }
  var TABS = ['pre-token', 'live', 'unpriced', 'method'];
  function setTab(tab) {
    state.tab = tab;
    document.querySelectorAll('.tab').forEach(function (b) {
      var on = b.getAttribute('data-tab') === tab;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
      b.setAttribute('tabindex', on ? '0' : '-1');
    });
    TABS.forEach(function (t) {
      el('view-' + t).hidden = t !== tab;
    });
    if (tab !== 'pre-token') closeSheet();
    // The method page is a place people link to, so the address keeps saying so after a tab switch.
    if (history.replaceState) history.replaceState(null, '', tab === 'method' ? '#/m' : location.pathname + location.search);
  }
  document.querySelectorAll('.tab').forEach(function (b) {
    b.addEventListener('click', function () { setTab(b.getAttribute('data-tab')); });
    b.addEventListener('keydown', function (e) {
      var i = TABS.indexOf(b.getAttribute('data-tab'));
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        var next = TABS[(i + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length];
        setTab(next);
        document.querySelector('.tab[data-tab="' + next + '"]').focus();
      }
    });
  });
  function syncDir() {
    dirBtn.classList.toggle('is-asc', !state.desc);
    dirBtn.setAttribute('aria-label', state.desc ? 'Sorted descending, activate for ascending' : 'Sorted ascending, activate for descending');
  }
  qBox.addEventListener('input', function () { state.q = qBox.value; renderTable(); });
  catSel.addEventListener('change', function () { state.category = catSel.value; renderTable(); });
  chainSel.addEventListener('change', function () { state.chain = chainSel.value; renderTable(); });
  sortSel.addEventListener('change', function () {
    state.sort = sortSel.value;
    state.desc = true;
    syncDir();
    renderTable();
  });
  dirBtn.addEventListener('click', function () { state.desc = !state.desc; syncDir(); renderTable(); });
  watchBox.addEventListener('change', function () { state.watch = watchBox.checked; renderTable(); });
  document.querySelectorAll('#table thead th[data-sort]').forEach(function (th) {
    function sortBy() {
      var key = th.getAttribute('data-sort');
      if (state.sort === key) state.desc = !state.desc;
      else { state.sort = key; state.desc = true; }
      sortSel.value = state.sort;
      syncDir();
      renderTable();
    }
    th.addEventListener('click', sortBy);
    th.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); sortBy(); }
    });
    th.setAttribute('tabindex', '0');
  });
  tbody.addEventListener('click', function (e) {
    var tr = e.target.closest('tr[data-slug]');
    if (tr) select(tr.getAttribute('data-slug'), false);
  });
  tbody.addEventListener('keydown', function (e) {
    var tr = e.target.closest('tr[data-slug]');
    if (!tr) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      select(tr.getAttribute('data-slug'), true, false, true);
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      var all = Array.prototype.slice.call(tbody.querySelectorAll('tr[data-slug]'));
      var i = all.indexOf(tr);
      var next = e.key === 'ArrowDown' ? Math.min(all.length - 1, i + 1)
        : e.key === 'ArrowUp' ? Math.max(0, i - 1)
        : e.key === 'Home' ? 0 : all.length - 1;
      if (all[next]) { all[next].setAttribute('tabindex', '0'); all[next].focus(); }
    }
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && detail.classList.contains('is-open')) closeSheet();
  });
  function fromHash() {
    var h = location.hash.replace(/^#\/?/, '');
    if (h === 'm') { setTab('method'); }
    if (h.indexOf('p/') === 0) { state.sel = decodeURIComponent(h.slice(2)); return true; }
    if (h.indexOf('q/') === 0) { state.q = decodeURIComponent(h.slice(2)); qBox.value = state.q; return false; }
    if (h.indexOf('c/') === 0) {
      state.category = decodeURIComponent(h.slice(2));
      catSel.value = state.category;
      return false;
    }
    return false;
  }
  var linked = fromHash();
  var qp = new URLSearchParams(location.search);
  if (qp.get('sort')) { state.sort = qp.get('sort'); sortSel.value = state.sort; }
  syncDir();
  renderTable();
  renderPlot();
  renderLive();
  renderUnpriced();
  renderMethod();
  if (linked) { renderDetail(state.sel, true); } else {
    var vis = visible();
    // A wide screen has a sheet pane beside the board; a narrow one has an overlay, so it waits for a tap.
    if (vis.length && window.innerWidth >= 1024) select(vis[0].slug, false, false, false);
  }
  window.addEventListener('hashchange', function () {
    var wanted = fromHash();
    renderTable();
    if (wanted) renderDetail(state.sel, true);
  });
  window.__radar = {
    select: function (slug, page) { select(slug, false, !!page, true); },
    filter: function (text) { state.q = text; qBox.value = text; renderTable(); },
    category: function (c) { state.category = c; catSel.value = c; renderTable(); },
    sort: function (key, desc) { state.sort = key; state.desc = desc !== false; sortSel.value = key; syncDir(); renderTable(); },
    tab: setTab,
    state: state
  };
})();
