// Token Radar's dashboard: reads window.RADAR from data.js, renders the board, the sheet with the
// model's arithmetic, the trading and unpriced sets, and the method. No network. The statistics live
// in model.js, shipped beside this file.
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

  /* ---------- formatting ---------- */

  var DASH = '\u2014';

  function isNum(n) { return typeof n === 'number' && isFinite(n); }

  function fmtUsd(n) {
    if (!isNum(n)) return DASH;
    var a = Math.abs(n);
    if (a >= 1e12) return '$' + (n / 1e12).toFixed(2) + 'T';
    if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (a >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + Math.round(n);
  }
  function fmtPct(n) {
    if (!isNum(n)) return DASH;
    return (n > 0 ? '+' : '') + n.toFixed(1) + '%';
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

  /* ---------- head: the snapshot, and the evidence behind the model ---------- */

  el('asof').textContent = DATA.as_of;

  var SEP = ' <span class="sep">&#183;</span> ';
  var top = DATA.rows.length ? DATA.rows[0] : null;
  el('snapshot').innerHTML =
    '<b>' + DATA.board_size + '</b> ranked of ' + ((EVAL && EVAL.protocols) || DATA.board_size + DATA.early_size) +
    ' protocols' + SEP + '<b>' + DATA.early_size + '</b> below the $' + Math.round(DATA.floor_usd / 1e6) + 'M floor' + SEP +
    'median multiple <b>' + DATA.global_multiple.toFixed(2) + 'x</b> from ' + DATA.global_sample + ' priced' + SEP +
    '<b>' + DATA.live_size + '</b> already trading' +
    (EVAL ? SEP + 'odds model AUC <b>' + EVAL.cv_auc_mean.toFixed(2) + '</b> across ' + EVAL.folds + ' folds, Brier <b>' +
      EVAL.brier.toFixed(3) + '</b> against a ' + EVAL.base_rate.toFixed(3) + ' base rate, size curve r&#178; <b>' +
      EVAL.r2.toFixed(2) + '</b>, ' + EVAL.bootstrap + ' bootstrap ranks' : '');

  // The measured masthead height is the offset the sticky head and the sheet stick to.
  var bar = document.querySelector('.bar');
  function setHead() {
    document.documentElement.style.setProperty('--head', Math.round(bar.getBoundingClientRect().height) + 'px');
  }
  setHead();
  window.addEventListener('resize', setHead);

  /* ---------- filters ---------- */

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

  /* ---------- the board ---------- */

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
    if (key === 'multiple') return r.category_multiple;
    if (key === 'odds') return isNum(r.odds) ? r.odds : -Infinity;
    if (key === 'breakeven') return isNum(r.breakeven) ? r.breakeven : 99;
    return r.implied_value_usd;
  }

  function visible() {
    var q = state.q.trim().toLowerCase();
    var rows = DATA.rows.filter(function (r) { return matches(r, q); });
    rows.sort(function (a, b) {
      var av = keyOf(a, state.sort), bv = keyOf(b, state.sort);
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
    // One scale for the whole board, so a band 200px wide means the same thing in every row.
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

  // A probability is a figure with the same right edge as every other column; a gauge would encode
  // the same number twice.
  function fmtOdds(n) {
    if (!isNum(n)) return DASH;
    if (n > 0 && n < 0.01) return '<1%';
    return (n * 100).toFixed(1) + '%';
  }
  function oddsCell(r) {
    if (!isNum(r.odds)) return '<span class="dim">' + DASH + '</span>';
    return fmtOdds(r.odds);
  }

  function rangeCell(r) {
    if (!isNum(r.rank_p10) || !isNum(r.rank_p90)) return '<span class="dim">' + DASH + '</span>';
    return '<span class="rrange">' + r.rank_p10 + '\u2013' + r.rank_p90 + '</span>';
  }

  // The multiple gets its own column with the sample behind it: 3x from one protocol and 3x from
  // forty are different claims.
  function multipleCell(r) {
    if (!isNum(r.category_multiple)) return '<span class="dim">' + DASH + '</span>';
    return '<span class="mult">' + fmtMult(r.category_multiple) +
      ' <span class="dim">n=' + r.category_sample + '</span></span>';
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
            esc(r.chains.slice(0, 2).join(', ')) + (r.chains.length > 2 ? ' +' + (r.chains.length - 2) : '') + '</span></td>' +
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
      '<tr><td colspan="9" class="empty-rows">Nothing matches these filters. Clear the search or the category to see all ' +
        DATA.board_size + ' ranked protocols.</td></tr>';

    countEl.textContent = rows.length + ' of ' + DATA.board_size + ' ranked';

    document.querySelectorAll('#table thead th[data-sort]').forEach(function (th) {
      var on = th.getAttribute('data-sort') === state.sort;
      th.classList.toggle('is-sorted', on);
      th.classList.toggle('is-asc', on && !state.desc);
      if (on) th.setAttribute('aria-sort', state.desc ? 'descending' : 'ascending');
      else th.removeAttribute('aria-sort');
    });

    // A filter can remove the selected row; the sheet must never outlive its row.
    var still = rows.some(function (r) { return r.slug === state.sel; });
    if (!still) {
      state.sel = null;
      renderDetail(null);
    }
  }

  /* ---------- the sheet ---------- */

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

  // What the market already pays for the closest thing: the three traded protocols nearest in TVL in
  // the same category, and where this row's read multiple sits among the category's realised ones.
  function peersBlock(r) {
    var list = r.peers || [];
    if (!list.length) return '<p class="hint">Nothing in this category trades yet, so there is no comparable.</p>';
    var body = list.map(function (p) {
      return '<tr><td>' + esc(p.name) + '</td><td class="n">' + fmtUsd(p.tvl_usd) + '</td><td class="n">' + fmtMult(p.multiple) + '</td></tr>';
    }).join('');
    var pctl = isNum(r.pctl) && r.pctl_n > 1
      ? '<p class="note">Above ' + r.pctl + '% of the ' + r.pctl_n + ' trading multiples in ' + esc(r.category) + '.</p>'
      : '';
    return '<p class="note">Nearest traded protocols by TVL' + (list.length && r.pctl_n >= 3 ? ', same category' : ', category too thin so ranked across the board') + '.</p>' +
      '<table class="cattable"><thead><tr><th>Protocol</th><th class="n">TVL</th><th class="n">mcap / TVL</th></tr></thead><tbody>' +
      body + '</tbody></table>' + pctl;
  }

  function renderDetail(slug) {
    var r = slug ? bySlug(slug) : null;
    if (!r) {
      detail.innerHTML = '<p class="hint">Choose a protocol from the board. Its value, the odds the model gives it, ' +
        'and the plan to farm it appear here.</p>';
      document.body.classList.remove('has-sheet');
      detail.classList.remove('is-open');
      return;
    }

    var ps = r.plan_summary || {};
    var exitShare = isNum(ps.exit_target_usd) && r.implied_value_usd > 0
      ? Math.round((ps.exit_target_usd / r.implied_value_usd) * 100) : null;

    var chips = '';
    if (isNum(ps.capital_usd)) chips += '<li>' + fmtUsd(ps.capital_usd) + ' capital</li>';
    if (isNum(ps.gas_usd)) chips += '<li>' + fmtUsd(ps.gas_usd) + ' gas</li>';
    if (isNum(ps.hold_days)) chips += '<li>' + ps.hold_days + ' days held</li>';
    if (isNum(ps.weekly_minutes)) chips += '<li>' + ps.weekly_minutes + ' min a week</li>';
    if (isNum(ps.exit_target_usd)) {
      chips += '<li>' + fmtUsd(ps.exit_target_usd) + ' exit' + (exitShare !== null ? ', ' + exitShare + '% of value' : '') + '</li>';
    }

    var steps = '';
    (r.plan || []).forEach(function (s, i) {
      var text = typeof s === 'string' ? s : s.text;
      var meta = typeof s === 'string' ? '' : [s.cost, s.time].filter(Boolean).join(' \u00b7 ');
      steps += '<li>' + esc(text) + (meta ? ' <span class="dim">(' + esc(meta) + ')</span>' : '') + '</li>';
    });

    var thin = isNum(r.category_sample) && r.category_sample < 4;
    var lowHigh = thin
      ? '<div class="note">No quartiles here: ' + r.category_sample + ' trading protocol' +
        (r.category_sample === 1 ? '' : 's') + ' set this category\u2019s multiple, so the value is a ' +
        'single reading and carries no band.</div>'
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
      '<div class="dvalue"><div class="fig">' + fmtUsd(r.implied_value_usd) + '</div>' +
        '<div class="cap">value if it issued a token, at its category\u2019s learned multiple' +
        '</div></div>' +
      '<div class="dband">' + lowHigh + '</div>' +
      kvs([
        ['Launch odds', EVAL ? fmtOdds(r.odds) + (isNum(r.odds) && r.odds > 0.005 ? ' <span class="dim">1 in ' + Math.round(1 / r.odds) + '</span>' : '') : DASH],
        ['Rank interval', isNum(r.rank_p10) && isNum(r.rank_p90) ? r.rank_p10 + '\u2013' + r.rank_p90 : DASH],
        ['Category multiple', fmtMult(r.category_multiple) + ' <span class="dim">n=' + r.category_sample + '</span>'],
        ['TVL today', fmtUsd(r.tvl_usd)]
      ]) +
      '<div class="dsec"><h3>What it costs to farm</h3><ul class="plan">' + chips + '</ul></div>' +
      '<div class="dsec"><h3>Comparables</h3>' + peersBlock(r) + '</div>' +
      '<div class="dsec"><h3>How the value is built</h3>' +
        '<table class="cattable"><tbody>' +
          '<tr><td>TVL today</td><td class="n">' + fmtUsd(r.tvl_usd) + '</td></tr>' +
          '<tr><td>Category multiple</td><td class="n">' + fmtMult(r.category_multiple) + '</td></tr>' +
          '<tr><td>Momentum, ' + fmtPct(r.change_7d) + '</td><td class="n">' + fmtMult(r.growth_multiplier) + '</td></tr>' +
          '<tr><td>Maturity, ' + fmtAgeLong(r.age_days) + '</td><td class="n">' + fmtMult(r.maturity_multiplier) + '</td></tr>' +
          '<tr><td>Breadth, ' + r.chains.length + ' chains</td><td class="n">' + fmtMult(r.breadth_multiplier) + '</td></tr>' +
        '</tbody></table></div>' +
      '<div class="dsec"><h3>Steps</h3><ol class="steps">' + steps + '</ol></div>';

    document.querySelectorAll('#rows tr').forEach(function (tr) {
      tr.classList.toggle('is-sel', tr.getAttribute('data-slug') === slug);
      tr.setAttribute('tabindex', tr.getAttribute('data-slug') === slug ? '0' : '-1');
    });

    var close = detail.querySelector('.dclose');
    if (close) close.addEventListener('click', function () { closeSheet(); });
  }

  function openSheet() {
    if (window.matchMedia('(max-width: 900px)').matches) {
      detail.classList.add('is-open');
      document.body.classList.add('has-sheet');
    }
  }
  function closeSheet() {
    detail.classList.remove('is-open');
    document.body.classList.remove('has-sheet');
    var sel = document.querySelector('#rows tr.is-sel');
    if (sel) sel.focus();
  }

  function select(slug, moveFocus) {
    state.sel = slug;
    renderDetail(slug);
    document.querySelectorAll('#rows tr').forEach(function (tr) {
      var on = tr.getAttribute('data-slug') === slug;
      tr.classList.toggle('is-sel', on);
      tr.setAttribute('tabindex', on ? '0' : '-1');
    });
    openSheet();
    if (moveFocus) {
      var h = detail.querySelector('.dhead h2');
      if (h && !window.matchMedia('(max-width: 900px)').matches) h.focus();
    }
    if (history.replaceState) history.replaceState(null, '', '#/p/' + encodeURIComponent(slug));
  }

  /* ---------- the trading set ---------- */

  function renderLive() {
    el('live-lead').innerHTML = 'These <b>' + DATA.live_size + '</b> protocols already trade, so the board never ranks them: ' +
      'the market has priced them. Their market cap over TVL is what the model learns from and then applies to the ' +
      DATA.board_size + ' protocols that have no token yet.';
    var html = '';
    DATA.live.forEach(function (r, i) {
      html +=
        '<tr><td class="c-rank">' + (i + 1) + '</td>' +
        '<td class="c-name"><span class="pname">' + esc(r.name) + '</span>' +
          '<span class="pmeta">' + esc(r.category || 'Uncategorised') + '</span></td>' +
        '<td class="num">' + fmtUsd(r.mcap_usd) + '</td>' +
        '<td class="num">' + fmtUsd(r.tvl_usd) + '</td>' +
        '<td class="num">' + fmtMult(r.multiple) + '</td>' +
        '<td class="num ' + signClass(r.change_7d) + '">' + fmtPct(r.change_7d) + '</td></tr>';
    });
    el('live-rows').innerHTML = html;
  }

  /* ---------- listed but unpriced ---------- */

  function renderUnpriced() {
    var rows = DATA.unpriced || [];
    el('unpriced-lead').innerHTML = 'These <b>' + rows.length + '</b> protocols carry a token id but no market cap in this ' +
      'snapshot, so the board neither ranks them as pre-token nor learns a multiple from them. They are listed, and ' +
      'the snapshot cannot price them \u2014 naming them is the honest answer.';
    var html = '';
    rows.forEach(function (r, i) {
      html +=
        '<tr><td class="c-rank">' + (i + 1) + '</td>' +
        '<td class="c-name"><span class="pname">' + esc(r.name) + '</span>' +
          '<span class="pmeta">' + esc(r.category || 'Uncategorised') + '</span></td>' +
        '<td class="num">' + fmtUsd(r.tvl_usd) + '</td>' +
        '<td class="num dim">' + esc(r.symbol || DASH) + '</td>' +
        '<td class="num dim">' + esc(r.listed_at || DASH) + '</td>' +
        '<td class="num ' + signClass(r.change_7d) + '">' + fmtPct(r.change_7d) + '</td></tr>';
    });
    el('unpriced-rows').innerHTML = html;
  }

  /* ---------- method ---------- */

  // Each category's own spread, on one log scale shared by the table: box from the 25th to the 75th
  // percentile of realised multiples, tick at the median. A category whose box is wide is a category
  // whose single multiple tells you little, and the table says so without a sentence.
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
          '<div><div class="k">Size curve r\u00b2</div><div class="v">' + EVAL.r2.toFixed(3) + '</div></div>' +
          '<div><div class="k">Holdout RMSE, log</div><div class="v">' + EVAL.rmse.toFixed(3) + '</div></div>' +
          '<div><div class="k">Folds / bootstrap</div><div class="v">' + EVAL.folds + ' / ' + EVAL.bootstrap + '</div></div>' +
        '</div>'
      : '';

    el('method').innerHTML =
      '<h2>What this board claims, and what it does not</h2>' +
      '<p>A protocol with no token has a TVL the market has not priced. The board asks what that TVL would be worth if ' +
      'the protocol issued a token, multiplies it by the probability the model gives the protocol of listing one, and ' +
      'ranks what is left.</p>' +
      '<p>It is a claim about price per dollar of TVL and about odds, not a promise of a launch date.</p>' +
      printables(figs) +
      '<h3>Value: a size curve, not a category average</h3>' +
      '<p>The ' + DATA.global_sample + ' protocols in the snapshot that trade carry both a market cap and a TVL, so each ' +
      'one gives a realised multiple. A robust fit of log market cap on log TVL, log age and the launch odds replaces ' +
      'the flat per-category median: bigger and older protocols do not trade at the same multiple as small new ones, ' +
      'and the curve keeps that. Each row still shows the category\u2019s own quartiles beside the point estimate, so the ' +
      'spread the category really has is never hidden.</p>' +
      '<h3>Odds: a logistic model, tested held out</h3>' +
      '<p>Every protocol is labelled by whether it already lists a token. A logistic regression on nine regressors is ' +
      'fitted on four fifths of them and scored on the fifth it never saw, five times over. Those held-out folds, not ' +
      'the training fit, produce the AUC above' +
      (EVAL && EVAL.fold_auc ? ': ' + EVAL.fold_auc.map(function (a) { return a.toFixed(3); }).join(' \u00b7 ') : '') + '.</p>' +
      '<h3>Rank intervals</h3>' +
      '<p>Category multiples are resampled with a fixed seed; each row\u2019s value is recomputed on every resample and the ' +
      '10th and 90th percentile ranks are reported beside its rank. A row whose interval is wide is a row the data cannot ' +
      'place, and the board says so.</p>' +
      '<h3>What the market pays, by category</h3>' +
      '<table class="cattable"><thead><tr><th>Category</th><th class="n">Multiple</th><th class="n">n</th><th>Spread, 25th\u201375th</th></tr></thead>' +
      '<tbody>' + rows + '</tbody></table>' +
      '<h3>What is left out</h3>' +
      '<p>A protocol that trades is never ranked against one that does not. Wrapped, staked, bridged and exchange-issued ' +
      'products are excluded because their token already exists under another name. Protocols that report a token id but ' +
      'no market cap are listed on their own tab instead of being silently dropped.</p>';
  }
  function printables(s) { return s; }

  /* ---------- tabs ---------- */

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

  /* ---------- wiring ---------- */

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
      select(tr.getAttribute('data-slug'), true);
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

  // Deep links: #/p/<slug> opens a protocol. The hash is written when a row is chosen.
  function fromHash() {
    var h = location.hash.replace(/^#\/?/, '');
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
  syncDir();
  renderTable();
  renderLive();
  renderUnpriced();
  renderMethod();
  if (linked) { renderDetail(state.sel); } else if (DATA.rows[0]) { select(DATA.rows[0].slug, false); }

  // Exposed for the screenshots and for anyone driving the page from a console.
  window.__radar = {
    select: function (slug) { select(slug, false); },
    filter: function (text) { state.q = text; qBox.value = text; renderTable(); },
    category: function (c) { state.category = c; catSel.value = c; renderTable(); },
    sort: function (key, desc) { state.sort = key; state.desc = desc !== false; sortSel.value = key; syncDir(); renderTable(); },
    tab: setTab,
    state: state
  };
})();
