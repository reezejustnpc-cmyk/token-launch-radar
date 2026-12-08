// Token Radar's dashboard. It reads window.RADAR, written beside dashboard/ by main.ts, and renders
// the ranked board, the filters, a per-protocol detail view with the model's own arithmetic and the
// protocol's farm plan, the already-trading set, and the method. No network: every byte it shows is
// in data.js.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;

  var main = document.getElementById('board');
  var state = { tab: 'pre-token', q: '', category: 'all', chain: 'all', sort: 'implied', dir: -1, watch: false, sel: null };

  /* ---------- formatting ---------- */

  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    var a = Math.abs(n);
    if (a >= 1e12) return '$' + (n / 1e12).toFixed(2) + 'T';
    if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (a >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + Math.round(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(1) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'not recorded';
    if (days >= 730) return (days / 365).toFixed(1) + ' years';
    if (days >= 365) return '1 year';
    if (days >= 60) return Math.round(days / 30) + ' months';
    return Math.round(days) + ' days';
  }
  function fmtMult(n) { return (n === null || n === undefined || !isFinite(n) ? 'n/a' : n.toFixed(2) + 'x'); }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function growthClass(n) { return n === null || n === undefined ? 'dim' : n > 0 ? 'pos' : n < 0 ? 'neg' : 'dim'; }

  /* ---------- stats ---------- */

  var top = DATA.rows.length ? DATA.rows[0] : null;
  var medianMultiple = DATA.global_multiple;

  document.getElementById('asof').textContent = 'snapshot ' + DATA.as_of + ' · ' + DATA.board_size + ' ranked';

  var stats = document.getElementById('stats');
  stats.innerHTML =
    stat('Protocols on the watchlist', String(DATA.watchlist_size), 'all ranked, none skipped') +
    stat('Ranked pre-token protocols', String(DATA.board_size), DATA.early_size + ' found below the $' + Math.round(DATA.floor_usd / 1e6) + 'M floor') +
    stat('Already trading, measured', String(DATA.global_sample), 'the market the model learns from') +
    stat('Median multiple', medianMultiple.toFixed(2) + 'x', 'market cap per dollar of TVL') +
    '<div class="formula"><div class="k">Implied value</div><code>TVL &times; learned category multiple &times; momentum &times; maturity &times; breadth</code></div>';

  function stat(k, v, n) {
    return '<div class="stat"><div class="k">' + esc(k) + '</div><div class="v">' + esc(v) + '</div><div class="n">' + esc(n) + '</div></div>';
  }

  /* ---------- filter options ---------- */

  var catSel = document.getElementById('f-category');
  var chainSel = document.getElementById('f-chain');
  var sortSel = document.getElementById('f-sort');
  var watchBox = document.getElementById('f-watch');
  var qBox = document.getElementById('q');
  var countEl = document.getElementById('count');
  var tbody = document.getElementById('rows');
  var detail = document.getElementById('detail');

  var cats = {}, chains = {};
  DATA.rows.forEach(function (r) {
    cats[r.category || 'Uncategorised'] = (cats[r.category || 'Uncategorised'] || 0) + 1;
    r.chains.forEach(function (c) { chains[c] = (chains[c] || 0) + 1; });
  });
  Object.keys(cats).sort().forEach(function (c) {
    catSel.insertAdjacentHTML('beforeend', '<option value="' + esc(c) + '">' + esc(c) + ' (' + cats[c] + ')</option>');
  });
  Object.keys(chains).sort().forEach(function (c) {
    chainSel.insertAdjacentHTML('beforeend', '<option value="' + esc(c) + '">' + esc(c) + ' (' + chains[c] + ')</option>');
  });

  /* ---------- table ---------- */

  function visible() {
    var q = state.q.trim().toLowerCase();
    var rows = DATA.rows.filter(function (r) {
      if (state.category !== 'all' && (r.category || 'Uncategorised') !== state.category) return false;
      if (state.chain !== 'all' && r.chains.indexOf(state.chain) < 0) return false;
      if (state.watch && !WATCH[r.slug]) return false;
      if (q) {
        var hay = (r.name + ' ' + r.slug + ' ' + (r.category || '') + ' ' + r.chains.join(' ')).toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
    var key = state.sort;
    rows.sort(function (a, b) {
      var av, bv;
      if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null ? -1e9 : a.change_7d; bv = b.change_7d === null ? -1e9 : b.change_7d; }
      else if (key === 'age') { av = a.age_days === null ? -1 : a.age_days; bv = b.age_days === null ? -1 : b.age_days; }
      else if (key === 'multiple') { av = a.category_multiple; bv = b.category_multiple; }
      else { av = a.implied_value_usd; bv = b.implied_value_usd; }
      if (av === bv) return a.rank - b.rank;
      return av < bv ? state.dir : -state.dir;
    });
    return rows;
  }

  var WATCH = {};
  (DATA.watchlist || []).forEach(function (s) { WATCH[s] = true; });

  function renderTable() {
    var rows = visible();
    var max = DATA.rows.length ? DATA.rows[0].implied_value_usd : 1;
    var html = '';
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      var pct = Math.max(2, Math.min(100, (r.implied_value_usd / max) * 100));
      var lowPct = Math.max(0, Math.min(100, (r.value_low_usd / max) * 100));
      var bandPct = Math.max(1.5, Math.min(100 - lowPct, ((r.value_high_usd - r.value_low_usd) / max) * 100));
      html +=
        '<tr data-slug="' + esc(r.slug) + '"' + (state.sel === r.slug ? ' class="is-sel"' : '') + ' tabindex="0">' +
          '<td class="c-rank">' + r.rank + '</td>' +
          '<td class="c-name"><div class="pname">' + esc(r.name) + '</div>' +
            '<div class="pmeta">' + esc(r.category || 'Uncategorised') + ' · <span class="pslug">' + esc(r.slug) + '</span></div></td>' +
          '<td class="c-num">' + fmtUsd(r.tvl_usd) + '</td>' +
          '<td class="c-num ' + growthClass(r.change_7d) + '">' + fmtPct(r.change_7d) + '</td>' +
          '<td class="c-num dim">' + fmtAge(r.age_days) + '</td>' +
          '<td class="c-num"><strong>' + fmtUsd(r.implied_value_usd) + '</strong>' +
            '<div class="band" title="the category\'s quartile multiples put this value between ' +
              fmtUsd(r.value_low_usd) + ' and ' + fmtUsd(r.value_high_usd) + '">' +
              '<i style="left:' + lowPct.toFixed(1) + '%;width:' + bandPct.toFixed(1) + '%"></i>' +
              '<b style="left:' + pct.toFixed(1) + '%"></b>' +
            '</div>' +
            '<div class="range">' + fmtUsd(r.value_low_usd) + '–' + fmtUsd(r.value_high_usd) + '</div></td>' +
          '<td class="c-num dim">' + fmtMult(r.category_multiple) +
            '<div class="n">n=' + r.category_sample + '</div></td>' +
        '</tr>';
    }
    tbody.innerHTML = html || '<tr><td colspan="7" class="dim" style="padding:18px">No protocol matches these filters.</td></tr>';
    countEl.textContent = rows.length + ' of ' + DATA.board_size + ' ranked';
    document.querySelectorAll('#table thead th[data-sort]').forEach(function (th) {
      th.classList.toggle('is-sorted', th.getAttribute('data-sort') === state.sort);
    });
  }

  /* ---------- detail ---------- */

  function bySlug(slug) {
    for (var i = 0; i < DATA.rows.length; i++) if (DATA.rows[i].slug === slug) return DATA.rows[i];
    return null;
  }

  function renderDetail(slug) {
    var r = bySlug(slug);
    if (!r) { detail.innerHTML = '<p class="empty">Pick a protocol to see how its value is built and the steps to farm it.</p>'; return; }
    // The board's own number, never a second opinion: what the table ranks is what this panel shows.
    var value = r.implied_value_usd;

    var steps = r.plan || [];
    var planHtml = '';
    for (var i = 0; i < steps.length; i++) {
      var s = steps[i];
      var body, cost, time;
      if (typeof s === 'string') {
        var parts = s.split(' Cost: ');
        body = parts[0];
        if (parts.length > 1) {
          var rest = parts[1].split(' Time: ');
          cost = rest[0].replace(/\.$/, '');
          time = (rest[1] || '').replace(/\.$/, '');
        }
      } else {
        body = s.text;
        cost = s.cost;
        time = s.time;
      }
      var tags = (cost || time)
        ? '<div class="tags">' + (cost ? '<span class="tag">' + esc(cost) + '</span>' : '') + (time ? '<span class="tag">' + esc(time) + '</span>' : '') + '</div>'
        : '';
      planHtml += '<li>' + esc(body) + tags + '</li>';
    }

    detail.innerHTML =
      '<div class="dhead"><div><h2>' + esc(r.name) + '</h2><div class="dsub">' +
        esc(r.slug) + ' · rank ' + r.rank + ' of ' + DATA.board_size + '</div></div>' +
        '<span class="chip watch">pre-token</span></div>' +
      '<div class="dvalue"><div class="lab">Implied value if it issued a token</div>' +
        '<div class="big">' + fmtUsd(r.implied_value_usd) + '</div>' +
        '<div class="bandnote">The same arithmetic at its category\'s quartile multiples puts it between ' +
          '<strong>' + fmtUsd(r.value_low_usd) + '</strong> and <strong>' + fmtUsd(r.value_high_usd) + '</strong>' +
          ' (' + fmtMult(r.category_multiple_low) + ' to ' + fmtMult(r.category_multiple_high) + ', ' +
          (r.category || 'Uncategorised') + ').</div></div>' +
      '<div class="planline">' +
        '<span class="pl"><b>' + fmtUsd(r.plan_summary.capital_usd) + '</b> capital</span>' +
        '<span class="pl"><b>' + fmtUsd(r.plan_summary.gas_usd) + '</b> gas</span>' +
        '<span class="pl"><b>' + r.plan_summary.hold_days + ' days</b> held</span>' +
        '<span class="pl"><b>' + r.plan_summary.weekly_minutes + ' min</b> a week</span>' +
        '<span class="pl"><b>' + fmtUsd(r.plan_summary.exit_target_usd) + '</b> exit target</span>' +
      '</div>' +
      '<div class="waterfall">' +
        wrow('TVL today', '', fmtUsd(r.tvl_usd)) +
        wrow('Learned multiple, ' + (r.category || 'Uncategorised'), fmtMult(r.category_multiple), fmtUsd(r.tvl_usd * r.category_multiple)) +
        wrow('Momentum, 7-day TVL change', fmtPct(r.change_7d), fmtMult(r.growth_multiplier)) +
        wrow('Maturity, time with no token', fmtAge(r.age_days), fmtMult(r.maturity_multiplier)) +
        wrow('Breadth, chains it runs on', String(r.chains.length), fmtMult(r.breadth_multiplier)) +
        '<div class="wrow total"><span class="k">Implied value</span><span class="v">' + fmtUsd(value) + '</span></div>' +
      '</div>' +
      '<div class="kv">' +
        kv('Chains', r.chains.slice(0, 3).join(', ') + (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '')) +
        kv('Tracked since', r.listed_at || 'not recorded') +
        kv('TVL now', fmtUsd(r.tvl_usd)) +
        kv('7-day change', fmtPct(r.change_7d)) +
      '</div>' +
      '<div class="plan"><h3>How to farm it</h3><ol>' + planHtml + '</ol></div>';

    document.querySelectorAll('#rows tr').forEach(function (tr) {
      tr.classList.toggle('is-sel', tr.getAttribute('data-slug') === slug);
    });
  }

  function wrow(k, m, v) {
    return '<div class="wrow"><span class="k">' + esc(k) + '</span><span class="m">' + esc(m) + '</span><span class="v">' + esc(v) + '</span></div>';
  }
  function kv(k, v) {
    return '<div><div class="k">' + esc(k) + '</div><div class="v">' + esc(v) + '</div></div>';
  }

  /* ---------- live set ---------- */

  function renderLive() {
    document.getElementById('live-lead').textContent =
      'These ' + DATA.live_size + ' protocols already trade, so the board does not rank them: the market has priced them. ' +
      'Their market cap over TVL is the multiple the model learns and then applies to the ' + DATA.board_size + ' that have not issued a token.';
    var html = '';
    for (var i = 0; i < DATA.live.length; i++) {
      var r = DATA.live[i];
      html +=
        '<tr><td class="c-rank">' + (i + 1) + '</td>' +
        '<td class="c-name"><div class="pname">' + esc(r.name) + '</div><div class="pmeta">' + esc(r.category || 'Uncategorised') + '</div></td>' +
        '<td class="c-num">' + fmtUsd(r.mcap_usd) + '</td>' +
        '<td class="c-num">' + fmtUsd(r.tvl_usd) + '</td>' +
        '<td class="c-num"><strong>' + fmtMult(r.multiple) + '</strong></td>' +
        '<td class="c-num ' + growthClass(r.change_7d) + '">' + fmtPct(r.change_7d) + '</td></tr>';
    }
    document.getElementById('live-rows').innerHTML = html;
  }

  /* ---------- listed but unpriced ---------- */

  function renderUnpriced() {
    var rows = DATA.unpriced || [];
    document.getElementById('unpriced-lead').textContent =
      'These ' + rows.length + ' protocols carry a DefiLlama token id but no market cap in this snapshot, so the board ' +
      'neither ranks them as pre-token nor learns a multiple from them. Naming them is the honest answer: they are ' +
      'listed, and the snapshot cannot price them.';
    var html = '';
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      html +=
        '<tr><td class="c-rank">' + (i + 1) + '</td>' +
        '<td class="c-name"><div class="pname">' + esc(r.name) + '</div><div class="pmeta">' +
          esc(r.category || 'Uncategorised') + ' · <span class="pslug">' + esc(r.slug) + '</span></div></td>' +
        '<td class="c-num">' + fmtUsd(r.tvl_usd) + '</td>' +
        '<td class="c-num dim">' + esc(r.symbol || 'none') + '</td>' +
        '<td class="c-num dim">' + esc(r.listed_at || 'not recorded') + '</td>' +
        '<td class="c-num ' + growthClass(r.change_7d) + '">' + fmtPct(r.change_7d) + '</td></tr>';
    }
    document.getElementById('unpriced-rows').innerHTML = html;
  }

  /* ---------- method ---------- */

  function renderMethod() {
    var cats = DATA.categories.slice(0, 18);
    var grid = '';
    for (var i = 0; i < cats.length; i++) {
      var c = cats[i];
      grid += '<div class="catcell"><div class="c">' + esc(c.category) + '</div><div class="m">' + c.multiple.toFixed(2) + 'x</div>' +
        '<div class="s">' + c.sample + ' trading protocol' + (c.sample === 1 ? '' : 's') + (c.measured ? '' : ', shrunk to the snapshot median') + '</div></div>';
    }
    document.getElementById('method').innerHTML =
      '<div class="card"><h2>The claim this board makes</h2>' +
      '<p>A protocol with no token has a TVL the market has not priced yet. The board asks what that TVL would be worth if the protocol issued a token today, and ranks every pre-token protocol by that number.</p>' +
      '<p>It is a claim about price per dollar of TVL, not a prediction that a token is coming, and not a prediction of when.</p></div>' +
      '<div class="card"><h2>How the value is built</h2>' +
      '<p class="mono">implied = TVL x learned category multiple x momentum x maturity x breadth</p>' +
      '<p><strong>Learned multiple.</strong> Every protocol in the snapshot that already trades carries both a market cap and a TVL, so its realised multiple is market cap over TVL. The model takes the median of those multiples for each category, shrinks a thin category toward the snapshot-wide median of ' + DATA.global_multiple.toFixed(2) + 'x, and clamps the result to a sane band. No protocol is named anywhere in the model.</p>' +
      '<p><strong>Momentum.</strong> The protocol\'s own 7-day TVL change, clamped to the range the model states, weighted at ' + DATA.model.growth_weight + '.</p>' +
      '<p><strong>Maturity.</strong> How long DefiLlama has tracked the protocol with no token, from ' + DATA.model.maturity_floor + 'x to ' + (DATA.model.maturity_floor + DATA.model.maturity_range).toFixed(2) + 'x over ' + DATA.model.maturity_days + ' days.</p>' +
      '<p><strong>The band.</strong> A category\'s realised multiples spread, so every row also carries the value at its category\'s 25th and 75th percentile multiples. The board ranks the median and shows the band, because a number that hides its spread is a number that lies about how sure it is.</p>' +
      '<p><strong>Breadth.</strong> Each extra chain adds ' + (DATA.model.breadth_weight * 100).toFixed(1) + '% up to ' + DATA.model.breadth_max_chains + ' chains.</p></div>' +
      '<div class="card"><h2>What the market already pays, by category</h2>' +
      '<p>Measured from the ' + DATA.global_sample + ' protocols in this snapshot that trade, at the snapshot\'s ' + DATA.as_of + ':</p>' +
      '<div class="catgrid">' + grid + '</div></div>' +
      '<div class="card"><h2>What is left out, and why</h2>' +
      '<p>A protocol that trades is never ranked against one that does not. Wrapped, staked, bridged and exchange-issued products are left out of the early rows because their token already exists under another name. The watchlist is a floor, not a ceiling: the board carries every watchlist protocol and ' + DATA.early_size + ' more below the floor.</p></div>';
  }

  /* ---------- wiring ---------- */

  function setTab(tab) {
    state.tab = tab;
    document.querySelectorAll('.tab').forEach(function (b) {
      var on = b.getAttribute('data-tab') === tab;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    document.getElementById('view-pre-token').hidden = tab !== 'pre-token';
    document.getElementById('view-live').hidden = tab !== 'live';
    document.getElementById('view-unpriced').hidden = tab !== 'unpriced';
    document.getElementById('view-method').hidden = tab !== 'method';
    document.querySelector('.search').style.visibility = tab === 'pre-token' ? 'visible' : 'hidden';
  }

  document.querySelectorAll('.tab').forEach(function (b) {
    b.addEventListener('click', function () { setTab(b.getAttribute('data-tab')); });
  });

  qBox.addEventListener('input', function () { state.q = qBox.value; renderTable(); });
  catSel.addEventListener('change', function () { state.category = catSel.value; renderTable(); });
  chainSel.addEventListener('change', function () { state.chain = chainSel.value; renderTable(); });
  sortSel.addEventListener('change', function () { state.sort = sortSel.value; state.dir = -1; renderTable(); });
  watchBox.addEventListener('change', function () { state.watch = watchBox.checked; renderTable(); });

  document.querySelectorAll('#table thead th[data-sort]').forEach(function (th) {
    th.addEventListener('click', function () {
      var key = th.getAttribute('data-sort');
      if (state.sort === key) state.dir = -state.dir;
      else { state.sort = key; state.dir = -1; }
      sortSel.value = state.sort;
      renderTable();
    });
  });

  tbody.addEventListener('click', function (e) {
    var tr = e.target.closest('tr[data-slug]');
    if (!tr) return;
    state.sel = tr.getAttribute('data-slug');
    renderDetail(state.sel);
  });
  tbody.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    var tr = e.target.closest('tr[data-slug]');
    if (!tr) return;
    e.preventDefault();
    state.sel = tr.getAttribute('data-slug');
    renderDetail(state.sel);
  });

  // Deep links: #/p/<slug> opens a protocol, #/q/<text> fills the filter. Both are shareable.
  function fromHash() {
    var h = location.hash.replace(/^#\/?/, '');
    if (h.indexOf('p/') === 0) { state.sel = decodeURIComponent(h.slice(2)); return true; }
    if (h.indexOf('q/') === 0) { state.q = decodeURIComponent(h.slice(2)); qBox.value = state.q; return true; }
    return false;
  }

  var linked = fromHash();
  renderTable();
  renderLive();
  renderUnpriced();
  renderMethod();
  if (!linked) { state.sel = DATA.rows[0] ? DATA.rows[0].slug : null; }
  if (state.sel) renderDetail(state.sel);
  if (linked) setTab('pre-token');
  main.setAttribute('aria-busy', 'false');

  // Exposed for the screenshots and for anyone driving the page from a console.
  window.__radar = {
    select: function (slug) { state.sel = slug; renderDetail(slug); },
    filter: function (text) { state.q = text; qBox.value = text; renderTable(); },
    category: function (c) { state.category = c; catSel.value = c; renderTable(); },
    tab: setTab,
  };
})();
